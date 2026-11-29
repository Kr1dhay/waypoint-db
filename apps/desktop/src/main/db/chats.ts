// Persists AI chats across restarts — mirrors savedQueries.ts's JSON-file-
// in-userData pattern, minus encryption: chat text isn't a credential, so
// there's nothing here worth encrypting at rest.
import { app } from 'electron';
import { join } from 'node:path';
import { readJsonStore, serialJsonWriter } from '../fsAtomic';
import type { Chat, ChatMessage } from '../../shared/types';

let chats: Chat[] = [];

function chatsFilePath(): string {
  return join(app.getPath('userData'), 'chats.json');
}

const persistChats = serialJsonWriter(chatsFilePath);

// Newest-first, so the chat list UI needs no client-side sort.
export async function listChats(): Promise<Chat[]> {
  return chats;
}

// `id` is caller-supplied (a renderer-generated crypto.randomUUID()) rather
// than minted here, so a brand-new chat drafted in the renderer (see
// App.tsx's handleNewChat) can be persisted under the exact id it's already
// using locally the moment it actually needs to exist on disk — see
// handleSend's "first message in an unpersisted chat" branch. Nothing calls
// this until that first message; an empty "New chat" that's never used
// never reaches this function at all, so it never shows up in chats.json or
// the history list.
export async function createChat(id: string, shareResultsWithAi: boolean): Promise<Chat> {
  const now = new Date().toISOString();
  const chat: Chat = { id, title: 'New chat', createdAt: now, updatedAt: now, messages: [], shareResultsWithAi };
  chats = [chat, ...chats];
  await persistChats(chats);
  return chat;
}

// The source of truth for result sharing on an AI approval (see agent.ts).
// An unknown id (or a chat from before the setting existed) means off.
export function chatSharesResults(id: string): boolean {
  return chats.find((c) => c.id === id)?.shareResultsWithAi === true;
}

export async function renameChat(id: string, title: string): Promise<void> {
  chats = chats.map((c) => (c.id === id ? { ...c, title, updatedAt: new Date().toISOString() } : c));
  await persistChats(chats);
}

// Full replace, not append — called repeatedly as a chat's live message
// array grows (see App.tsx's scheduleSave), unlike saveQuery's write-once.
export async function saveChatMessages(id: string, messages: ChatMessage[]): Promise<void> {
  chats = chats.map((c) => (c.id === id ? { ...c, messages, updatedAt: new Date().toISOString() } : c));
  await persistChats(chats);
}

export async function deleteChat(id: string): Promise<void> {
  chats = chats.filter((c) => c.id !== id);
  await persistChats(chats);
}

// Called once from src/main/index.ts on startup, before the window opens —
// mirrors initSavedQueriesFromDisk in src/main/db/savedQueries.ts.
export async function initChatsFromDisk(): Promise<void> {
  chats = [];
  await readJsonStore(chatsFilePath(), (raw) => {
    if (!Array.isArray(raw)) throw new Error('chats.json is not a list');
    chats = raw as Chat[];
  });
}
