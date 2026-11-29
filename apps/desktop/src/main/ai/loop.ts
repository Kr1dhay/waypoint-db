// The shared agent-loop kernel, lifted out of agent.ts so two modes with
// genuinely different rules can run on one implementation.
//
// What both modes need identically: resolve a provider/model, stream a
// multi-step streamText call, re-emit its chunks, notice when the model
// stopped on a tool it can't auto-resolve, let the caller resolve that tool
// by hand, and loop. What they disagree on is *policy* — which tools exist,
// which of them pause, whether a pause needs a human, and which chunks the
// user is allowed to see. Those four are the hooks below.
//
// The alternative was six booleans on runAgentLoop. This keeps the invariant
// that actually matters — every tool_use gets a matching tool_result, or the
// Anthropic API hard-rejects the next request — in exactly one place, while
// letting src/main/ai/agent.ts (normal chat) and
// src/main/ai/book/bookAgent.ts (safety books) answer the policy questions
// differently.
import {
  stepCountIs,
  streamText,
  type JSONValue,
  type ModelMessage,
  type TextStreamPart,
  type ToolSet,
  type TypedToolCall,
} from 'ai';
import { friendlyAiError } from './providers/errors';
import { resolveActiveModel } from './providers/registry';

export const DEFAULT_MAX_STEPS_PER_CALL = 8;

// Hard cap on model steps across the WHOLE turn. stopWhen only bounds a single
// streamText call, and almost every book tool pauses (ending that call), so
// without this a turn could run indefinitely.
export const MAX_STEPS_PER_TURN = 40;
// The tool-result output shapes these loops ever produce. 'content' is what
// lets a notebook run's images reach the model as real image content (Claude
// is multimodal) instead of being described in words — see
// LanguageModelV2ToolResultOutput's 'content'/'media' variant in
// @ai-sdk/provider; not imported by name since 'ai' doesn't re-export it,
// but structurally identical, which is all TypeScript needs here.
export type ToolOutput =
  | { type: 'error-text'; value: string }
  | { type: 'json'; value: JSONValue }
  | {
      type: 'content';
      value: Array<{ type: 'text'; text: string } | { type: 'media'; data: string; mediaType: string }>;
    };

// Handed to onPausableCall so a caller can satisfy a paused tool without
// needing to know the message-array plumbing. Every tool_use MUST get a
// matching tool_result before the next API call — this is the only way to
// provide one, which is what makes forgetting hard.
export type PushToolResult = (toolCallId: string, toolName: string, output: ToolOutput) => void;

// What a caller says after resolving a paused tool call. 'end-turn' abandons
// the whole turn, which is the correct response to a rejection: any *other*
// pending call in the same step already has a tool_use block in `messages`
// with no tool_result, and a follow-up request carrying that is an
// unrecoverable Anthropic API error. Ending the turn is what makes those
// missing tool_results moot — no further request ever goes out.
export type PausableOutcome = 'continue' | 'end-turn';

export interface ModelLoopResult {
  // Summed across every streamText call in the turn: what the turn cost.
  totalTokens: number;
  outputTokens: number;
  // The input size of the LAST model call only. Every call re-sends the whole
  // conversation, so summing these would count the same history several
  // times. The last call's input is what the model actually had to read, which
  // is the number the context meter is about.
  inputTokens: number;
}

export interface ModelLoopConfig<TTools extends ToolSet> {
  systemPrompt: string;
  tools: TTools;
  // Seeded by the caller and mutated in place across the whole turn, so a
  // caller that keeps conversation history across turns (see
  // src/main/ai/book/session.ts) can hand in its own array and keep the real
  // ModelMessage history rather than a lossy prose summary of it.
  messages: ModelMessage[];
  maxSteps?: number;
  // Aborts the turn (the chat's Stop button). The caller also has to unblock
  // anything onPausableCall is awaiting, such as a pending approval.
  abortSignal?: AbortSignal;

  // --- policy hooks ---

  // Called for every chunk of the stream except 'error', which routes to
  // onError instead. This is the emission policy: normal chat forwards tool
  // calls and results to the transcript, while book mode drops them there
  // and turns them into cells instead.
  onChunk(chunk: TextStreamPart<TTools>): void;
  // Reports a failure that should reach the user. Separate from onChunk so
  // callers don't have to special-case the 'error' chunk type alongside
  // thrown exceptions.
  onError(message: string): void;
  // Which tools pause the loop. These are the tools declared without an
  // `execute` — streamText stops rather than auto-running them.
  isPausable(call: TypedToolCall<TTools>): boolean;
  // Resolve one paused call. Must call `push` exactly once (the kernel
  // enforces this — see the guard after the await).
  onPausableCall(call: TypedToolCall<TTools>, push: PushToolResult): Promise<PausableOutcome>;
}

export interface ModelLoopUnconfigured {
  ok: false;
  message: string;
}

export interface ModelLoopOk extends ModelLoopResult {
  ok: true;
}

/**
 * Runs the propose -> pause -> resolve -> continue loop to completion.
 *
 * Never rejects: every failure path reports through `onError` and returns
 * normally, so callers can treat "the turn is over" as a single code path
 * and always emit their own `done` event in a finally block.
 */
export async function runModelLoop<TTools extends ToolSet>(
  config: ModelLoopConfig<TTools>,
): Promise<ModelLoopOk | ModelLoopUnconfigured> {
  const { messages, tools, systemPrompt, onChunk, onError, isPausable, onPausableCall, abortSignal } = config;

  // Read fresh on every turn, so a provider/key/model change in Settings
  // applies to the very next question with no restart.
  const resolved = resolveActiveModel();
  if (!resolved.ok) return { ok: false, message: resolved.message };
  const { model, providerId, modelId } = resolved;

  const usage: ModelLoopResult = { totalTokens: 0, inputTokens: 0, outputTokens: 0 };
  let stepsUsed = 0;

  // One error bubble per turn. A failed stream (bad key, 429, ...) reports a
  // friendly message from its `error` chunk; awaiting the result afterwards
  // then throws the SDK's NoOutputGeneratedError, which would otherwise land
  // in the catch below as a second, less useful message.
  let errorReported = false;
  const reportError = (e: unknown): void => {
    if (errorReported || abortSignal?.aborted) return;
    errorReported = true;
    onError(typeof e === 'string' ? e : friendlyAiError(e, providerId, modelId));
  };

  const pushToolResult: PushToolResult = (toolCallId, toolName, output) => {
    messages.push({ role: 'tool', content: [{ type: 'tool-result', toolCallId, toolName, output }] });
  };

  try {
    for (;;) {
      if (abortSignal?.aborted) break;
      const remaining = MAX_STEPS_PER_TURN - stepsUsed;
      if (remaining <= 0) {
        reportError(`Stopped after ${MAX_STEPS_PER_TURN} steps. Ask a follow-up to continue.`);
        break;
      }

      const result = streamText({
        model,
        system: systemPrompt,
        messages,
        tools,
        abortSignal,
        stopWhen: stepCountIs(Math.min(config.maxSteps ?? DEFAULT_MAX_STEPS_PER_CALL, remaining)),
      });

      let streamFailed = false;
      for await (const chunk of result.fullStream) {
        if (chunk.type === 'error') {
          streamFailed = true;
          reportError(chunk.error);
          continue;
        }
        onChunk(chunk);
      }
      // A failed stream has no usable response to await, so the turn ends
      // here (its dangling tool calls are closed out in `finally`).
      if (abortSignal?.aborted || streamFailed) break;

      // `response.messages` holds the assistant turn plus any auto-executed
      // tool results for the step. A pausable tool's own result (it has no
      // `execute`) is never in there, so the caller pushes it below.
      const { messages: stepMessages } = await result.response;
      messages.push(...stepMessages);
      stepsUsed += (await result.steps).length;

      const callUsage = await result.totalUsage;
      const lastStepUsage = await result.usage;
      usage.outputTokens += callUsage.outputTokens ?? 0;
      usage.totalTokens += callUsage.totalTokens ?? 0;
      usage.inputTokens = lastStepUsage.inputTokens ?? usage.inputTokens;

      const finishReason = await result.finishReason;
      if (finishReason !== 'tool-calls') {
        break; // Final answer with no pending tool call.
      }

      // ALL pausable calls in this step need handling, not just the first:
      // each already has a tool_use block in `messages`, and providers
      // hard-reject the next request if any tool_use lacks a tool_result.
      const pending = (await result.toolCalls).filter(isPausable);

      if (pending.length === 0) {
        // Every call in the final step auto-ran; we just hit the step cap.
        break;
      }

      let turnEnded = false;

      for (const call of pending) {
        let pushed = false;
        const pushOnce: PushToolResult = (toolCallId, toolName, output) => {
          pushed = true;
          pushToolResult(toolCallId, toolName, output);
        };

        let outcome: PausableOutcome;
        try {
          outcome = await onPausableCall(call, pushOnce);
        } catch (e) {
          // A throwing handler must not leave a tool_use without a result.
          // That would poison every later turn in a persisted session.
          if (!pushed) {
            pushToolResult(call.toolCallId, call.toolName, {
              type: 'error-text',
              value: `This tool failed: ${e instanceof Error ? e.message : String(e)}`,
            });
            pushed = true;
          }
          outcome = 'continue';
        }

        if (outcome === 'end-turn' || abortSignal?.aborted) {
          turnEnded = true;
          break;
        }

        // A caller that returns 'continue' without pushing would leave a
        // tool_use with no tool_result. Guard the invariant here.
        if (!pushed) {
          pushToolResult(call.toolCallId, call.toolName, {
            type: 'error-text',
            value: 'No result was reported for this tool call.',
          });
        }
      }

      if (turnEnded) break;
    }
  } catch (e) {
    reportError(e);
  } finally {
    // An ended, aborted or failed turn can leave tool_use blocks with no
    // result (e.g. a second pending call after a rejection). Close them out
    // now so a session that keeps its history stays valid for the next turn.
    repairDanglingToolCalls(messages, abortSignal?.aborted ? 'Cancelled by the user.' : 'Not run: the turn ended first.');
  }

  return { ok: true, ...usage };
}

/**
 * Appends an error tool_result for every tool call in `messages` that has no
 * matching result. Mutates in place. Safe to call on an already-valid history.
 */
export function repairDanglingToolCalls(messages: ModelMessage[], reason: string): void {
  const resolved = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (part.type === 'tool-result') resolved.add(part.toolCallId);
    }
  }
  const dangling: Array<{ toolCallId: string; toolName: string }> = [];
  for (const message of messages) {
    if (message.role !== 'assistant' || typeof message.content === 'string') continue;
    for (const part of message.content) {
      if (part.type === 'tool-call' && !resolved.has(part.toolCallId)) {
        dangling.push({ toolCallId: part.toolCallId, toolName: part.toolName });
      }
    }
  }
  if (dangling.length === 0) return;
  messages.push({
    role: 'tool',
    content: dangling.map(({ toolCallId, toolName }) => ({
      type: 'tool-result' as const,
      toolCallId,
      toolName,
      output: { type: 'error-text' as const, value: reason },
    })),
  });
}
