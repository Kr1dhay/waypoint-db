// The shared interface between book kinds.
//
// runBookAgent used to answer four policy questions inline with a `mode ===
// 'ask'` ternary and a 200-line switch. With two kinds of book those four
// questions became eight, and the file that asked them was already 615
// lines. They live here instead, as the abstract surface every kind must
// implement:
//
//   1. Which tools exist         -> buildTools
//   2. Which of them pause       -> pausableToolNames
//   3. How a paused call resolves-> resolvePausableCall
//   4. What a finished call
//      becomes in the book       -> onToolResult
//
// Those are deliberately the same four questions ../../loop.ts's
// runModelLoop already asks its callers — this class does not introduce a
// second abstraction, it gives the existing one a per-kind implementation.
//
// The system prompt is not delegated at all any more. buildSystemPrompt is
// concrete and does nothing but name this kind's variant to the shared
// pipeline in ../../prompts/, whose content lives in .md files. A subclass
// cannot reorder sections, skip one, invent a heading scheme, or miss the
// base layer — it has no way to influence the prompt from here at all.
import type { TextStreamPart, ToolSet, TypedToolCall } from 'ai';
import type { BookCell, BookComposerMode, BookKind } from '../../../../shared/book-types';
import type { DriverId } from '../../../../shared/driver';
import type { PausableOutcome, PushToolResult } from '../../loop';
import type { BookWriter, EmitBookEvent } from '../bookWriter';
import type { WaitForBookApprovalFn } from '../bookAgent';
import { composePrompt, renderPrompt, type PromptMode } from '../../prompts';

// Everything a resolver needs that isn't on the call itself. Bundled rather
// than passed as six parameters because the resolvers used to be closures
// over exactly these — this is that closure, made explicit so the logic can
// leave bookAgent.ts without changing.
export interface BookTurnContext {
  sessionId: string;
  requestId: string;
  connectionId: string;
  // Display label for SQL cells, e.g. "postgres · prod".
  sourceLabel: string;
  driver: DriverId;
  writer: BookWriter;
  emit: EmitBookEvent;
  waitForApproval: WaitForBookApprovalFn;
}

// A tool call the model has started but whose result hasn't arrived. The
// agent tracks these by toolCallId so a 'tool-result' chunk can find the
// cell its 'tool-call' chunk created.
export interface OpenCall {
  toolName: string;
  input: Record<string, unknown>;
  cell?: BookCell;
}

export abstract class BookProfile {
  abstract readonly kind: BookKind;

  // --- tools ---

  /** The tool set for this kind, for this composer mode. */
  abstract buildTools(ctx: BookTurnContext, mode: BookComposerMode): ToolSet;

  /**
   * Which tools pause the loop instead of executing inline — the ones
   * declared without an `execute`. Giving the model a smaller tool set is
   * what actually enforces a restriction; the prompt only explains it.
   */
  abstract readonly pausableToolNames: ReadonlySet<string>;

  /** Resolve one paused call. Must call `push` exactly once. */
  abstract resolvePausableCall(
    call: TypedToolCall<ToolSet>,
    push: PushToolResult,
    ctx: BookTurnContext,
  ): Promise<PausableOutcome>;

  /**
   * Fold a finished tool call into the book — as a cell, a chat trace row,
   * or both. This is the "tool calls shown on the frontend, but not in the
   * chat" policy, and it differs by kind: a safety book turns derive and
   * chart calls into cells, while a python book has no auto-executing tools
   * at all and so nothing to fold.
   */
  abstract onToolResult(
    chunk: Extract<TextStreamPart<ToolSet>, { type: 'tool-result' }>,
    open: OpenCall | undefined,
    ctx: BookTurnContext,
  ): void;

  /**
   * Whether a tool call should get its own cell the moment it starts. Called
   * on the 'tool-call' chunk, before any result exists.
   */
  abstract cellForToolCall(toolName: string, input: Record<string, unknown>): BookCell | null;

  // --- book state ---

  /** One line describing a cell, for the book-state note sent each turn. */
  abstract describeCell(cell: BookCell): string;

  // --- prompt ---

  /**
   * This kind's mode in the shared prompt pipeline. The only prompt-related
   * thing a subclass declares: which of ../../prompts/manifest.ts's variants
   * it is. Everything else — slot order, headings, the base layer, the
   * dialect doc — is decided there, for every surface at once.
   */
  abstract readonly promptMode: PromptMode;

  /** Memoised; this is what ../bookAgent.ts calls each turn. */
  buildSystemPrompt(driver: DriverId, mode: BookComposerMode): string {
    return composePrompt({ mode: this.promptMode, composer: mode, driver });
  }

  /**
   * The same prompt without the memo — for the prompt-composition eval suite,
   * which builds every variant x driver combination in one process and would
   * otherwise be measuring the cache.
   */
  renderPrompt(driver: DriverId, mode: BookComposerMode): string {
    return renderPrompt({ mode: this.promptMode, composer: mode, driver });
  }
}
