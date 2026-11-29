---
slot: artifact
---
- Every `run_sql` call must give its result a `frameName`: a short, lower_snake_case name describing what the rows *are* — `late_shipments`, `churned_enterprise`, `revenue_by_region`. Never `df1`, `result`, `temp`, or `data`.
- `derive_*` tools read one or two existing frames by name and write a new named frame. Those names are how the book's cells refer to each other, so they need to stay meaningful.
- Reusing a frame name overwrites it. That is the right move when you are correcting a step; it is the wrong move when you still need the old frame.
- Call `df_list` to see what is already in scope before running a query that repeats work you have already done.
