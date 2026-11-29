// Every driver's connection URL uses the same `?sslmode=...` query-param
// convention (require/no-verify/verify-full/verify-ca) for TLS, since none
// of mysql2/pg/mssql reliably parse it themselves from the connection
// string (see each driver's own ssl/tls option-mapping function for the
// specifics of why). What's shared is only this: read the param off the URL
// safely. What each mode actually *means* — which client-library option(s)
// it maps to — stays per-driver, since mysql2/pg/mssql each have a
// differently-shaped TLS config surface (see mysql.ts/postgres.ts's
// `rejectUnauthorized` boolean vs mssql.ts's separate `encrypt`/
// `trustServerCertificate` pair).
export type SslMode = 'require' | 'no-verify' | 'verify-full' | 'verify-ca' | null;

const VALID_MODES: ReadonlySet<string> = new Set(['require', 'no-verify', 'verify-full', 'verify-ca']);

export function parseSslMode(url: string): SslMode {
  try {
    const mode = new URL(url).searchParams.get('sslmode');
    return mode !== null && VALID_MODES.has(mode) ? (mode as SslMode) : null;
  } catch {
    return null;
  }
}
