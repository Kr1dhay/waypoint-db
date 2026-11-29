---
slot: pythonRuntime
vars: [pythonVersion, pythonPath]
---
Code you write with `proposeNotebook` runs on the user's own machine, on Python
{{pythonVersion}} at `{{pythonPath}}`. Write cells that are valid for that
specific version: avoid syntax or standard-library features introduced in a
later one, and prefer whatever is idiomatic for it.
