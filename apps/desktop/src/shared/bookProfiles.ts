// The declarative facts about each book kind, in the one place both the main
// process and the renderer can import.
//
// Main's BookProfile classes (src/main/ai/book/profiles/) own the *behaviour*
// — tool construction, pausable-call resolution, prompt sections — but the
// renderer needs a handful of the same facts to draw the UI: which add-cell
// buttons to offer, whether to show Run all, how many tools to advertise in
// the footer. Duplicating those in the renderer is how the two drift apart,
// so they live here and both sides read them.
import type { BookCell, BookKind } from './book-types';

export interface BookProfileInfo {
  kind: BookKind;
  // Shown on the kind picker and the book header.
  label: string;
  // One line under the icon in the new-book picker.
  blurb: string;
  // Every cell kind this book may contain. Enforced in main by BookWriter,
  // not merely by which buttons the renderer draws.
  allowedCellKinds: readonly BookCell['kind'][];
  // The subset a user may add by hand, in the order the footer shows them.
  // 'tool' and 'chart' are addable in a safety book — that is the
  // Scratch-style block story — but only once the op catalog lands (step 5).
  userAddableCellKinds: readonly BookCell['kind'][];
  // Python books have no Run all: replaying them would mean executing code
  // the user never clicked Run on, which is the one thing the app refuses to
  // do anywhere. Safety books replay deterministically instead.
  supportsRunAll: boolean;
  // Size of the agent-mode tool vocabulary, shown in the book's footer.
  // Asserted against the assembled tool set at the start of every turn, so a
  // tool added without updating this fails loudly rather than showing a
  // stale number forever.
  agentToolCount: number;
}

export const BOOK_PROFILES: Record<BookKind, BookProfileInfo> = {
  safety: {
    kind: 'safety',
    label: 'Safety',
    blurb: 'SQL, Polars operations and charts. No code is ever written or run.',
    allowedCellKinds: ['markdown', 'sql', 'tool', 'chart'],
    userAddableCellKinds: ['sql', 'markdown'],
    supportsRunAll: true,
    // 11 df_* + 5 chart* + 4 derive_* + write_markdown + update_cell
    // + run_sql. No write_python: a safety book has no way to produce code,
    // which is what makes safetyTools' "no escape hatch" claim true again.
    agentToolCount: 23,
  },
  python: {
    kind: 'python',
    label: 'Python',
    blurb: 'Python cells and notes. The agent writes code; only you run it.',
    allowedCellKinds: ['markdown', 'python'],
    userAddableCellKinds: ['python', 'markdown'],
    supportsRunAll: false,
    // write_python + write_markdown
    agentToolCount: 2,
  },
};

export function bookProfileInfo(kind: BookKind): BookProfileInfo {
  return BOOK_PROFILES[kind];
}

// Whether a cell of this kind is allowed in a book of this kind. The single
// predicate every guard calls, so "what may a python book hold" has exactly
// one answer in the codebase.
export function allowsCellKind(kind: BookKind, cellKind: BookCell['kind']): boolean {
  return BOOK_PROFILES[kind].allowedCellKinds.includes(cellKind);
}
