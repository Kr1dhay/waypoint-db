// True parameterized multi-row INSERT via pg's extended query protocol
// (real bind parameters over the wire, not client-side string escaping) —
// shared by postgres, redshift, and cockroachdb, all of which dispatch
// through the same `pg` client (see ../../drivers/registry.ts).
import type { Pool } from 'pg';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import { quoteIdentifier } from '../sqlDialect';
import type { GenericColumnType } from '../typeMapping';
import { toTextBindValue } from './shared';
import type { BulkWriter } from '../bulkWriter';

// Postgres's wire protocol caps a single query at 65535 bind parameters —
// at the engine's BATCH_SIZE of 500 rows, that's only a real limit for a
// table wider than ~131 columns, an edge case not worth pre-splitting a
// batch for; hitting it surfaces as a clear Postgres error rather than a
// silent truncation.
export function createPostgresWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  const pool = handle as Pool;
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      const quotedTable = quoteIdentifier(driverId, table);
      const quotedCols = columns.map((c) => quoteIdentifier(driverId, c)).join(', ');

      const flatValues: unknown[] = [];
      const tuples = rows.map((row) => {
        const placeholders = row.map((v, i) => {
          flatValues.push(toTextBindValue(v, columnTypes[i]));
          return `$${flatValues.length}`;
        });
        return `(${placeholders.join(', ')})`;
      });

      await pool.query(`INSERT INTO ${quotedTable} (${quotedCols}) VALUES ${tuples.join(', ')}`, flatValues);
    },
  };
}
