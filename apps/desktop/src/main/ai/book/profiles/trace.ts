// Chat trace rows, shared by every book profile.
//
// A trace row is the *slim* view of a tool call: the tool's name, a one-line
// human summary, and the cell to jump to. Never the arguments in full and
// never the output — those belong to the cell, which is where the user goes
// to see them. That split is the "tool calls shown on the frontend, but not
// in the chat" rule, and it is identical for every kind of book, so it lives
// here rather than in each profile.
import type { TraceCall } from '../../../../shared/book-types';
import type { BookWriter } from '../bookWriter';

export function traceCall(
  writer: BookWriter,
  toolName: string,
  summary: string,
  cellId: string,
  ok: boolean,
): void {
  const call: TraceCall = { toolName, summary, cellId, ok };
  writer.thread({ type: 'calls', calls: [call] });
}

/** First non-blank line, stripped of markdown heading markers, for a label. */
export function firstLine(text: string): string {
  const line = text.split('\n').find((l) => l.trim().length > 0) ?? '';
  return line.replace(/^#+\s*/, '').slice(0, 80);
}
