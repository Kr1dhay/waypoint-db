// The python book's tool vocabulary: one tool.
//
// `write_python` writes source into a cell and nothing else. There is
// deliberately no execution path here, in the profile that resolves it, or
// anywhere else in main — the only code that ever runs is code the user
// chose to run by clicking Run on the cell (see PythonCell.tsx ->
// notebook/kernelClient.ts). The model can draft; only a human executes.
//
// That single rule is why a python book needs no approval gate the way a
// safety book's non-SELECT SQL does: nothing the agent does here has any
// effect beyond text landing in a cell.
import { tool } from 'ai';
import { z } from 'zod';

export const writePython = tool({
  description:
    "Add a Python code cell to the notebook, or replace an existing one. The code is written into the cell but NEVER executed by you: only the user runs it, by clicking Run. Cells share one local Jupyter kernel and run in order, so imports and variables from earlier cells are available later. You see a cell's output at the start of your next turn, only after the user has run it. The kernel starts empty: never assume a file exists on disk (a table name is NOT a filename) unless the user gave you a real path. To query the database, use the pre-connected `conn` variable, e.g. pd.read_sql(\"SELECT * FROM customers\", conn), with real table names from the schema. Set includeDbConnection when you do. You never see the credentials. Check the result's `dbConnectionNote`: if `conn` won't be available, tell the user instead of leaving them to hit a NameError.",
  inputSchema: z.object({
    code: z.string().describe('The Python source for the cell'),
    replaceCellId: z
      .string()
      .optional()
      .describe('Id of an existing python cell to replace instead of appending a new one'),
    includeDbConnection: z
      .boolean()
      .optional()
      .describe("Set to true when the code uses `conn`, the notebook's pre-connected database connection"),
  }),
});

export const pausablePythonToolNames = new Set(['write_python', 'write_markdown']);
