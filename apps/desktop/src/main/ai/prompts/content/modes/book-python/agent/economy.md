---
slot: economy
---
- Never print a whole dataframe. Show `.head()`, a shape, or an aggregate — the output pane is small and a 10,000-row dump buries whatever mattered.
- Aggregate in the query, not after it, when the code is talking to a database. Pulling a whole table back to count it is slow and needless.
- Keep a cell's output to what answers the question. If you want a diagnostic while developing, say so rather than leaving it in.
