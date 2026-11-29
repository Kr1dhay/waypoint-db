// SQL Server's real bulk-copy protocol (TDS bulk insert, via the `mssql`
// package's Table/Request.bulk() API) — the biggest speed win of any writer
// here, since it bypasses per-row INSERT parsing entirely. This requires the
// destination table to already exist with matching column metadata (see
// `bulkTable.create = false` below) — always true by the time engine.ts
// calls this, since CREATE TABLE (if needed) already ran first.
import sql, { type ISqlType, type ConnectionPool, type Transaction } from 'mssql';
import type { DriverId } from '../../../../shared/driver';
import type { CellValue } from '../../../../shared/types';
import type { DriverHandle } from '../../drivers/types';
import type { GenericColumnType } from '../typeMapping';
import { toUtcDate } from './shared';
import type { BulkWriter } from '../bulkWriter';

// mssql's CJS module.exports has Table as a plain property, not a
// statically analyzable named ESM export (see Node's cjs-module-lexer) —
// same situation mssql.ts's own ConnectionPool/Transaction destructuring
// works around.
const { Table: TableCtor } = sql;

// Mirrors typeMapping.ts's ddlTypeFor mssql case exactly — the destination
// table (if this transfer created it) was built with these same DDL types,
// so the bulk-load column metadata below must describe the same shapes or
// tedious's bulk protocol will reject the batch as a type mismatch.
function mssqlColumnType(type: GenericColumnType): ISqlType {
  switch (type) {
    case 'integer':
      return sql.Int();
    case 'bigint':
      return sql.BigInt();
    case 'float':
      return sql.Float();
    case 'decimal':
      return sql.Decimal(38, 10);
    case 'boolean':
      return sql.Bit();
    case 'string':
    case 'json':
      return sql.NVarChar(sql.MAX);
    case 'date':
      return sql.Date();
    case 'timestamp':
      return sql.DateTime2();
    case 'time':
      return sql.Time();
    case 'binary':
      return sql.VarBinary(sql.MAX);
    case 'uuid':
      return sql.UniqueIdentifier();
  }
}

// IRow's allowed shape (see @types/mssql) — bound as real typed values, not
// SQL text, so integer/bigint/decimal go through as numeric strings (tedious's
// own bulk validators parse those exactly, avoiding the JS-float precision
// loss a real `number` conversion would risk for large/high-precision values).
function toMssqlValue(value: CellValue, type: GenericColumnType): string | number | boolean | Date | Buffer | null {
  if (value === null) return null;
  if (type === 'binary') return Buffer.from(String(value), 'base64');
  if (type === 'date' || type === 'timestamp' || type === 'time') return toUtcDate(String(value));
  if (type === 'boolean') return typeof value === 'boolean' ? value : value !== 0 && value !== '0';
  return String(value);
}

export function createMssqlWriter(_driverId: DriverId, handle: DriverHandle): BulkWriter {
  // Both a ConnectionPool and a Transaction expose the same .request() the
  // bulk API hangs off of — mirrors mssql.ts's own requestFor, which is why
  // DriverHandle can stay opaque to every other caller.
  const target = handle as ConnectionPool | Transaction;
  return {
    async insertBatch(
      table: string,
      columns: string[],
      columnTypes: GenericColumnType[],
      rows: CellValue[][],
    ): Promise<void> {
      // No identifier quoting here, unlike every other writer — the Table
      // object identifies the destination by raw name through tedious's own
      // bulk-load protocol, not a generated SQL string, so there's no
      // injection surface to quote against.
      const bulkTable = new TableCtor(table);
      bulkTable.create = false;
      columns.forEach((name, i) => bulkTable.columns.add(name, mssqlColumnType(columnTypes[i]), { nullable: true }));
      for (const row of rows) {
        bulkTable.rows.add(...row.map((v, i) => toMssqlValue(v, columnTypes[i])));
      }
      await target.request().bulk(bulkTable);
    },
  };
}
