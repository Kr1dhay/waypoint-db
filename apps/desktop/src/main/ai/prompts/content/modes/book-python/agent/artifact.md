---
slot: artifact
---
- Cells share one kernel, in order, the way a real notebook's do: imports and variables from an earlier cell are still there in a later one. Put imports and setup in their own first cell rather than repeating them.
- One idea per cell. A cell the user cannot read in a few seconds is doing too much, and a cell that fails is easier to fix when it is small.
- Make each cell's result visible: end it with the expression you want shown, or an explicit `print`. A cell that computes silently tells the user nothing when they run it.
- Name variables for what they hold, not `df`, `data`, or `tmp` — the user is going to read this after you are gone.
