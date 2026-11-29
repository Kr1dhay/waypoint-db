// Cross-driver column type mapping for the transfer engine's auto-create
// path (TransferConfig.createTableIfNotExists). Every driver's getSchema
// (see ../drivers/*.ts) reports ColumnMeta.dataType as a bare type-name
// string — no length/precision/scale (information_schema.DATA_TYPE and its
// per-driver equivalents don't carry that, only NUMERIC_PRECISION/
// CHARACTER_MAXIMUM_LENGTH-style sibling columns, which none of the
// adapters fetch today). Rather than risk truncating a column that turns
// out to be longer than some default VARCHAR(n), every variable-length
// mapping below (string/decimal/binary) intentionally maps to each
// destination driver's "unbounded" type — TEXT, NVARCHAR(MAX), CLOB,
// NUMBER(38,10), etc. A generated destination table is meant to safely hold
// whatever the source has, not to reproduce the source's exact DDL.
import type { DriverId } from '../../../shared/driver';

// The fixed set every source dataType string normalizes to before being
// re-projected onto a destination driver's own DDL vocabulary. This is the
// layer that makes N drivers only need N mappings each way (2N total)
// instead of N*N direct pairings.
export type GenericColumnType =
  | 'integer'
  | 'bigint'
  | 'float'
  | 'decimal'
  | 'boolean'
  | 'string'
  | 'date'
  | 'timestamp'
  | 'time'
  | 'binary'
  | 'json'
  | 'uuid';

// SQLite is free-form (a column's declared type is whatever the table's
// CREATE TABLE literally said, not a fixed catalog vocabulary) — matched by
// SQLite's own "type affinity" substring rules
// (https://www.sqlite.org/datatype3.html#determination_of_column_affinity)
// rather than an exact lookup table, since a declared type like
// "VARCHAR(255)" or "UNSIGNED BIG INT" never appears verbatim in any
// lookup table.
function sqliteAffinity(dataType: string): GenericColumnType {
  const t = dataType.toUpperCase();
  if (t.includes('INT')) return 'integer';
  if (t.includes('CHAR') || t.includes('CLOB') || t.includes('TEXT')) return 'string';
  if (t.includes('BLOB') || t === '') return 'binary';
  if (t.includes('REAL') || t.includes('FLOA') || t.includes('DOUB')) return 'float';
  if (t.includes('BOOL')) return 'boolean';
  if (t.includes('DATE') || t.includes('TIME')) return 'timestamp';
  return 'decimal'; // SQLite's own affinity rules fall back to NUMERIC here
}

const MYSQL_TYPES: Record<string, GenericColumnType> = {
  tinyint: 'integer',
  smallint: 'integer',
  mediumint: 'integer',
  int: 'integer',
  integer: 'integer',
  bigint: 'bigint',
  float: 'float',
  double: 'float',
  decimal: 'decimal',
  numeric: 'decimal',
  boolean: 'boolean',
  bool: 'boolean',
  date: 'date',
  datetime: 'timestamp',
  timestamp: 'timestamp',
  time: 'time',
  year: 'integer',
  char: 'string',
  varchar: 'string',
  tinytext: 'string',
  text: 'string',
  mediumtext: 'string',
  longtext: 'string',
  enum: 'string',
  set: 'string',
  json: 'json',
  binary: 'binary',
  varbinary: 'binary',
  tinyblob: 'binary',
  blob: 'binary',
  mediumblob: 'binary',
  longblob: 'binary',
};

const POSTGRES_TYPES: Record<string, GenericColumnType> = {
  smallint: 'integer',
  integer: 'integer',
  bigint: 'bigint',
  'smallint[]': 'string',
  real: 'float',
  'double precision': 'float',
  numeric: 'decimal',
  decimal: 'decimal',
  money: 'decimal',
  boolean: 'boolean',
  date: 'date',
  'timestamp without time zone': 'timestamp',
  'timestamp with time zone': 'timestamp',
  'time without time zone': 'time',
  'time with time zone': 'time',
  interval: 'string',
  character: 'string',
  'character varying': 'string',
  text: 'string',
  uuid: 'uuid',
  json: 'json',
  jsonb: 'json',
  bytea: 'binary',
  xml: 'string',
  inet: 'string',
  cidr: 'string',
  macaddr: 'string',
};

const SNOWFLAKE_TYPES: Record<string, GenericColumnType> = {
  number: 'decimal',
  decimal: 'decimal',
  numeric: 'decimal',
  int: 'integer',
  integer: 'integer',
  bigint: 'bigint',
  smallint: 'integer',
  tinyint: 'integer',
  float: 'float',
  float4: 'float',
  float8: 'float',
  double: 'float',
  'double precision': 'float',
  real: 'float',
  varchar: 'string',
  char: 'string',
  character: 'string',
  string: 'string',
  text: 'string',
  boolean: 'boolean',
  date: 'date',
  datetime: 'timestamp',
  timestamp: 'timestamp',
  timestamp_ltz: 'timestamp',
  timestamp_ntz: 'timestamp',
  timestamp_tz: 'timestamp',
  time: 'time',
  variant: 'json',
  object: 'json',
  array: 'json',
  binary: 'binary',
  varbinary: 'binary',
};

const DATABRICKS_TYPES: Record<string, GenericColumnType> = {
  tinyint: 'integer',
  smallint: 'integer',
  int: 'integer',
  integer: 'integer',
  bigint: 'bigint',
  float: 'float',
  double: 'float',
  decimal: 'decimal',
  boolean: 'boolean',
  string: 'string',
  varchar: 'string',
  char: 'string',
  date: 'date',
  timestamp: 'timestamp',
  timestamp_ntz: 'timestamp',
  binary: 'binary',
  array: 'json',
  map: 'json',
  struct: 'json',
};

const MSSQL_TYPES: Record<string, GenericColumnType> = {
  tinyint: 'integer',
  smallint: 'integer',
  int: 'integer',
  bigint: 'bigint',
  decimal: 'decimal',
  numeric: 'decimal',
  smallmoney: 'decimal',
  money: 'decimal',
  float: 'float',
  real: 'float',
  bit: 'boolean',
  date: 'date',
  datetime: 'timestamp',
  datetime2: 'timestamp',
  smalldatetime: 'timestamp',
  datetimeoffset: 'timestamp',
  time: 'time',
  char: 'string',
  varchar: 'string',
  text: 'string',
  nchar: 'string',
  nvarchar: 'string',
  ntext: 'string',
  xml: 'string',
  uniqueidentifier: 'uuid',
  binary: 'binary',
  varbinary: 'binary',
  image: 'binary',
};

const ORACLE_TYPES: Record<string, GenericColumnType> = {
  number: 'decimal',
  float: 'float',
  binary_float: 'float',
  binary_double: 'float',
  varchar2: 'string',
  nvarchar2: 'string',
  char: 'string',
  nchar: 'string',
  clob: 'string',
  nclob: 'string',
  long: 'string',
  date: 'timestamp', // Oracle DATE always carries a time component, unlike ANSI DATE
  timestamp: 'timestamp',
  blob: 'binary',
  raw: 'binary',
  long_raw: 'binary',
};

// BigQuery's own INFORMATION_SCHEMA.COLUMNS.data_type vocabulary (GoogleSQL
// type names) — datetime has no timezone, unlike timestamp, but both map to
// this app's single 'timestamp' generic bucket the same way postgres.ts's
// two TIMESTAMP variants already do above.
const BIGQUERY_TYPES: Record<string, GenericColumnType> = {
  int64: 'bigint',
  float64: 'float',
  numeric: 'decimal',
  bignumeric: 'decimal',
  bool: 'boolean',
  string: 'string',
  date: 'date',
  datetime: 'timestamp',
  timestamp: 'timestamp',
  time: 'time',
  bytes: 'binary',
  json: 'json',
  geography: 'string',
};

// Every table lookup above is keyed lowercase; Oracle/Snowflake often report
// dataType in upper/mixed case (ALL_TAB_COLUMNS.DATA_TYPE, Snowflake's
// INFORMATION_SCHEMA.COLUMNS.DATA_TYPE), mysql/postgres/mssql/databricks
// already come back lowercase from their own catalogs but this normalizes
// regardless. Oracle also appends precision to some type names inline in
// rare cases (e.g. "TIMESTAMP(6)") — stripped here since none of the tables
// above key on anything but the bare name.
function normalize(dataType: string): string {
  return dataType.toLowerCase().replace(/\(.*\)$/, '').trim();
}

const TABLE_BY_DRIVER: Partial<Record<DriverId, Record<string, GenericColumnType>>> = {
  mysql: MYSQL_TYPES,
  mariadb: MYSQL_TYPES,
  postgres: POSTGRES_TYPES,
  redshift: POSTGRES_TYPES,
  snowflake: SNOWFLAKE_TYPES,
  databricks: DATABRICKS_TYPES,
  mssql: MSSQL_TYPES,
  oracle: ORACLE_TYPES,
  // CockroachDB reports the same INFORMATION_SCHEMA.COLUMNS.data_type
  // vocabulary as Postgres.
  cockroachdb: POSTGRES_TYPES,
  bigquery: BIGQUERY_TYPES,
};

// Falls back to 'string' for anything unrecognized — safer than throwing
// partway through a transfer over one exotic column type the source driver
// added since this table was written; a TEXT/CLOB/NVARCHAR(MAX) destination
// column can hold literally anything, so worst case a query that expected a
// number does a cast, not a failed transfer.
export function genericTypeFromSource(driver: DriverId, dataType: string): GenericColumnType {
  if (driver === 'sqlite') return sqliteAffinity(dataType);
  const table = TABLE_BY_DRIVER[driver];
  const normalized = normalize(dataType);
  return table?.[normalized] ?? 'string';
}

// The inverse projection: generic type -> this destination driver's own DDL
// type. Every entry is deliberately the driver's "won't truncate/overflow"
// choice (see file header) rather than its most storage-efficient one.
export function ddlTypeFor(driver: DriverId, type: GenericColumnType): string {
  switch (driver) {
    case 'mysql':
    case 'mariadb':
      return {
        integer: 'INT',
        bigint: 'BIGINT',
        float: 'DOUBLE',
        decimal: 'DECIMAL(38,10)',
        boolean: 'TINYINT(1)',
        string: 'TEXT',
        date: 'DATE',
        timestamp: 'DATETIME',
        time: 'TIME',
        binary: 'LONGBLOB',
        json: 'JSON',
        uuid: 'CHAR(36)',
      }[type];
    case 'postgres':
    case 'redshift':
    case 'cockroachdb':
      return {
        integer: 'INTEGER',
        bigint: 'BIGINT',
        float: 'DOUBLE PRECISION',
        decimal: 'NUMERIC',
        boolean: 'BOOLEAN',
        string: 'TEXT',
        date: 'DATE',
        timestamp: 'TIMESTAMP',
        time: 'TIME',
        // Redshift has no BYTEA/JSONB/UUID — degrades to the same text-based
        // storage every other exotic type on this driver already falls back
        // to (see genericTypeFromSource's own fallback comment above).
        binary: driver === 'redshift' ? 'VARCHAR(65535)' : 'BYTEA',
        json: driver === 'redshift' ? 'VARCHAR(65535)' : 'JSONB',
        uuid: driver === 'redshift' ? 'VARCHAR(36)' : 'UUID',
      }[type];
    case 'sqlite':
      return {
        integer: 'INTEGER',
        bigint: 'INTEGER',
        float: 'REAL',
        decimal: 'NUMERIC',
        boolean: 'INTEGER',
        string: 'TEXT',
        date: 'TEXT',
        timestamp: 'TEXT',
        time: 'TEXT',
        binary: 'BLOB',
        json: 'TEXT',
        uuid: 'TEXT',
      }[type];
    case 'snowflake':
      return {
        integer: 'NUMBER(38,0)',
        bigint: 'NUMBER(38,0)',
        float: 'FLOAT',
        decimal: 'NUMBER(38,10)',
        boolean: 'BOOLEAN',
        string: 'VARCHAR',
        date: 'DATE',
        timestamp: 'TIMESTAMP_NTZ',
        time: 'TIME',
        binary: 'BINARY',
        json: 'VARIANT',
        uuid: 'VARCHAR(36)',
      }[type];
    case 'databricks':
      return {
        integer: 'INT',
        bigint: 'BIGINT',
        float: 'DOUBLE',
        decimal: 'DECIMAL(38,10)',
        boolean: 'BOOLEAN',
        string: 'STRING',
        date: 'DATE',
        timestamp: 'TIMESTAMP',
        // Spark SQL has no TIME type at all.
        time: 'STRING',
        binary: 'BINARY',
        json: 'STRING',
        uuid: 'STRING',
      }[type];
    case 'mssql':
      return {
        integer: 'INT',
        bigint: 'BIGINT',
        float: 'FLOAT',
        decimal: 'DECIMAL(38,10)',
        boolean: 'BIT',
        string: 'NVARCHAR(MAX)',
        date: 'DATE',
        timestamp: 'DATETIME2',
        time: 'TIME',
        binary: 'VARBINARY(MAX)',
        json: 'NVARCHAR(MAX)',
        uuid: 'UNIQUEIDENTIFIER',
      }[type];
    case 'oracle':
      return {
        integer: 'NUMBER(19,0)',
        bigint: 'NUMBER(19,0)',
        float: 'BINARY_DOUBLE',
        decimal: 'NUMBER(38,10)',
        boolean: 'NUMBER(1,0)', // No native BOOLEAN in table columns pre-23c
        string: 'CLOB',
        date: 'DATE',
        timestamp: 'TIMESTAMP',
        // No native TIME type in Oracle either.
        time: 'VARCHAR2(32)',
        binary: 'BLOB',
        json: 'CLOB',
        uuid: 'VARCHAR2(36)',
      }[type];
    case 'bigquery':
      return {
        integer: 'INT64',
        bigint: 'INT64',
        float: 'FLOAT64',
        // BIGNUMERIC over NUMERIC — this file's own "won't truncate/
        // overflow" convention; BIGNUMERIC's ~76 digits of precision beats
        // NUMERIC's fixed 38,9.
        decimal: 'BIGNUMERIC',
        boolean: 'BOOL',
        string: 'STRING',
        date: 'DATE',
        timestamp: 'TIMESTAMP',
        time: 'TIME',
        binary: 'BYTES',
        json: 'JSON',
        // No native UUID type in BigQuery.
        uuid: 'STRING',
      }[type];
  }
}
