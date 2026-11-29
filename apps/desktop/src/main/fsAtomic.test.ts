import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readJsonStore, writeJsonAtomic } from './fsAtomic';

describe('fsAtomic', () => {
  it('round-trips JSON atomically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wp-'));
    const path = join(dir, 'store.json');
    await writeJsonAtomic(path, { a: 1 });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 1 });
  });
  it('quarantines a corrupt file instead of wiping it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wp-'));
    const path = join(dir, 'store.json');
    await writeFile(path, '{not json');
    const ok = await readJsonStore(path, () => {});
    expect(ok).toBe(false);
    expect((await readdir(dir)).some((f) => f.startsWith('store.json.corrupt-'))).toBe(true);
  });
});
