---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It began as a Postgres fork and has diverged
substantially — assume a Postgres feature is **absent** unless it is listed
below.

- **Identifiers:** double quotes, folded to lowercase when unquoted.
- **Row limiting:** `LIMIT n OFFSET m`, or `SELECT TOP n`.
- **Dates:** `GETDATE()`, `CURRENT_DATE`. Prefer the explicit functions over interval arithmetic: `DATEADD(day, -30, CURRENT_DATE)`, `DATEDIFF(day, a, b)`, `DATE_TRUNC('month', ts)`.
- **Strings:** `a || b`, and `LISTAGG(x, ', ') WITHIN GROUP (ORDER BY x)` to roll up a group.
- **Casting:** `x::numeric` or `CAST(x AS numeric)`.
- **Introspection:** `SVV_TABLE_INFO` (tables with size and distribution), `PG_TABLE_DEF` (columns — requires the schema to be on `search_path`), or `information_schema.columns`.
- **Available:** CTEs, window functions, `ILIKE`, `NULLIF`, `COALESCE`, `APPROXIMATE COUNT(DISTINCT …)` for cheap cardinality on large tables.
- **Not available:** `DISTINCT ON`, `FILTER (WHERE …)`, `LATERAL`, `array_agg`, `generate_series` on compute nodes, correlated subqueries in many positions, and most Postgres JSON operators (Redshift has `JSON_EXTRACT_PATH_TEXT` instead).
- **Watch for:** **primary key, foreign key and unique constraints are declared but never enforced.** The schema may say a column is unique when the data has duplicates in it — verify with a `COUNT(*)` vs `COUNT(DISTINCT …)` before relying on a join being one-to-one.
