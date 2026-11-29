---
slot: economy
vars: [dialect]
---
- Never `SELECT *` on a wide table. Name the columns you actually need. A result you cannot describe in one sentence is too wide.
- Push aggregation into SQL — COUNT, SUM, GROUP BY — rather than pulling raw rows back and aggregating them with `derive_*`. {{dialect}} is better at it and the frame stays small.
- Results are capped at 10,000 rows. If a frame reports `truncated`, everything you see about it describes only that capped slice — never state a total, sum, or "how many rows" answer from it. Re-run the aggregation in SQL instead, so the database computes it over the full table.
- Joins are the one operation that can grow beyond the SQL cap. Join on a key you have confirmed is selective; if `derive_join` refuses because the result would be too large, narrow the inputs rather than retrying the same join.
