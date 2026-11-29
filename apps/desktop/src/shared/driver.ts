// Single source of truth for driver identity. A connection's driver is
// always derived from its URL scheme here — never stored as an independent
// field alongside the URL — so main and renderer can never disagree about
// which driver a SavedConnection uses. Pure/no I/O so it's safe to import
// from both the main process and the renderer.
//
// mariadb and redshift are distinct DriverIds (their own URL scheme, own
// entry in every Record<DriverId, ...>) even though they dispatch to the
// mysql/postgres DriverAdapter respectively (see drivers/registry.ts) —
// both products are wire-compatible with MySQL/Postgres but are surfaced to
// the user as their own thing (own label, own default port) rather than
// silently aliased to 'mysql'/'postgres'.
export type DriverId =
  | 'mysql'
  | 'mariadb'
  | 'postgres'
  | 'redshift'
  | 'sqlite'
  | 'snowflake'
  | 'databricks'
  | 'mssql'
  | 'oracle'
  | 'cockroachdb'
  | 'bigquery';

export function parseDriverId(url: string): DriverId {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  switch (scheme) {
    case 'mysql':
      return 'mysql';
    case 'mariadb':
      return 'mariadb';
    case 'postgres':
    case 'postgresql':
      return 'postgres';
    case 'redshift':
      return 'redshift';
    case 'sqlite':
      return 'sqlite';
    case 'snowflake':
      return 'snowflake';
    case 'databricks':
      return 'databricks';
    case 'mssql':
      return 'mssql';
    case 'oracle':
      return 'oracle';
    case 'cockroachdb':
      return 'cockroachdb';
    case 'bigquery':
      return 'bigquery';
    default:
      throw new Error(`Unrecognized connection URL scheme: ${scheme ?? url}`);
  }
}

// The human-readable name of each driver's SQL dialect — the single source of
// truth for how an engine is named to the model and in the UI.
//
// This lived twice, byte-identical, in src/main/ai/prompt.ts and
// src/main/ai/book/prompt/sharedSections.ts. Two copies of a Record<DriverId,
// string> is two chances for a new driver to be added to one and forgotten in
// the other, which typechecks fine in each file and produces a half-migrated
// app. It belongs next to DriverId itself.
export const DIALECT_LABEL: Record<DriverId, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  redshift: 'Amazon Redshift',
  sqlite: 'SQLite',
  snowflake: 'Snowflake',
  databricks: 'Databricks SQL',
  mssql: 'Microsoft SQL Server (T-SQL)',
  oracle: 'Oracle Database (PL/SQL)',
  cockroachdb: 'CockroachDB',
  bigquery: 'Google BigQuery (GoogleSQL)',
};
