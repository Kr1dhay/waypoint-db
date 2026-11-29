// Factory + shared interface for the transfer engine's per-destination-
// driver bulk-insert path. Each driver family gets whichever mechanism its
// own client library actually offers for writing many rows efficiently —
// true parameterized binds, a native bulk-copy protocol, or (for the one
// driver with neither) the batched literal-SQL-text INSERT this engine used
// everywhere before. See each writers/*.ts file's own header for why that
// driver's specific choice is what it is.
import type { DriverId } from '../../../shared/driver';
import type { CellValue } from '../../../shared/types';
import { getDriverAdapter } from '../drivers/registry';
import type { DriverHandle } from '../drivers/types';
import { buildInsertStatement } from './sqlDialect';
import type { GenericColumnType } from './typeMapping';
import { createBigqueryWriter } from './writers/bigqueryWriter';
import { createMssqlWriter } from './writers/mssqlWriter';
import { createMysqlWriter } from './writers/mysqlWriter';
import { createOracleWriter } from './writers/oracleWriter';
import { createPostgresWriter } from './writers/postgresWriter';
import { createSnowflakeWriter } from './writers/snowflakeWriter';
import { createSqliteWriter } from './writers/sqliteWriter';

export interface BulkWriter {
  // columnTypes is aligned 1:1 with columns/each row in rows — same
  // convention buildInsertStatement's own signature already used.
  insertBatch(table: string, columns: string[], columnTypes: GenericColumnType[], rows: CellValue[][]): Promise<void>;
}

// Databricks (@databricks/sql, Thrift over HTTPS) has no documented batch-
// bind API — executeStatement's ordinalParameters binds exactly one row per
// call, and looping it once per row would be strictly worse than the
// batched literal-VALUES INSERT this engine already builds (500 rows in one
// statement). Falls back to exactly that — sqlDialect.ts's
// buildInsertStatement, run through the ordinary DriverAdapter.runQuery —
// until a real batch mechanism for this driver is confirmed.
function createLiteralSqlWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  const adapter = getDriverAdapter(driverId);
  return {
    async insertBatch(table, columns, columnTypes, rows) {
      const sql = buildInsertStatement(driverId, table, columns, columnTypes, rows);
      await adapter.runQuery(handle, sql);
    },
  };
}

export function createBulkWriter(driverId: DriverId, handle: DriverHandle): BulkWriter {
  switch (driverId) {
    case 'mysql':
    case 'mariadb':
      return createMysqlWriter(driverId, handle);
    case 'postgres':
    case 'redshift':
    case 'cockroachdb':
      return createPostgresWriter(driverId, handle);
    case 'sqlite':
      return createSqliteWriter(driverId, handle);
    case 'mssql':
      return createMssqlWriter(driverId, handle);
    case 'oracle':
      return createOracleWriter(driverId, handle);
    case 'snowflake':
      return createSnowflakeWriter(driverId, handle);
    case 'bigquery':
      return createBigqueryWriter(driverId, handle);
    case 'databricks':
      return createLiteralSqlWriter(driverId, handle);
  }
}
