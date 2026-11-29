---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. Use its own idioms — several of them let you say
in one query what other engines need a subquery for.

- **Identifiers:** double quotes, `"order"`. Unquoted names fold to **lowercase**, so a column created as `"userId"` must always be quoted to be reachable.
- **Row limiting:** `LIMIT n OFFSET m` (or the standard `FETCH FIRST n ROWS ONLY`).
- **Dates:** `CURRENT_DATE`, `NOW()`. Relative dates are plain arithmetic: `WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'`. Use `date_trunc('month', ts)` to bucket, `AGE(a, b)` for an interval, `EXTRACT(YEAR FROM ts)` for a part.
- **Strings:** `a || b` concatenates. `string_agg(x, ', ')` rolls up a group.
- **Casting:** `x::numeric`, `x::date`, or `CAST(x AS numeric)`.
- **Introspection:** `information_schema.tables` / `information_schema.columns`, or `pg_catalog` for anything Postgres-specific.
- **Prefer these** — they are the reason a Postgres query is usually shorter:
  - `ILIKE` for case-insensitive matching (`=` and `LIKE` are case-sensitive here).
  - `DISTINCT ON (customer_id) … ORDER BY customer_id, created_at DESC` for "the latest row per group" — no window function or self-join needed.
  - `COUNT(*) FILTER (WHERE status = 'open')` instead of `SUM(CASE WHEN …)`.
  - `LATERAL` joins, `generate_series` for gap-free date axes, `array_agg`, and full window-function support.
- **Watch for:** integer division truncates (`SUM(a) / COUNT(*)` on integers gives an integer — cast one side to `numeric`). `GROUP BY` is strict: every selected column must be grouped or aggregated.
