---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. Match its syntax exactly — do not reach for
constructs from another engine.

- **Identifiers:** backticks, `` `order` ``. Quote anything that is a reserved word. Table-name case sensitivity depends on the server's filesystem, so match the schema's casing exactly rather than relying on a fold.
- **Row limiting:** `LIMIT n` / `LIMIT n OFFSET m`. There is no `TOP` and no `FETCH FIRST`.
- **Dates:** `CURDATE()`, `NOW()`. Relative dates use `INTERVAL`: `WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)`. Also `DATEDIFF(a, b)` (in days), `DATE_FORMAT(ts, '%Y-%m')` to bucket by month.
- **Strings:** `CONCAT(a, b)` — `||` is the OR operator here, not concatenation. `GROUP_CONCAT(x SEPARATOR ', ')` to roll up a group.
- **Casting:** `CAST(x AS SIGNED)`, `CAST(x AS DECIMAL(10,2))`, `CAST(x AS CHAR)`. There is no `::` cast.
- **Introspection**, when you have not been shown the schema: `SHOW TABLES`, `SHOW COLUMNS FROM t`, or `information_schema.columns`.
- **Available:** CTEs and window functions (8.0+), `ROW_NUMBER`/`RANK`/`LAG`, `JSON_EXTRACT`, `ON DUPLICATE KEY UPDATE`.
- **Not available:** `FULL OUTER JOIN` (union two `LEFT JOIN`s), `ILIKE` (the default collation already makes `=` and `LIKE` case-insensitive), `DISTINCT ON`, `FILTER (WHERE …)` (use `SUM(CASE WHEN … THEN 1 ELSE 0 END)`).
- **Watch for:** `ONLY_FULL_GROUP_BY` may or may not be enabled, so select only grouped or aggregated columns either way. `LIMIT` is not allowed inside an `IN (…)` subquery on older versions — join to a derived table instead.
