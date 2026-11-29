// better-sqlite3's own standard bulk-insert idiom: one prepared statement,
// re-executed per row inside a single `db.transaction()` — wrapping the
// batch in a transaction is what actually matters for speed here (SQLite's
// default autocommit mode fsyncs once per statement; one transaction per
// 500-row batch cuts that to once per batch), and prepared-statement
// `.run()` binds real parameters rather than interpolating SQL text, the
// same correctness win the other native writers get from their own driver's
// bind API.
import type Database from 'better-sqlite3';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import { quoteIdentifier } from '../sqlDialect';
import type { GenericColumnType } from '../typeMapping';
import { toTextBindValue } from './shared';
import type { BulkWriter } from '../bulkWriter';

// better-sqlite3 refuses to bind a raw JS boolean at all ("SQLite3 can only
// bind numbers, strings, bigints, buffers, and null") — unlike mysql2/pg,
// which both accept one directly — so it needs converting to 0/1 here
// specifically, regardless of the destination column's declared type.
function toSqliteBindValue(value: CellValue, type: GenericColumnType): CellValue | Buffer {
  const converted = toTextBindValue(value, type);
  return typeof converted === 'boolean' ? (converted ? 1 : 0) : converted;
}

export function createSqliteWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  const db = handle as Database.Database;
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const quotedTable = quoteIdentifier(driverId, table);
      const quotedCols = columns.map((c) => quoteIdentifier(driverId, c)).join(', ');
      const placeholders = columns.map(() => '?').join(', ');
      const stmt = db.prepare(`INSERT INTO ${quotedTable} (${quotedCols}) VALUES (${placeholders})`);

      const insertAll = db.transaction((batch: CellValue[][]) => {
        for (const row of batch) {
          stmt.run(...row.map((v, i) => toSqliteBindValue(v, columnTypes[i])));
        }
      });
      insertAll(rows);
    },
  };
}
