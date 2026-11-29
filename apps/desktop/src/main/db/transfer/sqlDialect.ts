// Per-driver SQL text generation for the transfer engine. Every driver
// adapter's runQuery (see ../drivers/types.ts) takes one literal SQL string
// and executes it as-is — there is no parameter-binding path for arbitrary
// generated SQL anywhere else in this app either (proposeSql's approved text
// runs the same way), so this module builds fully-inlined, per-dialect SQL
// text rather than trying to bolt parameterization onto seven different
// drivers that don't share a placeholder syntax anyway.
import type { CellValue } from '../../../shared/types';
import type { DriverId } from '../../../shared/driver';
import { ddlTypeFor, type GenericColumnType } from './typeMapping';

export function quoteIdentifier(driver: DriverId, name: string): string {
  switch (driver) {
    case 'mysql':
    case 'mariadb':
    case 'databricks':
    case 'bigquery':
      return `\`${name.replace(/`/g, '``')}\``;
    case 'mssql':
      return `[${name.replace(/]/g, ']]')}]`;
    // postgres/redshift/cockroachdb/sqlite/snowflake/oracle all use ANSI
    // double quotes.
    default:
      return `"${name.replace(/"/g, '""')}"`;
  }
}

function escapeString(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

// "YYYY-MM-DDTHH:MM:SS" is the one date/time text shape every driver in this
// app converges on for CellValue (see drivers/dateFormat.ts's
// formatDateTimeText, and the mssql/oracle adapters' own equivalent Date
// formatting) — but no supported dialect's implicit string-to-date
// conversion accepts the 'T' separator, only a space. A value that doesn't
// match this exact shape (e.g. raw SQLite TEXT that was never one of this
// app's own DATETIME columns) passes through unchanged rather than being
// mangled. Exported — the native bulk writers (./writers/*.ts) need the same
// normalization when building Date objects/bind values, not just literal text.
export function normalizeDateTimeText(raw: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace('T', ' ') : raw;
}

// value is whatever the *source* driver's runQuery already produced as a
// CellValue; `type` is the *destination* column's generic type (see
// engine.ts) — together they decide both how to read the incoming value and
// how the destination dialect needs it spelled.
export function formatLiteral(driver: DriverId, value: CellValue, type: GenericColumnType): string {
  if (value === null || value === undefined) return 'NULL';

  if (type === 'boolean') {
    const truthy = typeof value === 'boolean' ? value : value !== 0 && value !== '0' && value !== 'false';
    if (
      driver === 'postgres' ||
      driver === 'redshift' ||
      driver === 'cockroachdb' ||
      driver === 'snowflake' ||
      driver === 'databricks' ||
      driver === 'bigquery'
    ) {
      return truthy ? 'TRUE' : 'FALSE';
    }
    // mysql/mariadb/sqlite/mssql/oracle have no real boolean literal in this
    // position — 1/0 is what their own BIT/TINYINT(1)/NUMBER(1) columns want.
    return truthy ? '1' : '0';
  }

  if (type === 'integer' || type === 'bigint' || type === 'float' || type === 'decimal') {
    // Every adapter already keeps big/precise numbers as exact text rather
    // than a lossy JS float (see dateFormat.ts's header and each driver's
    // toCellValue) — inserted as a bare numeric literal, not quoted, since
    // quoting it would hand some drivers (Oracle) a string where a NUMBER
    // column expects a number.
    return String(value);
  }

  if (type === 'binary') {
    // Every adapter's toCellValue already base64-encodes Buffer/BLOB values
    // for CellValue — decode back to raw bytes, then re-encode as hex, the
    // one binary-literal format every destination dialect below understands
    // one way or another (base64 isn't universally accepted as a bare
    // literal the way hex is).
    const hex = Buffer.from(String(value), 'base64').toString('hex');
    switch (driver) {
      case 'mysql':
      case 'mariadb':
      case 'sqlite':
        return `X'${hex}'`;
      case 'postgres':
      case 'redshift':
      case 'cockroachdb':
        return `'\\x${hex}'`;
      case 'mssql':
        return `0x${hex}`;
      case 'snowflake':
        return `TO_BINARY('${hex}', 'HEX')`;
      case 'databricks':
        return `unhex('${hex}')`;
      case 'oracle':
        return `HEXTORAW('${hex}')`;
      case 'bigquery':
        return `FROM_HEX('${hex}')`;
    }
  }

  if (type === 'date' || type === 'timestamp') {
    const text = normalizeDateTimeText(String(value));
    // Oracle has no reliable implicit string->DATE/TIMESTAMP conversion
    // (it depends on the session's NLS_DATE_FORMAT, which this app doesn't
    // control) — TO_DATE/TO_TIMESTAMP with an explicit format mask sidesteps
    // that entirely.
    if (driver === 'oracle') {
      const fn = type === 'date' ? 'TO_DATE' : 'TO_TIMESTAMP';
      return `${fn}(${escapeString(text)}, 'YYYY-MM-DD HH24:MI:SS')`;
    }
    return escapeString(text);
  }

  // 'time' and the string/json/uuid fallback: a plain quoted string literal
  // is what every destination dialect's own DDL type for these (see
  // typeMapping.ts's ddlTypeFor) accepts directly.
  return escapeString(String(value));
}

// ORDER BY is mandatory for OFFSET/FETCH on mssql/oracle, and load-bearing
// everywhere else too — without it, paging through a table in batches has no
// guarantee two consecutive pages don't overlap or skip rows. `orderByExpr`
// is the source table's primary-key column list (quoted, comma-joined) when
// one exists, or the portable "ORDER BY 1" fallback otherwise (see
// engine.ts) — ordinal ORDER BY is valid SQL-92 across every driver here.
// `columns` is an explicit list (never `SELECT *`) so the result's column
// order is guaranteed to match `columns` exactly — the caller (engine.ts)
// depends on that to line values up positionally with the destination
// insert's own column/type list.
export function buildPagedSelect(
  driver: DriverId,
  table: string,
  columns: string[],
  whereSql: string | undefined,
  orderByExpr: string,
  limit: number,
  offset: number,
): string {
  const selectList = columns.map((c) => quoteIdentifier(driver, c)).join(', ');
  const base =
    `SELECT ${selectList} FROM ${quoteIdentifier(driver, table)}` +
    (whereSql ? ` WHERE ${whereSql}` : '') +
    ` ORDER BY ${orderByExpr}`;
  if (driver === 'mssql' || driver === 'oracle') {
    return `${base} OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`;
  }
  return `${base} LIMIT ${limit} OFFSET ${offset}`;
}

// Keyset ("seek method") pagination — the preferred paging strategy when the
// source table has a single-column primary key (see engine.ts). Unlike
// OFFSET/LIMIT, which makes the database re-scan and discard every row
// before the current page on every single request (degrading toward O(n²)
// over a full table), `WHERE pk > <last seen pk> ORDER BY pk LIMIT n` lets
// every dialect's query planner seek directly to the right spot via the
// primary key's own index, regardless of how many pages came before.
// `afterValueLiteral` is null for the first page (no lower bound yet), or
// the already-dialect-formatted literal of the previous page's last row's PK
// value otherwise (see formatLiteral — same helper the literal-INSERT path
// uses, reused here since it already knows how to spell every generic type
// correctly per driver).
export function buildKeysetSelect(
  driver: DriverId,
  table: string,
  columns: string[],
  whereSql: string | undefined,
  pkColumn: string,
  afterValueLiteral: string | null,
  limit: number,
): string {
  const selectList = columns.map((c) => quoteIdentifier(driver, c)).join(', ');
  const conditions: string[] = [];
  if (whereSql) conditions.push(`(${whereSql})`);
  if (afterValueLiteral !== null) conditions.push(`${quoteIdentifier(driver, pkColumn)} > ${afterValueLiteral}`);
  const whereClause = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  const base =
    `SELECT ${selectList} FROM ${quoteIdentifier(driver, table)}${whereClause}` +
    ` ORDER BY ${quoteIdentifier(driver, pkColumn)}`;
  if (driver === 'mssql' || driver === 'oracle') {
    return `${base} OFFSET 0 ROWS FETCH NEXT ${limit} ROWS ONLY`;
  }
  return `${base} LIMIT ${limit}`;
}

export function buildCountQuery(driver: DriverId, table: string, whereSql?: string): string {
  return `SELECT COUNT(*) AS cnt FROM ${quoteIdentifier(driver, table)}` + (whereSql ? ` WHERE ${whereSql}` : '');
}

export function buildCreateTable(
  driver: DriverId,
  table: string,
  columns: { name: string; type: GenericColumnType }[],
): string {
  const colDefs = columns.map((c) => `${quoteIdentifier(driver, c.name)} ${ddlTypeFor(driver, c.type)}`).join(', ');
  return `CREATE TABLE ${quoteIdentifier(driver, table)} (${colDefs})`;
}

// columnTypes is aligned 1:1 with `columns`/each row in `rows` — the
// *destination* column's generic type, used only to decide literal
// formatting (see formatLiteral above).
export function buildInsertStatement(
  driver: DriverId,
  table: string,
  columns: string[],
  columnTypes: GenericColumnType[],
  rows: CellValue[][],
): string {
  const quotedTable = quoteIdentifier(driver, table);
  const quotedCols = columns.map((c) => quoteIdentifier(driver, c)).join(', ');
  const rowLiterals = rows.map((row) => row.map((v, i) => formatLiteral(driver, v, columnTypes[i])).join(', '));

  if (driver === 'oracle') {
    // Oracle has no multi-row VALUES syntax (`VALUES (1,2),(3,4)` is a
    // syntax error) — INSERT ALL is its single-statement equivalent (one
    // INTO clause per row), needed because every driver adapter's runQuery
    // executes exactly one statement per call, so a multi-statement batch
    // isn't an option either.
    const intoClauses = rowLiterals.map((literals) => `INTO ${quotedTable} (${quotedCols}) VALUES (${literals})`);
    return `INSERT ALL ${intoClauses.join(' ')} SELECT 1 FROM DUAL`;
  }

  const valueTuples = rowLiterals.map((literals) => `(${literals})`);
  return `INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${valueTuples.join(', ')}`;
}
