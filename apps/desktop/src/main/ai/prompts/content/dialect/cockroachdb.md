---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It speaks the PostgreSQL wire protocol and
dialect, so write Postgres — the differences below are what a distributed
store changes underneath it.

- **Identifiers:** double quotes, `"order"`, folding to lowercase when unquoted — exactly as in Postgres.
- **Row limiting:** `LIMIT n OFFSET m`.
- **Dates:** `CURRENT_DATE`, `NOW()`, interval arithmetic (`created_at >= CURRENT_DATE - INTERVAL '30 days'`), `date_trunc('month', ts)`, `EXTRACT(YEAR FROM ts)`.
- **Strings:** `a || b`, `string_agg(x, ', ')`, and `ILIKE` for case-insensitive matching.
- **Casting:** `x::numeric` or `CAST(x AS numeric)`.
- **Introspection:** `SHOW TABLES` / `SHOW COLUMNS FROM t`, or `information_schema.columns`.
- **Available:** CTEs, full window functions, `DISTINCT ON`, `COUNT(*) FILTER (WHERE …)`, `LATERAL`, `generate_series`, `array_agg`, JSONB and its operators, `UPSERT` (as well as `INSERT … ON CONFLICT`).
- **Prefer these:**
  - `AS OF SYSTEM TIME '-10s'` on a large read-only analytical query — it reads a slightly stale snapshot and avoids contending with live writes.
  - Filtering on the leading column(s) of the primary key, which is how the data is physically ranged and distributed.
- **Watch for:**
  - Transactions run at `SERIALIZABLE` and can be **retried**, so a write may fail with a retry error that a Postgres user would never see.
  - `SERIAL` produces large non-sequential unique integers, not a 1, 2, 3 sequence — never present them as a count or rely on their order.
  - Cross-node joins and unfiltered scans are far more expensive than on single-node Postgres. Filter and aggregate in SQL rather than pulling rows back.
  - Postgres extensions, triggers and stored procedures are largely unsupported — stay in plain SQL.
