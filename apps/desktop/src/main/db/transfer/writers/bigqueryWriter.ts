// BigQuery's own documented bulk-load mechanism — Table#insert()'s
// streaming-insert API — rather than a generated `INSERT ... VALUES` DML
// statement. BigQuery's own docs are explicit that DML INSERT is not meant
// for bulk loading (it has separate, much lower quota limits than streaming
// inserts or load jobs), so this isn't just a style preference the way it is
// for the wire-protocol drivers — the literal-SQL path would have been the
// genuinely wrong tool for this destination.
import { BigQuery } from '@google-cloud/bigquery';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import type { BigQueryHandle } from '../../drivers/bigquery';
import type { GenericColumnType } from '../typeMapping';
import type { BulkWriter } from '../bulkWriter';

// insert() takes plain row objects keyed by column name — BigQuery's own
// date/time wrapper helpers (BigQuery.date/.datetime/.time/.timestamp) are
// what its client library expects for temporal fields rather than a bare
// string, so the destination generic type decides which helper applies
// (matches typeMapping.ts's ddlTypeFor bigquery case: 'date' -> DATE,
// 'timestamp' -> TIMESTAMP; there is no separate DATETIME mapping here).
function toBigQueryValue(value: CellValue, type: GenericColumnType): unknown {
  if (value === null) return null;
  const text = String(value);
  switch (type) {
    case 'date':
      return BigQuery.date(text.slice(0, 10));
    case 'timestamp':
      return BigQuery.timestamp(text.replace('T', ' '));
    case 'time':
      return BigQuery.time(text);
    case 'binary':
      // BigQuery BYTES columns accept a base64 string directly via the
      // streaming insert API — CellValue already carries binary values
      // base64-encoded (see every adapter's own toCellValue), so no
      // decode/re-encode round trip is needed here at all.
      return text;
    default:
      // integer/bigint/float/decimal/boolean/string/json/uuid all pass
      // through as-is — BigQuery's insert() accepts numeric strings for
      // INT64/NUMERIC/BIGNUMERIC columns without any precision loss, the
      // same "never route through a JS float" convention every other
      // writer here follows.
      return value;
  }
}

export function createBigqueryWriter(_driverId: DriverId, handle: DriverHandle): BulkWriter {
  const { client, config } = handle as BigQueryHandle;
  return {
    async insertBatch(
      tableName: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const rowObjects = rows.map((row) =>
        Object.fromEntries(columns.map((col, i) => [col, toBigQueryValue(row[i], columnTypes[i])])),
      );
      await client.dataset(config.dataset).table(tableName).insert(rowObjects);
    },
  };
}
