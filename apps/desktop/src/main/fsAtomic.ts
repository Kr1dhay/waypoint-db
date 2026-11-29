// Crash-safe file persistence for every JSON store under userData.
//
// A plain `writeFile` truncates the target first and then streams the new
// bytes in. A crash, power loss, or force-quit in between leaves a torn file,
// and the next launch's JSON.parse fails. Several stores used to treat that as
// "no data" and then overwrite the file with an empty list, losing everything.
//
// Writing to a sibling temp file, fsyncing it, and renaming it over the target
// avoids that: rename is atomic on the same filesystem, so a reader only ever
// sees the old file or the new one, never half of each.
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';

export async function writeFileAtomic(path: string, data: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  const handle = await open(tmp, 'w', 0o600);
  try {
    await handle.writeFile(data, 'utf-8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await writeFileAtomic(path, JSON.stringify(value, null, 2));
}

/**
 * Moves an unreadable store aside instead of letting the next save overwrite
 * it. The user (or a bug report) can still recover data from the quarantined
 * copy. Best-effort: a failure here must never block startup.
 */
export async function quarantineCorruptFile(path: string): Promise<void> {
  try {
    await rename(path, `${path}.corrupt-${Date.now()}`);
  } catch {
    /* missing file or read-only dir — nothing to preserve */
  }
}

/** True for the "file simply doesn't exist yet" error (first run). */
export function isMissingFileError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: string }).code === 'ENOENT';
}

/**
 * Reads a JSON store and hands the parsed value to `parse`, which should throw
 * if the shape is wrong. Returns false on first run (no file). An unreadable,
 * unparseable or rejected file is quarantined (see above) and also returns
 * false, so the caller starts empty WITHOUT the next save destroying the
 * user's only copy.
 */
export async function readJsonStore(path: string, parse: (raw: unknown) => void): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(path, 'utf-8');
  } catch (e) {
    if (!isMissingFileError(e)) await quarantineCorruptFile(path);
    return false;
  }
  try {
    parse(JSON.parse(text));
    return true;
  } catch {
    await quarantineCorruptFile(path);
    return false;
  }
}

/**
 * Returns a save function that writes snapshots strictly one after another,
 * so two quick saves can't finish out of order and leave the older one on disk.
 */
export function serialJsonWriter(getPath: () => string | null): (value: unknown) => Promise<void> {
  let chain: Promise<void> = Promise.resolve();
  return (value) => {
    const next = chain.then(async () => {
      const path = getPath();
      if (path !== null) await writeJsonAtomic(path, value);
    });
    chain = next.catch(() => {});
    return next;
  };
}
