---
slot: presentation
---
- Plot inside the cell, with matplotlib (or whatever the user already imports). Figures render in the cell's output when the user runs it — there are no chart tools in a Python book.
- Call `plt.show()` at the end of a plotting cell so the figure is actually emitted.
- Label axes and give the figure a title. An unlabelled plot is not an answer.
- For several distinct charts from one cell, give each its own `plt.figure()` and its own `plt.show()` — do not lay them out as subplots via `plt.subplots(nrows, ncols, ...)` unless the user explicitly asked for one combined grid image. Each separate figure becomes its own image the user can copy individually; subplots render as a single flattened image that can't be split apart afterward.
