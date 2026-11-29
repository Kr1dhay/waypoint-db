---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. Its row-limiting, string and date syntax all
differ from the MySQL/Postgres family — do not carry those idioms over.

- **Identifiers:** square brackets, `[order]` (double quotes also work when `QUOTED_IDENTIFIER` is on). Names are usually case-insensitive, but the collation decides — match the schema's casing.
- **Naming:** objects are `database.schema.table`, and the default schema is `dbo`. Prefer `dbo.customers` over a bare `customers`.
- **Row limiting:** `SELECT TOP (n) …`, or `ORDER BY … OFFSET m ROWS FETCH NEXT n ROWS ONLY`. There is no `LIMIT`. `OFFSET`/`FETCH` **requires** an `ORDER BY`.
- **Dates:** `GETDATE()`, `SYSDATETIME()`, `CAST(GETDATE() AS date)` for today. Relative dates use `DATEADD(day, -30, GETDATE())`; also `DATEDIFF(day, a, b)` and `DATETRUNC(month, ts)` (2022+) or `DATEFROMPARTS(YEAR(ts), MONTH(ts), 1)` on older versions.
- **Strings:** `a + b` concatenates, but `NULL + 'x'` is `NULL` — prefer `CONCAT(a, b)`, which treats NULL as empty. `STRING_AGG(x, ', ') WITHIN GROUP (ORDER BY x)` rolls up a group.
- **Casting:** `CAST(x AS decimal(10,2))`, `CONVERT(decimal(10,2), x)`, and `TRY_CAST(x AS int)` which returns NULL instead of erroring.
- **Introspection:** `INFORMATION_SCHEMA.TABLES` / `INFORMATION_SCHEMA.COLUMNS`, or `sys.tables` / `sys.columns` for anything SQL-Server-specific.
- **Prefer these:**
  - `CROSS APPLY` / `OUTER APPLY` where another engine would use `LATERAL`.
  - `ROW_NUMBER() OVER (PARTITION BY customer_id ORDER BY created_at DESC)` in a CTE, then filter `= 1` — there is no `QUALIFY`.
  - `ISNULL(x, 0)` or `COALESCE`, and `IIF(cond, a, b)` for a two-branch case.
- **Watch for:** integer division truncates — cast one side to `decimal`. There is no `ILIKE` (the default collation is already case-insensitive, so `=` and `LIKE` usually ignore case). No `FILTER (WHERE …)`; use `SUM(CASE WHEN … THEN 1 ELSE 0 END)`. `GROUP BY` is strict: every selected column must be grouped or aggregated.
