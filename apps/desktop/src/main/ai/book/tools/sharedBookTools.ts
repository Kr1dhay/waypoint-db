// Tools every kind of book has.
//
// There is exactly one so far, and that is the point: `write_markdown` means
// the same thing in a safety book and a python book — a heading and a
// sentence of framing — so it is defined once and both profiles hand the
// same object to the model. When its description changes, it changes for
// both kinds in the same commit, which is the same guarantee the prompt
// pipeline gives the system prompt.
//
// No `execute`: writing a cell is an effect on the book rather than on a
// dataframe, so it pauses the loop and the profile resolves it. See
// runModelLoop's onPausableCall in ../../loop.ts.
import { tool } from 'ai';
import { z } from 'zod';

export const writeMarkdown = tool({
  description:
    'Add a markdown cell to the book, or replace an existing one. Use it for a short heading and framing at the top of the book, and brief notes before sections that need explaining — not a commentary on every cell.',
  inputSchema: z.object({
    source: z.string().describe('Markdown text. Keep it to a heading and a sentence or two.'),
    replaceCellId: z
      .string()
      .optional()
      .describe('Id of an existing markdown cell to replace instead of appending a new one'),
  }),
});
