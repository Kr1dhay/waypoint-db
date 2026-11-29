// Replaces src-tauri/src/state.rs + db/mysql.rs. The old Rust `AppState`
// held a `Mutex<Option<MySqlConnection>>` behind Tauri's managed-state
// system; here the module scope itself is the "state" — Electron's main
// process is a single long-lived Node process, so a module-level map
// serves the same purpose without needing a mutex (there's no
// multi-threaded access the way Rust has to guard against).
//
// Unlike the original single-connection design, this now supports several
// connections open at once — one entry per saved-connection id. Two query
// tabs pointed at the *same* saved connection share one pool (connect() is
// a no-op if an entry already exists) rather than each opening their own,
// but there is no refcount gating disconnect: the renderer's "Disconnect"
// action is global (App.tsx's handleDisconnect clears that connection's
// binding from every tab that had it, not just one), so disconnect() here
// force-closes immediately, the same as removeSavedConnection. An earlier
// refcounted version could leave the pool silently open after an explicit
// Disconnect click whenever some other code path (e.g. re-saving connection
// settings while already open) had called connect() an extra time without
// a matching disconnect — this trades that away in favor of "Disconnect
// always means disconnected."
import { parseDriverId } from '../../shared/driver';
import type { SavedConnectionRecord, SshTunnelConfig } from '../../shared/types';
import { openTunnel, type SshTunnelHandle } from '../security/sshTunnel';
import { getDriverAdapter } from './drivers/registry';
import type { DriverAdapter, DriverHandle } from './drivers/types';

interface ActiveConnection {
  driver: DriverAdapter;
  handle: DriverHandle;
  // Set while a transaction is open on this connection: a single pinned
  // connection/session returned by driver.beginTransaction, not the pool
  // itself — mysql2/pg pools don't guarantee two calls land on the same
  // physical connection, which BEGIN/COMMIT/ROLLBACK require. When unset,
  // requireConnection falls back to the ordinary pool handle.
  txHandle?: DriverHandle;
  // Set when this connection was opened through openTunnel() below — closed
  // alongside the driver pool on disconnect, never left dangling.
  tunnel?: SshTunnelHandle;
}

// Points `url`'s host:port at the tunnel's local forwarded port instead of
// the database's real address — the driver dials this exactly like any
// ordinary local connection, never learning a tunnel is involved.
function pointAtLocalhost(url: string, localPort: number): string {
  const parsed = new URL(url);
  parsed.hostname = '127.0.0.1';
  parsed.port = String(localPort);
  return parsed.toString();
}

const connections = new Map<string, ActiveConnection>();
let savedConnections: SavedConnectionRecord[] = [];

export function getSavedConnections(): SavedConnectionRecord[] {
  return savedConnections;
}

export function setSavedConnections(conns: SavedConnectionRecord[]): void {
  savedConnections = conns;
}

export function addSavedConnection(conn: SavedConnectionRecord): void {
  savedConnections.push(conn);
}

export function updateSavedConnection(conn: SavedConnectionRecord): void {
  savedConnections = savedConnections.map((c) => (c.id === conn.id ? conn : c));
}

// Drops `id` from the saved list and force-closes its pool if one is open —
// same force-close as disconnect() below, since the saved connection record
// is being deleted outright either way.
export async function removeSavedConnection(id: string): Promise<void> {
  savedConnections = savedConnections.filter((c) => c.id !== id);

  const conn = connections.get(id);
  if (conn) {
    connections.delete(id);
    await conn.driver.closePool(conn.handle).catch(() => {});
    conn.tunnel?.close();
  }
}

// Opens a fresh handle for `url` and registers it under `id`, or — if a
// pool for `id` is already open (another tab connected to the same saved
// connection) — reuses it as-is rather than opening a second physical pool.
// Mirrors connect_to_db in src-tauri/src/commands/connections.rs for the
// first-connect case; unlike the old setActiveConnection, connecting to a
// different id no longer tears this one down.
// Resolves to the SSH host key fingerprint when a tunnel was opened, so the
// caller can record it the first time (trust on first use).
export async function connect(
  id: string,
  url: string,
  sshTunnel?: SshTunnelConfig | null,
): Promise<{ sshHostKeySha256?: string }> {
  if (connections.has(id)) return {};

  const driver = getDriverAdapter(parseDriverId(url));

  let tunnel: SshTunnelHandle | undefined;
  let effectiveUrl = url;
  if (sshTunnel) {
    const target = new URL(url);
    tunnel = await openTunnel(sshTunnel, target.hostname, Number(target.port));
    effectiveUrl = pointAtLocalhost(url, tunnel.localPort);
  }

  try {
    // Mirrors the Rust ping() check in test_connection: force one round trip
    // so a bad URL/credentials fails here, not on the first real query.
    const handle = await driver.createPool(effectiveUrl);
    connections.set(id, { driver, handle, tunnel });
    return { sshHostKeySha256: tunnel?.hostKeySha256 };
  } catch (err) {
    // The pool never opened — nothing left to hold the tunnel open for.
    tunnel?.close();
    throw err;
  }
}

// Explicit disconnect: force-closes the pool immediately, the same as
// removeSavedConnection. This is the "explicit lifecycle" the old module
// had no equivalent for.
export async function disconnect(id: string): Promise<void> {
  const conn = connections.get(id);
  if (!conn) return;

  connections.delete(id);
  await conn.driver.closePool(conn.handle).catch(() => {});
  conn.tunnel?.close();
}

// Opens a throwaway handle just to validate credentials/reachability, then
// closes it. Mirrors test_connection in src-tauri/src/commands/connection.rs.
// When a tunnel is given, it's just as throwaway as the connection itself —
// opened only long enough to validate, then always torn down.
export async function testConnectionUrl(
  url: string,
  sshTunnel?: SshTunnelConfig | null,
): Promise<{ sshHostKeySha256?: string }> {
  const driver = getDriverAdapter(parseDriverId(url));

  if (!sshTunnel) {
    await driver.testConnection(url);
    return {};
  }

  const target = new URL(url);
  const tunnel = await openTunnel(sshTunnel, target.hostname, Number(target.port));
  try {
    await driver.testConnection(pointAtLocalhost(url, tunnel.localPort));
    return { sshHostKeySha256: tunnel.hostKeySha256 };
  } finally {
    tunnel.close();
  }
}

export function requireConnection(id: string): { driver: DriverAdapter; handle: DriverHandle } {
  const conn = connections.get(id);
  if (!conn) {
    throw new Error(`No active connection '${id}'. Connect to a database first.`);
  }
  // Transparent to callers: query.ts/schema.ts just get "the right handle,"
  // whether or not a transaction happens to be open.
  return { driver: conn.driver, handle: conn.txHandle ?? conn.handle };
}

/**
 * The pool-level handle, ignoring any user transaction in progress. The
 * read-only auto-run path checks out its own connection from this.
 */
export function requireBaseConnection(id: string): { driver: DriverAdapter; handle: DriverHandle } {
  const conn = connections.get(id);
  if (!conn) {
    throw new Error(`No active connection '${id}'. Connect to a database first.`);
  }
  return { driver: conn.driver, handle: conn.handle };
}

export async function beginTransaction(id: string): Promise<void> {
  const conn = connections.get(id);
  if (!conn) {
    throw new Error(`No active connection '${id}'. Connect to a database first.`);
  }
  if (!conn.driver.beginTransaction) {
    throw new Error(`${conn.driver.id} does not support transactions yet.`);
  }
  if (conn.txHandle) {
    throw new Error('A transaction is already open on this connection.');
  }
  conn.txHandle = await conn.driver.beginTransaction(conn.handle);
}

export async function commitTransaction(id: string): Promise<void> {
  const conn = connections.get(id);
  if (!conn?.txHandle) {
    throw new Error('No open transaction on this connection.');
  }
  if (!conn.driver.commit) {
    throw new Error(`${conn.driver.id} does not support transactions yet.`);
  }
  await conn.driver.commit(conn.txHandle);
  conn.txHandle = undefined;
}

export async function rollbackTransaction(id: string): Promise<void> {
  const conn = connections.get(id);
  if (!conn?.txHandle) {
    throw new Error('No open transaction on this connection.');
  }
  if (!conn.driver.rollback) {
    throw new Error(`${conn.driver.id} does not support transactions yet.`);
  }
  await conn.driver.rollback(conn.txHandle);
  conn.txHandle = undefined;
}
