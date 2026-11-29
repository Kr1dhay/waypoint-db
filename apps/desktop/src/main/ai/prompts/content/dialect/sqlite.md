---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It is a small engine with a permissive type system
— most of what can go wrong here is about types, not syntax.

- **Identifiers:** double quotes, `"order"`. Everything is case-insensitive for identifiers.
- **Row limiting:** `LIMIT n OFFSET m`.
- **Dates:** there is **no native date or timestamp type** — dates are stored as TEXT (`'2024-01-31'`), INTEGER (unix epoch), or REAL (Julian day). Use the date functions and say which storage you are assuming: `date('now')`, `datetime('now')`, `WHERE created_at >= date('now', '-30 days')`, `strftime('%Y-%m', created_at)` to bucket by month.
- **Strings:** `a || b`. There is no `GROUP_CONCAT` separator keyword — it is `group_concat(x, ', ')`.
- **Casting:** `CAST(x AS INTEGER)`, `CAST(x AS REAL)`, `CAST(x AS TEXT)`.
- **Introspection:** `SELECT name FROM sqlite_master WHERE type = 'table'`, then `PRAGMA table_info(t)` for columns and `PRAGMA foreign_key_list(t)` for relationships.
- **Available:** CTEs (3.8.3+), window functions (3.25+), `UPSERT` via `ON CONFLICT DO UPDATE`.
- **Not available:** `ILIKE` (`LIKE` is already case-insensitive, but only for ASCII), `FULL OUTER JOIN` and `RIGHT JOIN` before 3.39 (union two `LEFT JOIN`s to be safe), `FILTER` before 3.30, stored procedures, and regular expressions unless an extension is loaded.
- **Watch for:** **dynamic typing.** A column declared `INTEGER` can and does hold text — a comparison like `age > 30` silently fails on the rows where `age` is a string. If a numeric column might be dirty, cast it or check `typeof(col)`. There is no native boolean: use `0` and `1`.
