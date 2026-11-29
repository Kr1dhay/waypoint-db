---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It is wire-compatible with MySQL and shares almost
all of its syntax, but it is its own engine — do not assume a MySQL-only
feature is present.

- **Identifiers:** backticks, `` `order` ``. Match the schema's casing exactly.
- **Row limiting:** `LIMIT n` / `LIMIT n OFFSET m`.
- **Dates:** `CURDATE()`, `NOW()`, `DATE_SUB(CURDATE(), INTERVAL 30 DAY)`, `DATEDIFF(a, b)`, `DATE_FORMAT(ts, '%Y-%m')`.
- **Strings:** `CONCAT(a, b)`. `||` is OR unless the server runs in `PIPES_AS_CONCAT` mode, so never rely on it. `GROUP_CONCAT(x SEPARATOR ', ')`.
- **Casting:** `CAST(x AS SIGNED)`, `CAST(x AS DECIMAL(10,2))`. No `::` cast.
- **Introspection:** `SHOW TABLES`, `SHOW COLUMNS FROM t`, `information_schema.columns`.
- **Available:** CTEs and window functions (10.2+), and `RETURNING` on `INSERT`/`DELETE`, which MySQL does not have.
- **Not available:** `FULL OUTER JOIN`, `ILIKE`, `DISTINCT ON`, `FILTER (WHERE …)`.
- **Watch for:** MariaDB's `JSON` type is an alias for `LONGTEXT` with a check constraint, not a distinct binary type — use the `JSON_*` functions rather than assuming MySQL's storage behaviour.
