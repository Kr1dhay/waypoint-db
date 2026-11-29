// Shared by every native bulk writer (mysqlWriter/postgresWriter/
// snowflakeWriter, and mssqlWriter/oracleWriter's own text-bind columns) —
// the value-conversion half of what sqlDialect.ts's formatLiteral does for
// the literal-SQL-text path, but producing a bindable JS value instead of
// SQL text. Drivers whose bind protocol wants a real `Date`/`Buffer` object
// (mssql, oracle) do their own conversion instead of using this — see those
// writers' own headers for why.
import type { CellValue } from '../../../../shared/types';
import type { GenericColumnType } from '../typeMapping';
import { normalizeDateTimeText } from '../sqlDialect';

// Converts one CellValue into whatever a text-protocol bind parameter should
// carry (mysql2/pg/snowflake-sdk all send bind values as text to the server
// and let the target column's own type do the parsing) — never a lossy JS
// float for big/precise numbers, matching every driver adapter's own
// toCellValue conventions this whole app already follows.
export function toTextBindValue(value: CellValue, type: GenericColumnType): CellValue | Buffer {
  if (value === null) return null;
  if (type === 'binary') return Buffer.from(String(value), 'base64');
  if (type === 'date' || type === 'timestamp' || type === 'time') {
    return normalizeDateTimeText(String(value));
  }
  // integer/bigint/float/decimal/boolean/string/json/uuid: the CellValue
  // already is the right shape — numbers/decimals stay as the exact text
  // they arrived as (or a JS number, for values small enough that the
  // source driver itself already returned one), letting the destination
  // server parse them into its own NUMERIC/DECIMAL column server-side
  // instead of round-tripping through a JS float.
  return value;
}

// A UTC `Date` for drivers whose bind API wants a real Date object rather
// than text (mssql's Table.rows.add, oracledb's DATE/TIMESTAMP binds) —
// appending 'Z' to the already-normalized "YYYY-MM-DD HH:MM:SS" text forces
// UTC interpretation, matching this app's timezone-naive "wall clock value
// as stored" convention (see drivers/dateFormat.ts's header) rather than
// letting the JS Date constructor guess the local timezone. Handles all
// three shapes a generic 'date'/'timestamp'/'time' value can arrive in: a
// bare date, a full datetime, or a bare time-of-day (TIME columns carry no
// date part at all — 1970-01-01 is just a placeholder the destination
// TIME-typed bind ignores).
export function toUtcDate(value: string): Date {
  const normalized = normalizeDateTimeText(value);
  let withDate: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    withDate = `${normalized} 00:00:00`;
  } else if (/^\d{2}:\d{2}:\d{2}/.test(normalized)) {
    withDate = `1970-01-01 ${normalized}`;
  } else {
    withDate = normalized;
  }
  return new Date(`${withDate.replace(' ', 'T')}Z`);
}
