// UI-only state shapes (not part of the backend seam in db.ts).
import type { QueryResult } from './types';

export type { SavedQuery, Chat, ChatMessage, ChatPart } from '../../../shared/types';

// Which whole-UI surface is showing. 'sql' is the VS Code-style workspace
// (editor + results + AI side panel); 'agent' replaces everything right of the
// activity bar with the chat/scriptbook shell. Not a panel toggle — the two
// don't coexist.
export type AppMode = 'sql' | 'agent';

export type QueryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; result: QueryResult }
  | { status: 'error'; message: string };

export type ResultsTab = 'results' | 'messages' | 'history' | 'saved';

export interface QueryHistoryEntry {
  id: string;
  text: string;
  status: 'success' | 'error';
  rowCount?: number;
  elapsedMs?: number;
  message?: string;
  timestamp: string;
}

export interface QueryTab {
  id: string;
  // 'sql' tabs bind to the editor; 'erd' tabs render the schema diagram for
  // `table` instead (`sql`/`dirty` are just filler for those — live content
  // lives elsewhere, not the tab's own metadata). Both live in the same
  // ordered/draggable strip. Python notebooks are agent-mode-only now
  // (Scriptbook.tsx) — there is no 'notebook' tab kind in this workspace.
  kind: 'sql' | 'erd';
  title: string;
  sql: string;
  dirty: boolean;
  table?: string;
  // Which saved connection this tab is bound to, or null if it hasn't been
  // connected yet. Each tab connects independently — see App.tsx's
  // `openConnections` map — so two tabs can be pointed at two different
  // (or the same) live connections at once. Also doubles as this tab's AI
  // dataframe-session id (src/shared/agent-types.ts's `sessionId`).
  connectionId: string | null;
}
