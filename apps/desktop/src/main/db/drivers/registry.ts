import type { DriverId } from '../../../shared/driver';
import { bigqueryAdapter } from './bigquery';
import { databricksAdapter } from './databricks';
import { mssqlAdapter } from './mssql';
import { mysqlAdapter } from './mysql';
import { oracleAdapter } from './oracle';
import { postgresAdapter } from './postgres';
import { snowflakeAdapter } from './snowflake';
import { sqliteAdapter } from './sqlite';
import type { DriverAdapter } from './types';

const adapters: Record<DriverId, DriverAdapter> = {
  mysql: mysqlAdapter,
  // MariaDB is MySQL wire-protocol compatible — same mysql2 client, same
  // adapter, no new driver code. Only its own DriverId/label/port exist so
  // it reads as its own product in the UI rather than an alias of 'mysql'.
  mariadb: mysqlAdapter,
  postgres: postgresAdapter,
  // Amazon Redshift is a fork of Postgres 8.0.2 and speaks the same wire
  // protocol — same pg client, same adapter, no new driver code.
  redshift: postgresAdapter,
  // CockroachDB speaks the same wire protocol too — same pg client, same
  // adapter, no new driver code.
  cockroachdb: postgresAdapter,
  sqlite: sqliteAdapter,
  // Snowflake has no wire-protocol relative here — its own client
  // (snowflake-sdk) and its own adapter.
  snowflake: snowflakeAdapter,
  // Neither does Databricks — its own client (@databricks/sql, Thrift over
  // HTTPS) and its own adapter.
  databricks: databricksAdapter,
  // SQL Server has no wire-protocol relative here either — its own client
  // (mssql, TDS via tedious) and its own adapter.
  mssql: mssqlAdapter,
  // Nor Oracle — its own client (oracledb, Oracle's own official driver,
  // Thin mode — no Instant Client, no native compile) and its own adapter.
  oracle: oracleAdapter,
  // Nor BigQuery — no wire protocol at all (a stateless HTTPS/gRPC API, not
  // a connection), its own client (@google-cloud/bigquery) and its own
  // adapter.
  bigquery: bigqueryAdapter,
};

export function getDriverAdapter(id: DriverId): DriverAdapter {
  return adapters[id];
}
