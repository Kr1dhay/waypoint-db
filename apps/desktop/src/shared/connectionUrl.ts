// Builds and parses the connection-string convention every driver shares
// (see shared/driver.ts's header) into/from the ConnectionInput form shape.
// Pure/no I/O, used from both the preload bridge (renderer builds a URL to
// test/save) and the main process (parsing an existing saved connection's
// URL back into editable fields — see getConnectionForEdit in
// src/main/db/connections.ts). One place for this so the two directions
// can't drift out of sync with each other.
import { parseDriverId, type DriverId } from './driver';
import type { ConnectionInput } from './types';

export function buildConnectionUrl(values: ConnectionInput): string {
  const user = encodeURIComponent(values.user);
  const password = encodeURIComponent(values.password);
  const database = encodeURIComponent(values.database);
  switch (values.driver) {
    case 'mysql':
    case 'mariadb':
    case 'postgres':
    case 'redshift':
    case 'mssql':
    case 'oracle':
    case 'cockroachdb': {
      const query = values.sslMode && values.sslMode !== 'disable' ? `?sslmode=${values.sslMode}` : '';
      return `${values.driver}://${user}:${password}@${values.host}:${values.port}/${database}${query}`;
    }
    case 'sqlite':
      // Not a real user:pass@host URL — just the scheme + raw path.
      return `sqlite:${values.filePath}`;
    case 'snowflake': {
      // No host/port — `account` takes the host slot, database/schema
      // are two path segments, warehouse/role are query params. See
      // parseSnowflakeUrl in src/main/db/drivers/snowflake.ts, which must
      // stay in sync with this shape.
      const schema = encodeURIComponent(values.schema);
      const params = new URLSearchParams();
      if (values.warehouse) params.set('warehouse', values.warehouse);
      if (values.role) params.set('role', values.role);
      const query = params.toString() ? `?${params.toString()}` : '';
      return `snowflake://${user}:${password}@${values.account}/${database}/${schema}${query}`;
    }
    case 'databricks': {
      // No real user identity — Databricks personal access tokens
      // authenticate alone, so `token` is a fixed placeholder username (same
      // convention as Databricks' own JDBC URLs, which use UID=token) and
      // `password` carries the actual token. catalog/schema are path
      // segments (mirrors Snowflake's database/schema shape above); the
      // warehouse's HTTP path can't share that shape since it contains its
      // own slashes, so it's a query param instead. See parseDatabricksUrl
      // in src/main/db/drivers/databricks.ts, which must stay in sync.
      const schema = encodeURIComponent(values.schema);
      const httpPath = encodeURIComponent(values.httpPath);
      return `databricks://token:${password}@${values.host}/${database}/${schema}?httpPath=${httpPath}`;
    }
    case 'bigquery': {
      // No user/password at all — BigQuery authenticates via a
      // service-account JSON key file, pasted credentials JSON (service
      // account or Workload Identity Federation config), or — if both are
      // left blank — gcloud's Application Default Credentials (see
      // parseBigQueryUrl), so there's no userinfo segment here, unlike every
      // other driver (even Databricks/Snowflake keep a placeholder or real
      // credential in that slot). `account` takes the project id (mirrors
      // Snowflake's account-in-the-host-slot shape), `database` is the
      // dataset, everything else is a query param — none of it has a
      // natural home in the path/host shape the way warehouse/httpPath do
      // for Snowflake/Databricks. See parseBigQueryUrl in
      // src/main/db/drivers/bigquery.ts, which must stay in sync with this
      // shape. The NewConnectionModal form only ever fills one of
      // filePath/credentialsJson at a time (its own bqAuthMode radio), but
      // credentialsJson wins here if both are somehow set — it's the
      // more-recently-entered value in every UI path that can produce that.
      const params = new URLSearchParams();
      if (values.credentialsJson) params.set('credentialsJson', values.credentialsJson);
      else if (values.filePath) params.set('keyFilePath', values.filePath);
      if (values.location) params.set('location', values.location);
      const query = params.toString() ? `?${params.toString()}` : '';
      return `bigquery://${values.account}/${database}${query}`;
    }
  }
}

function sslModeFrom(param: string | null): ConnectionInput['sslMode'] {
  if (param === 'verify-full' || param === 'verify-ca') return 'verify-full';
  if (param === 'require' || param === 'no-verify') return 'require';
  return 'disable';
}

// The reverse of buildConnectionUrl, for prefilling the edit-connection form
// from a saved connection's stored URL. `password` is always returned blank
// — main never sends a decrypted credential back to the renderer, even for
// editing (see the "leave blank to keep the current password" convention in
// NewConnectionModal); connections.ts splices the real password back in
// server-side if the edited form leaves it blank.
export function parseConnectionInput(name: string, url: string): ConnectionInput {
  const driver: DriverId = parseDriverId(url);
  const blank: ConnectionInput = {
    driver,
    name,
    host: '',
    port: 0,
    user: '',
    password: '',
    database: '',
    filePath: '',
    sslMode: 'disable',
    account: '',
    schema: '',
    warehouse: '',
    role: '',
    httpPath: '',
    location: '',
    // Never populated from the URL here — same "main never sends a
    // decrypted credential back to the renderer" convention as password
    // (see this function's own header comment). connections.ts's
    // withExistingCredentialsJson splices the real one back in server-side.
    credentialsJson: '',
    sshTunnel: null,
  };

  if (driver === 'sqlite') {
    return { ...blank, filePath: url.slice('sqlite:'.length) };
  }

  const parsed = new URL(url);

  if (driver === 'snowflake') {
    const [, database = '', schema = ''] = parsed.pathname.split('/');
    return {
      ...blank,
      user: decodeURIComponent(parsed.username),
      database: decodeURIComponent(database),
      account: parsed.hostname,
      schema: decodeURIComponent(schema),
      warehouse: parsed.searchParams.get('warehouse') ?? '',
      role: parsed.searchParams.get('role') ?? '',
    };
  }

  if (driver === 'databricks') {
    const [, database = '', schema = ''] = parsed.pathname.split('/');
    return {
      ...blank,
      host: parsed.hostname,
      database: decodeURIComponent(database),
      schema: decodeURIComponent(schema),
      httpPath: parsed.searchParams.get('httpPath') ?? '',
    };
  }

  if (driver === 'bigquery') {
    return {
      ...blank,
      account: parsed.hostname,
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
      // searchParams.get() already returns the decoded value — no extra
      // decodeURIComponent, unlike `database` above (URL.pathname isn't
      // auto-decoded the way searchParams is).
      filePath: parsed.searchParams.get('keyFilePath') ?? '',
      location: parsed.searchParams.get('location') ?? '',
    };
  }

  // mysql / mariadb / postgres / redshift / mssql / oracle / cockroachdb all
  // share the same user:pass@host:port/database?sslmode=... shape.
  return {
    ...blank,
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 0,
    user: decodeURIComponent(parsed.username),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    sslMode: sslModeFrom(parsed.searchParams.get('sslmode')),
  };
}
