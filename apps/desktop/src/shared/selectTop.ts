// "Select top N" for the schema explorer: a dialect-correct preview query
// for one table. Pure, so it's shared and unit-tested.
import type { DriverId } from './driver';

type QuoteStyle = 'backtick' | 'bracket' | 'double';

const QUOTE_STYLE: Record<DriverId, QuoteStyle> = {
  mysql: 'backtick',
  mariadb: 'backtick',
  databricks: 'backtick',
  bigquery: 'backtick',
  mssql: 'bracket',
  postgres: 'double',
  redshift: 'double',
  cockroachdb: 'double',
  sqlite: 'double',
  snowflake: 'double',
  oracle: 'double',
};

/** Quotes one identifier, escaping the closing quote character by doubling it. */
export function quoteIdentifier(driver: DriverId, name: string): string {
  switch (QUOTE_STYLE[driver]) {
    case 'backtick':
      return `\`${name.replace(/`/g, '``')}\``;
    case 'bracket':
      return `[${name.replace(/]/g, ']]')}]`;
    case 'double':
      return `"${name.replace(/"/g, '""')}"`;
  }
}

/**
 * `SELECT * FROM <schema>.<table>` limited to `limit` rows, in the driver's
 * own row-limiting syntax. The schema is included when known so the preview
 * runs regardless of the connection's default schema/search_path; SQLite's
 * `main` is left implicit.
 */
export function selectTopSql(driver: DriverId, table: { name: string; schema?: string }, limit = 100): string {
  const n = Math.max(1, Math.floor(limit));
  const qualify = table.schema && !(driver === 'sqlite' && table.schema === 'main');
  const target = qualify
    ? `${quoteIdentifier(driver, table.schema!)}.${quoteIdentifier(driver, table.name)}`
    : quoteIdentifier(driver, table.name);
  if (driver === 'mssql') return `SELECT TOP ${n} * FROM ${target};`;
  if (driver === 'oracle') return `SELECT * FROM ${target} FETCH FIRST ${n} ROWS ONLY;`;
  return `SELECT * FROM ${target} LIMIT ${n};`;
}
