// oracledb's executeMany() — Oracle's own documented batch-bind mechanism
// ("like calling connection.execute() multiple times but requires fewer
// round-trips"), one call for the whole batch instead of building an
// `INSERT ALL ... SELECT 1 FROM DUAL` literal-text statement.
import oracledb, { type BindDefinition, type BindParameters } from 'oracledb';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import type { GenericColumnType } from '../typeMapping';
import { toUtcDate } from './shared';
import type { BulkWriter } from '../bulkWriter';

// `handle` is either the Pool itself (check out a connection, use it,
// release it — same as an ordinary query) or a Connection already pinned
// for a transaction — mirrors ../../drivers/oracle.ts's own checkoutConnection,
// duplicated here rather than imported since that helper isn't exported
// (kept private to runQuery/getSchema's own use there).
function isPool(handle: DriverHandle): handle is oracledb.Pool {
  return typeof (handle as oracledb.Pool).getConnection === 'function';
}

// Generous fixed maxSize for string-bound columns — executeMany requires an
// explicit maxSize for string/buffer binds when using bindDefs (it can't
// safely infer one across a whole batch the way a single execute() call
// does), and too small a value throws rather than truncating. 1MB
// comfortably covers ordinary text, including CLOB-mapped 'string' columns
// (Oracle's own driver docs: a STRING bind with maxSize > 32767 against a
// CLOB column is handled as an internal LOB bind automatically). A single
// value larger than this is the one case this bulk path doesn't handle — an
// accepted limitation rather than a per-batch dynamic scan for the real max.
const STRING_MAX_SIZE = 1_000_000;

function bindDefFor(type: GenericColumnType): BindDefinition {
  switch (type) {
    case 'date':
    case 'timestamp':
    case 'time':
      return { type: oracledb.DATE };
    case 'binary':
      return { type: oracledb.BUFFER, maxSize: STRING_MAX_SIZE };
    default:
      // integer/bigint/float/decimal/boolean/string/json/uuid: bound as
      // text — Oracle's own implicit string->NUMBER conversion on insert
      // means a large/high-precision value never has to round-trip through
      // a JS `number` and risk losing precision.
      return { type: oracledb.STRING, maxSize: STRING_MAX_SIZE };
  }
}

function toOracleValue(value: CellValue, type: GenericColumnType): string | Date | Buffer | null {
  if (value === null) return null;
  if (type === 'binary') return Buffer.from(String(value), 'base64');
  if (type === 'date' || type === 'timestamp' || type === 'time') return toUtcDate(String(value));
  if (type === 'boolean') {
    const truthy = typeof value === 'boolean' ? value : value !== 0 && value !== '0';
    return truthy ? '1' : '0';
  }
  return String(value);
}

function quoteOracleIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

export function createOracleWriter(_driverId: DriverId, handle: DriverHandle): BulkWriter {
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const connection = isPool(handle) ? await handle.getConnection() : (handle as oracledb.Connection);
      try {
        const placeholders = columns.map((_, i) => `:${i + 1}`).join(', ');
        const sqlText = `INSERT INTO ${quoteOracleIdent(table)} (${columns.map(quoteOracleIdent).join(', ')}) VALUES (${placeholders})`;

        const binds: BindParameters[] = rows.map((row) => row.map((v, i) => toOracleValue(v, columnTypes[i])));
        const bindDefs = columnTypes.map((t) => bindDefFor(t));

        await connection.executeMany(sqlText, binds, { autoCommit: true, bindDefs });
      } finally {
        if (isPool(handle)) await connection.close();
      }
    },
  };
}
