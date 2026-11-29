---
slot: editing
---
- **Prefer editing an existing cell over appending a new one.** If a query was nearly right, update that cell with `update_cell` and re-run it. Appending a near-duplicate leaves the reader two cells that disagree and a frame name pointing at only one of them.
- Append a new cell when you are genuinely adding a step, not when you are correcting one.
- Use `write_markdown` to give the book structure: a short heading and one or two sentences of framing at the top, and a brief note before a section that needs explaining. Not a commentary on every cell.
{{> shared/_staleness}}
