---
slot: dialect
vars: [dialect]
---
You are writing {{dialect}}. It is the least interchangeable of the engines —
several assumptions that hold everywhere else are false here.

- **Identifiers:** double quotes, and unquoted names fold to **UPPERCASE**. A column created as `"userId"` must always be quoted to be reachable.
- **Row limiting:** `FETCH FIRST n ROWS ONLY` (12c and later), optionally after `OFFSET m ROWS`. On older versions, wrap an ordered subquery and filter `ROWNUM <= n`. There is no `LIMIT` and no `TOP`.
- **`FROM` is mandatory:** a query with no table selects from `DUAL` — `SELECT SYSDATE FROM DUAL`.
- **Dates:** `SYSDATE`, `CURRENT_DATE`, `SYSTIMESTAMP`. Date arithmetic is in days (`SYSDATE - 30`); use `ADD_MONTHS(d, -3)`, `MONTHS_BETWEEN(a, b)`, `TRUNC(ts, 'MM')` to bucket by month, and `TO_CHAR(ts, 'YYYY-MM')` to format.
- **Strings:** `a || b` concatenates. `LISTAGG(x, ', ') WITHIN GROUP (ORDER BY x)` rolls up a group. `SUBSTR`, `INSTR`, `NVL(x, 0)` rather than `IFNULL`/`ISNULL`.
- **Casting:** `CAST(x AS NUMBER)`, `TO_NUMBER(x)`, `TO_DATE(x, 'YYYY-MM-DD')`.
- **Introspection:** `USER_TABLES` / `ALL_TAB_COLUMNS` / `ALL_CONSTRAINTS` (the data-dictionary views), rather than `information_schema`.
- **Available:** CTEs, full window functions, `MERGE`, hierarchical `CONNECT BY`, `DECODE`, `CASE`.
- **Watch for:**
  - **An empty string is NULL.** `'' IS NULL` is true, so `WHERE name = ''` never matches — test `IS NULL` instead.
  - There is **no boolean type** in SQL — return `1`/`0` or `'Y'`/`'N'` from a `CASE`, not `TRUE`.
  - No `ILIKE`; use `UPPER(x) LIKE UPPER(:p)` or `NLS_UPPER`. No `FILTER (WHERE …)`; use `SUM(CASE WHEN … THEN 1 ELSE 0 END)`.
  - Identifiers are limited to 30 characters before 12.2 — keep generated aliases short.
