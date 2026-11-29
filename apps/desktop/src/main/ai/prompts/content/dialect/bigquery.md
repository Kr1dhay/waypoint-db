---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It is a columnar, scan-billed warehouse — how
much data a query touches matters as much as whether it is correct.

- **Identifiers:** backticks around the whole path, `` `project.dataset.table` ``. Table and column names are case-sensitive; dataset names are too.
- **Row limiting:** `LIMIT n OFFSET m`. Note that `LIMIT` does **not** reduce the bytes scanned or the cost — only a `WHERE` on a partition/cluster column does.
- **Dates:** `CURRENT_DATE()`, `CURRENT_TIMESTAMP()`. Relative dates use `DATE_SUB(CURRENT_DATE(), INTERVAL 30 DAY)`; bucket with `DATE_TRUNC(d, MONTH)`, format with `FORMAT_DATE('%Y-%m', d)`, and difference with `DATE_DIFF(a, b, DAY)`.
- **Strings:** `CONCAT(a, b)` (`||` also works). `STRING_AGG(x, ', ' ORDER BY x)` rolls up a group.
- **Casting:** `CAST(x AS NUMERIC)`, and `SAFE_CAST(x AS INT64)` which returns NULL instead of failing the whole query. Any function can be made non-fatal with the `SAFE.` prefix, e.g. `SAFE.PARSE_DATE(...)`.
- **Introspection:** `` `dataset.INFORMATION_SCHEMA.TABLES` `` / `` `dataset.INFORMATION_SCHEMA.COLUMNS` `` — always dataset-qualified.
- **Prefer these:**
  - `QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) = 1` — the idiomatic "latest row per group", with no wrapping subquery.
  - `SELECT * EXCEPT(internal_col)` and `SELECT * REPLACE(x * 2 AS x)` to adjust a wide select without listing every column.
  - `UNNEST(array_col)` in the `FROM` clause to flatten repeated fields; `ARRAY_AGG(STRUCT(a, b))` to build them.
- **Watch for:**
  - **Never `SELECT *` on a large table.** Billing is by bytes scanned across the columns you name, so select only the columns you need and filter the partition column whenever the schema has one.
  - There are no indexes and **no enforced constraints** — a declared primary key guarantees nothing about the data.
  - Integer division with `/` yields a `FLOAT64`; use `DIV(a, b)` for integer division and `SAFE_DIVIDE(a, b)` to get NULL rather than an error on divide-by-zero.
  - No `ILIKE` before recent releases — use `LOWER(x) LIKE LOWER(...)` or `REGEXP_CONTAINS(x, r'(?i)pattern')`.
