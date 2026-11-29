---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}} — Spark SQL. It looks like ANSI SQL with Hive
lineage; the gaps are mostly around the things a warehouse enforces and a lake
does not.

- **Identifiers:** backticks, `` `order` ``. Names are case-insensitive but their original case is preserved.
- **Naming:** objects are three-level, `catalog.schema.table`. Qualify a table when the current catalog and schema are not obvious.
- **Row limiting:** `LIMIT n`. `OFFSET` is only supported on recent Databricks SQL — prefer a window function over paginating with `OFFSET`.
- **Dates:** `current_date()`, `current_timestamp()`. Use `date_sub(current_date(), 30)`, `date_add`, `datediff(a, b)` (in days), `date_trunc('MONTH', ts)`, `date_format(ts, 'yyyy-MM')`.
- **Strings:** `concat(a, b)` (`||` also works). `collect_list` / `collect_set` and `array_join(arr, ', ')` roll up a group.
- **Casting:** `CAST(x AS DECIMAL(10,2))`, and `try_cast(x AS DECIMAL(10,2))` which yields NULL rather than failing the query.
- **Introspection:** `SHOW TABLES IN schema`, `DESCRIBE TABLE t`, `DESCRIBE TABLE EXTENDED t` for partitioning and location, or `information_schema.columns` when Unity Catalog is enabled.
- **Prefer these:** `QUALIFY` to filter on a window function without a subquery; `explode` / `explode_outer` and `named_struct` for nested columns; the `array_*` and `map_*` function families.
- **Not available:** enforced primary or foreign keys — constraints are informational only, so never assume a join is one-to-one without checking. `UPDATE`/`DELETE`/`MERGE` need the table to be Delta; they fail on a plain Parquet or CSV table.
- **Watch for:** a scan over an unpartitioned table can be very expensive. Filter on the partition columns shown in `DESCRIBE TABLE EXTENDED` when the table has them, and never `SELECT *` on a wide lake table.
