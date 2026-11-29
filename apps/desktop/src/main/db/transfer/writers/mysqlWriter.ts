// mysql2's own documented "Escaping query values" bulk-insert idiom: a
// single `?` placeholder bound to a *nested* array (one inner array per row)
// expands into `(v1,v2),(v3,v4),...` — the library escapes every value
// itself rather than this app hand-formatting SQL literal text, removing an
// entire class of "did I escape this right" risk the old formatLiteral path
// carried. Shared by mysql and mariadb — both dispatch through the same
// mysql2 client (see ../../drivers/registry.ts).
import type mysql from 'mysql2/promise';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import { quoteIdentifier } from '../sqlDialect';
import type { GenericColumnType } from '../typeMapping';
import { toTextBindValue } from './shared';
import type { BulkWriter } from '../bulkWriter';

export function createMysqlWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  const pool = handle as mysql.Pool;
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const quotedTable = quoteIdentifier(driverId, table);
      const quotedCols = columns.map((c) => quoteIdentifier(driverId, c)).join(', ');
      const values = rows.map((row) => row.map((v, i) => toTextBindValue(v, columnTypes[i])));
      await pool.query(`INSERT INTO ${quotedTable} (${quotedCols}) VALUES ?`, [values]);
    },
  };
}
