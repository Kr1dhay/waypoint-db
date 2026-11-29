// Ports src-tauri/src/commands/connections.rs — save/list/connect plus the
// JSON-file persistence that used to live in Tauri's app-data dir. Electron's
// equivalent is `app.getPath('userData')`.
//
// Connection URLs (credentials included) are encrypted at rest via
// safeStorage (see ../security/secretStorage.ts) and the file itself is
// written owner-only (mode 0o600). Just as important: the raw URL never
// leaves this file — `getSavedConnections()` (pool.ts) holds it in main-
// process memory only, for actually connecting; everything that crosses IPC
// to the renderer goes through toPublicConnection() below, which strips it
// down to id/name/a password-free host string.
import { app } from 'electron';
import { readJsonStore, serialJsonWriter } from '../fsAtomic';
import { join } from 'node:path';
import { parseConnectionInput } from '../../shared/connectionUrl';
import { parseDriverId } from '../../shared/driver';
import type { ConnectionInput, SavedConnection, SavedConnectionRecord, SshTunnelConfig } from '../../shared/types';
import { decryptSecret, encryptSecret } from '../security/secretStorage';
import {
  addSavedConnection,
  connect,
  disconnect,
  getSavedConnections,
  removeSavedConnection,
  setSavedConnections,
  testConnectionUrl,
  updateSavedConnection,
} from './pool';

function connectionsFilePath(): string {
  return join(app.getPath('userData'), 'connections.json');
}

// Strips credentials for display: `mysql://user:pass@host:3306/db` becomes
// `user@host:3306/db`. Falls back to the raw string if it doesn't parse as a
// URL (shouldn't happen — buildConnectionUrl in preload always produces a
// valid one — but this is display code, not the write path, so failing open
// to the un-redacted string here would be the wrong direction; failing to a
// generic label is safer than risking a leak on an unexpected shape).
function redactConnectionUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const userPart = parsed.username ? `${decodeURIComponent(parsed.username)}@` : '';
    return `${userPart}${parsed.host}${parsed.pathname}`;
  } catch {
    return '(unreadable connection string)';
  }
}

function toPublicConnection(conn: SavedConnectionRecord): SavedConnection {
  return {
    id: conn.id,
    name: conn.name,
    host: redactConnectionUrl(conn.url),
    driver: parseDriverId(conn.url),
    hasSshTunnel: conn.sshTunnel !== null,
  };
}

// On-disk shape: same as SavedConnectionRecord, but `url` and `sshTunnel`
// are encrypted strings (sshTunnel's whole object serialized to JSON first,
// then encrypted as one blob, same as url) rather than the live types —
// see persistConnections/loadConnectionsFromDisk just below.
interface StoredConnectionRecord {
  id: string;
  name: string;
  url: string;
  sshTunnel: string | null;
}

export async function loadConnectionsFromDisk(): Promise<SavedConnectionRecord[]> {
  let records: SavedConnectionRecord[] = [];
  // A decrypt failure (keychain changed) also lands in readJsonStore's
  // quarantine path, so the encrypted originals are kept rather than
  // overwritten by the next save.
  await readJsonStore(connectionsFilePath(), (raw) => {
    if (!Array.isArray(raw)) throw new Error('connections.json is not a list');
    const stored = raw as StoredConnectionRecord[];
    records = stored.map((c) => ({
      ...c,
      url: decryptSecret(c.url),
      // Records saved before SSH tunnels existed have no `sshTunnel` key at
      // all — undefined is falsy, so this reads as "no tunnel" for them too,
      // no migration needed.
      sshTunnel: c.sshTunnel ? (JSON.parse(decryptSecret(c.sshTunnel)) as SshTunnelConfig) : null,
    }));
  });
  return records;
}

const writeConnectionsFile = serialJsonWriter(connectionsFilePath);

async function persistConnections(conns: SavedConnectionRecord[]): Promise<void> {
  const encrypted: StoredConnectionRecord[] = conns.map((c) => ({
    ...c,
    url: encryptSecret(c.url),
    sshTunnel: c.sshTunnel ? encryptSecret(JSON.stringify(c.sshTunnel)) : null,
  }));
  // writeJsonAtomic creates the file 0600 (owner-only).
  await writeConnectionsFile(encrypted);
}

function generateId(): string {
  return `conn_${Date.now()}_${process.pid}`;
}

export async function listConnections(): Promise<SavedConnection[]> {
  return getSavedConnections().map(toPublicConnection);
}

export async function saveConnection(
  name: string,
  url: string,
  sshTunnel: SshTunnelConfig | null,
): Promise<SavedConnection> {
  // The host key gets recorded on the first real connect (trust on first use).
  const conn: SavedConnectionRecord = {
    id: generateId(),
    name,
    url,
    sshTunnel: sshTunnel ? { ...sshTunnel, hostKeySha256: undefined } : null,
  };
  addSavedConnection(conn);
  await persistConnections(getSavedConnections());
  return toPublicConnection(conn);
}

export async function deleteConnection(id: string): Promise<void> {
  await removeSavedConnection(id);
  await persistConnections(getSavedConnections());
}

// Prefills the edit-connection form. `password` always comes back blank —
// this record's real, decrypted URL never leaves main; see
// parseConnectionInput's own header for why, and updateConnection below for
// how "leave password blank" is honored on save. The tunnel's own secrets
// (password/privateKey/passphrase) are blanked the same way — host/port/
// user/authMethod come back real so the form shows a tunnel is configured
// without ever sending its credentials back out.
export async function getConnectionForEdit(id: string): Promise<ConnectionInput | null> {
  const conn = getSavedConnections().find((c) => c.id === id);
  if (!conn) return null;
  return {
    ...parseConnectionInput(conn.name, conn.url),
    sshTunnel: conn.sshTunnel ? { ...conn.sshTunnel, password: '', privateKey: '', passphrase: '' } : null,
  };
}

// When the edit form's password field is left blank, buildConnectionUrl
// (preload) still produces a syntactically valid URL with an empty
// password rather than the real one — so the effective URL saved/tested
// here splices the existing decrypted password back in whenever the
// incoming one is empty, rather than silently saving a broken credential.
// sqlite has no userinfo at all, so there's nothing to splice.
function withExistingPassword(newUrl: string, existingUrl: string): string {
  if (parseDriverId(newUrl) === 'sqlite') return newUrl;
  const parsedNew = new URL(newUrl);
  if (parsedNew.password) return newUrl; // user actually typed a new one
  try {
    parsedNew.password = new URL(existingUrl).password;
  } catch {
    // Unreadable existing URL — fall through with whatever was given.
  }
  return parsedNew.toString();
}

// Same "leave blank to keep the current secret" convention as
// withExistingPassword above, but for BigQuery's pasted credentialsJson —
// which has no userinfo slot to live in (see the 'bigquery' case in
// shared/connectionUrl.ts), so it needs its own query-param splice rather
// than reusing URL.password.
function withExistingCredentialsJson(newUrl: string, existingUrl: string): string {
  if (parseDriverId(newUrl) !== 'bigquery') return newUrl;
  const parsedNew = new URL(newUrl);
  if (parsedNew.searchParams.get('credentialsJson')) return newUrl; // user actually pasted a new one
  try {
    const existingCredentials = new URL(existingUrl).searchParams.get('credentialsJson');
    if (existingCredentials) {
      // A previously-saved credentialsJson always wins over a leftover
      // keyFilePath on the incoming URL too — same "credentialsJson takes
      // priority" precedence buildConnectionUrl/parseBigQueryUrl use
      // elsewhere, so switching back to "paste JSON" mode without retyping
      // it doesn't silently fall back to whatever file path is also present.
      parsedNew.searchParams.delete('keyFilePath');
      parsedNew.searchParams.set('credentialsJson', existingCredentials);
    }
  } catch {
    // Unreadable existing URL — fall through with whatever was given.
  }
  return parsedNew.toString();
}

// Same "leave blank to keep the current secret" convention as
// withExistingPassword above, applied to the tunnel's own credential
// fields — a blank field in an edited tunnel means "unchanged," not "erase
// this secret."
function withExistingSshSecrets(
  newTunnel: SshTunnelConfig | null,
  existingTunnel: SshTunnelConfig | null,
): SshTunnelConfig | null {
  // The renderer never decides which host key is trusted: drop whatever it
  // sent, keep the recorded key only while the bastion address is unchanged.
  const incoming = newTunnel ? { ...newTunnel, hostKeySha256: undefined } : null;
  if (!incoming || !existingTunnel) return incoming;
  const sameHost = incoming.host === existingTunnel.host && incoming.port === existingTunnel.port;
  return {
    ...incoming,
    password: incoming.password || existingTunnel.password,
    privateKey: incoming.privateKey || existingTunnel.privateKey,
    passphrase: incoming.passphrase || existingTunnel.passphrase,
    hostKeySha256: sameHost ? existingTunnel.hostKeySha256 : undefined,
  };
}

export async function updateConnection(
  id: string,
  name: string,
  url: string,
  sshTunnel: SshTunnelConfig | null,
  trustNewHostKey = false,
): Promise<SavedConnection> {
  const existing = getSavedConnections().find((c) => c.id === id);
  if (!existing) {
    throw new Error(`Connection '${id}' not found`);
  }

  const effectiveUrl = withExistingCredentialsJson(withExistingPassword(url, existing.url), existing.url);
  let effectiveTunnel = withExistingSshSecrets(sshTunnel, existing.sshTunnel);
  // An explicit user choice after a host-key change warning.
  if (effectiveTunnel && trustNewHostKey) effectiveTunnel = { ...effectiveTunnel, hostKeySha256: undefined };
  // Validate the *effective* URL/tunnel (post secret-splice), not the
  // possibly blank ones the renderer built — otherwise "keep current
  // password" edits would always fail this check.
  const { sshHostKeySha256 } = await testConnectionUrl(effectiveUrl, effectiveTunnel);
  if (effectiveTunnel && sshHostKeySha256) effectiveTunnel = { ...effectiveTunnel, hostKeySha256: sshHostKeySha256 };

  const updated: SavedConnectionRecord = { id, name, url: effectiveUrl, sshTunnel: effectiveTunnel };
  updateSavedConnection(updated);
  await persistConnections(getSavedConnections());
  return toPublicConnection(updated);
}

export async function connectToDb(id: string): Promise<void> {
  const conn = getSavedConnections().find((c) => c.id === id);
  if (!conn) {
    throw new Error(`Connection '${id}' not found`);
  }
  const { sshHostKeySha256 } = await connect(id, conn.url, conn.sshTunnel);
  if (conn.sshTunnel && sshHostKeySha256 && !conn.sshTunnel.hostKeySha256) {
    updateSavedConnection({ ...conn, sshTunnel: { ...conn.sshTunnel, hostKeySha256: sshHostKeySha256 } });
    await persistConnections(getSavedConnections());
  }
}

export async function disconnectFromDb(id: string): Promise<void> {
  await disconnect(id);
}

export async function testConnection(url: string, sshTunnel: SshTunnelConfig | null): Promise<void> {
  await testConnectionUrl(url, sshTunnel ? { ...sshTunnel, hostKeySha256: undefined } : null);
}

// Called once from src/main/index.ts on startup, before the window opens —
// mirrors the Tauri `.setup()` hook in the old lib.rs.
export async function initConnectionsFromDisk(): Promise<void> {
  const loaded = await loadConnectionsFromDisk();
  setSavedConnections(loaded);
}
