// snowflake-sdk's "bulk array binding" feature: passing an array of arrays
// as `binds` to a single `?`-placeholder INSERT executes it once per inner
// array, all in one round trip — Snowflake's own documented bulk-insert
// mechanism, and genuinely a single execute() call for the whole batch
// rather than this app hand-formatting SQL literal text per row.
import type { Binds, Connection } from 'snowflake-sdk';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import { quoteIdentifier } from '../sqlDialect';
import type { GenericColumnType } from '../typeMapping';
import { toTextBindValue } from './shared';
import type { BulkWriter } from '../bulkWriter';

// snowflake-sdk's Bind type is `string | number | boolean | null` — no
// Buffer — so binary values bind as the same base64 text CellValue already
// carries them as (see toCellValue in ../../drivers/snowflake.ts), wrapped
// in TO_BINARY(..., 'BASE64') in the SQL text itself rather than trying to
// bind raw bytes through a bind type the SDK doesn't support.
function toSnowflakeBind(value: CellValue, type: GenericColumnType): string | number | boolean | null {
  if (type === 'binary') return value === null ? null : String(value);
  const converted = toTextBindValue(value, type);
  return Buffer.isBuffer(converted) ? converted.toString('base64') : converted;
}

export function createSnowflakeWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  const connection = handle as Connection;
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const quotedTable = quoteIdentifier(driverId, table);
      const placeholders = columnTypes.map((t) => (t === 'binary' ? `TO_BINARY(?, 'BASE64')` : '?'));
      const quotedCols = columns.map((c) => quoteIdentifier(driverId, c)).join(', ');
      const sqlText = `INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${placeholders.join(', ')})`;
      const binds: Binds = rows.map((row) => row.map((v, i) => toSnowflakeBind(v, columnTypes[i])));

      await new Promise<void>((resolve, reject) => {
        connection.execute({
          sqlText,
          binds,
          complete: (err) => (err ? reject(err) : resolve()),
        });
      });
    },
  };
}
