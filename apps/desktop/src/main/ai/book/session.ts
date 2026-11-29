// Per-book conversation state, held in main for the app's lifetime.
//
// This is a real improvement over normal chat mode, where cross-turn context
// is rebuilt renderer-side as prose (buildChatHistory in App.tsx, capped at
// 5 turns, and only turns whose SQL actually executed). Here the genuine
// ModelMessage array — tool calls, tool results and all — survives between
// turns, which is what makes multi-step book building coherent and makes
// "compact" mean something concrete rather than multiplying a number by 0.35.
//
// Not persisted, deliberately. books.json keeps the cells and the visible
// thread; this is model context, and reloading a book with a stale
// conversation that references frames no longer in scope would be worse than
// starting fresh. See src/main/db/books.ts's header.
import { generateText, type ModelMessage } from 'ai';
import type { BookContextUsage } from '../../../shared/book-types';
import { getActiveModel } from '../aiSettings';
import { resolveActiveModel } from '../providers/registry';

interface BookConversation {
  messages: ModelMessage[];
  // Last reported total from runModelLoop. Not a running sum: each turn
  // re-sends the whole conversation, so the newest turn's input token count
  // already describes the accumulated context. Summing would double-count
  // every earlier turn.
  contextTokens: number;
}

const conversations = new Map<string, BookConversation>();

function conversationFor(sessionId: string): BookConversation {
  let conversation = conversations.get(sessionId);
  if (!conversation) {
    conversation = { messages: [], contextTokens: 0 };
    conversations.set(sessionId, conversation);
  }
  return conversation;
}

export function getMessages(sessionId: string): ModelMessage[] {
  return conversationFor(sessionId).messages;
}

export function appendUserMessage(sessionId: string, content: string): void {
  conversationFor(sessionId).messages.push({ role: 'user', content });
}

// Called after a turn finishes. `inputTokens` is what the model actually had
// to read, which is the number the context meter is about.
export function recordUsage(sessionId: string, inputTokens: number): void {
  conversationFor(sessionId).contextTokens = inputTokens;
}

export function currentUsage(sessionId: string): BookContextUsage {
  return {
    used: conversationFor(sessionId).contextTokens,
    limit: getActiveModel().contextWindow,
  };
}

// Clear drops the conversation and nothing else. The book's cells and the
// frames they produced are untouched — that separation is the whole reason
// the two panes exist side by side.
export function clearConversation(sessionId: string): void {
  conversations.set(sessionId, { messages: [], contextTokens: 0 });
}

export function endBookSession(sessionId: string): void {
  conversations.delete(sessionId);
}

const COMPACT_PROMPT = `Summarise the conversation above for your own future reference.

Write a compact brief covering: what the user is trying to find out, what has been established so far (with the concrete numbers that matter), which named frames exist and what each contains, and what remains open.

Omit the SQL itself — the book's cells hold that. Omit anything already superseded. Be specific about findings and terse about process. Aim for well under 400 words.`;

/**
 * Replaces the conversation with a single summary of itself, freeing context
 * while keeping continuity. The book is never touched.
 *
 * Returns the new usage figure, or null when there was nothing to compact.
 */
export async function compactConversation(sessionId: string): Promise<BookContextUsage | null> {
  const conversation = conversationFor(sessionId);
  if (conversation.messages.length === 0) return null;

  const resolved = resolveActiveModel();
  if (!resolved.ok) return null;

  const result = await generateText({
    model: resolved.model,
    messages: [...conversation.messages, { role: 'user', content: COMPACT_PROMPT }],
  });

  // One user message, not an assistant one: an assistant turn would look
  // like something the model said in response to a request that is no longer
  // in the history, and some providers reject a conversation whose first
  // message is from the assistant.
  conversation.messages = [
    {
      role: 'user',
      content: `Summary of the conversation so far:\n\n${result.text}`,
    },
  ];
  conversation.contextTokens = result.usage.outputTokens ?? 0;

  return currentUsage(sessionId);
}
