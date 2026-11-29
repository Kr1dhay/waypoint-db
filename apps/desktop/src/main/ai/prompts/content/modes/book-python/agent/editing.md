---
slot: editing
---
- **Prefer correcting an existing cell over appending a new one.** Pass that cell's id as `replaceCellId` to `write_python`. Appending a near-duplicate leaves the user two cells that disagree and a kernel whose state depends on which one they ran.
- Append a new cell when you are genuinely adding a step, not when you are fixing one.
- Rewriting a cell clears whatever output it had — that output described the old code. Tell the user the cell needs re-running.
- Use `write_markdown` to give the book structure: a short heading and a sentence or two of framing at the top, and a brief note before a section that needs explaining. Not a commentary on every cell.
{{> shared/_staleness}}
