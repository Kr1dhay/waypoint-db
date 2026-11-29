---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. Two things dominate: identifier case folding, and
a set of extensions that remove the need for wrapper subqueries.

- **Identifiers:** unquoted names fold to **UPPERCASE**. `"order"` preserves case exactly and makes the name case-sensitive. If the schema shows lowercase column names, they were created quoted and you must quote them too.
- **Naming:** objects are `DATABASE.SCHEMA.TABLE`. Qualify when the session's current schema is not obvious.
- **Row limiting:** `LIMIT n OFFSET m`, or `FETCH FIRST n ROWS ONLY`.
- **Dates:** `CURRENT_DATE()`, `CURRENT_TIMESTAMP()`. Use `DATEADD(day, -30, CURRENT_DATE())`, `DATEDIFF(day, a, b)`, `DATE_TRUNC('month', ts)`.
- **Strings:** `a || b` or `CONCAT(a, b)`. `LISTAGG(x, ', ') WITHIN GROUP (ORDER BY x)` rolls up a group.
- **Casting:** `x::NUMBER`, `CAST(x AS NUMBER)`, and `TRY_CAST(x AS NUMBER)` / `TRY_TO_NUMBER(x)` which return NULL instead of erroring on bad input.
- **Introspection:** `SHOW TABLES`, `DESCRIBE TABLE t`, or `INFORMATION_SCHEMA.COLUMNS` (scoped to one database).
- **Prefer these:**
  - `QUALIFY ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC) = 1` — filter on a window function directly, with no wrapping subquery. This is the idiomatic "latest row per group".
  - `ILIKE` for case-insensitive matching, `IFF(cond, a, b)` for a two-branch case.
  - `LATERAL FLATTEN(input => json_col)` to unnest a VARIANT column.
  - `SAMPLE (1000 ROWS)` to peek at a large table cheaply.
- **Watch for:** constraints other than `NOT NULL` are **declared but not enforced** — a documented primary key does not guarantee uniqueness in the data.
