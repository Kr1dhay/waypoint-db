// The prompt pipeline's vocabulary: slots, their order, their headings, and
// the variables a fragment may interpolate.
//
// This module deliberately imports NOTHING. build.ts (the codegen that turns
// content/**/*.md into content.generated.ts) validates every fragment against
// the declarations here, so it has to be able to load them before the
// generated file exists — a cycle through ./content.generated.ts would make
// the build unrunnable from a clean checkout.

// Which prompt is being built. The three surfaces the app actually has:
// normal chat (src/main/ai/agent.ts) and the two book kinds
// (src/main/ai/book/, BookKind in shared/book-types.ts).
export type PromptMode = 'chat' | 'book-safety' | 'book-python';

// Mirrors BookComposerMode in shared/book-types.ts. Chat has only 'agent' —
// there is no read-only chat surface — but carrying the same axis for all
// three modes keeps the variant key uniform.
export type ComposerMode = 'agent' | 'ask';

/**
 * The key a variant is addressed by. Spelled out rather than derived as
 * `${PromptMode}:${ComposerMode}` because chat has no ask surface — the
 * derived form would invent a "chat:ask" that every total Record over this
 * type would then have to fill with something meaningless.
 */
export type PromptVariant =
  | 'chat:agent'
  | 'book-safety:agent'
  | 'book-safety:ask'
  | 'book-python:agent'
  | 'book-python:ask';

/** Builds a variant key, rejecting the one combination that has no prompt. */
export function variantKey(mode: PromptMode, composer: ComposerMode): PromptVariant {
  if (mode === 'chat' && composer === 'ask') {
    throw new Error('There is no ask-mode chat prompt — chat is always agent mode.');
  }
  return `${mode}:${composer}` as PromptVariant;
}

// Every section a prompt can contain, in the order they are rendered.
//
// THIS ARRAY IS THE PROMPT'S STRUCTURE. A variant cannot reorder it, cannot
// rename a heading, and cannot slip a section in between two others — it can
// only decide whether it fills a slot at all. That is the property the old
// book pipeline bought with AGENT_PROMPT_SLOTS/ASK_PROMPT_SLOTS
// (book/prompt/pipeline.ts), now extended to cover chat as well.
export const SLOT_ORDER = [
  'identity', // who you are, this mode's one-line role (no heading)
  'base', // THE BASE LAYER — what Waypoint is and the ground rules. Every
  //         variant, no exceptions, spliced in by render.ts itself (no heading)
  'capabilities', // the tool contract, in prose
  'dialect', // the connected engine's SQL, from content/dialect/
  'results', // reading a query result (chat)
  'artifact', // naming/shaping what you produce (books)
  'economy', // keeping output small (books)
  'editing', // editing the book in place (books)
  'chatVsBook', // the chat is prose, the book is the artifact (books)
  'presentation', // charts / plotting
  'dualConnection', // feature: a designated Connection B
  'pythonRuntime', // feature: the user's actual local interpreter
] as const;

export type PromptSlot = (typeof SLOT_ORDER)[number];

// Slots that render as bare prose with no `## heading` above them. Together
// they form the prompt's opening: this mode's role line, then the base layer.
export const HEADLESS_SLOTS: readonly PromptSlot[] = ['identity', 'base'];

// The heading each slot renders under. Kept separate from SLOT_ORDER so a
// slot can be renamed in code without rewording the prompt, and vice versa.
export const SLOT_HEADING: Record<PromptSlot, string> = {
  identity: '',
  base: '',
  capabilities: 'What you can and cannot do',
  dialect: 'The SQL you are writing',
  results: 'What you are given, and what you are not',
  artifact: 'Structuring your work',
  economy: 'Keep the output small',
  editing: 'Editing the book in place',
  chatVsBook: 'The chat vs the book',
  presentation: 'Presenting results',
  dualConnection: 'Two connections',
  pythonRuntime: 'The local Python',
};

// Every variable a `.md` fragment may interpolate as `{{name}}`.
//
// Closed on purpose: build.ts rejects a fragment declaring a var that isn't
// here, and render.ts throws on a `{{name}}` it wasn't given a value for. A
// typo in a prompt file is a build failure rather than the literal text
// "{{dialct}}" reaching a model months later.
export const PROMPT_VAR_NAMES = [
  'dialect',
  'secondaryDialect',
  'pythonVersion',
  'pythonPath',
] as const;

export type PromptVarName = (typeof PROMPT_VAR_NAMES)[number];
export type PromptVars = Partial<Record<PromptVarName, string>>;

/** Matches a `{{name}}` placeholder, capturing the name. */
export const VAR_PATTERN = /\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}/g;

/** The shape build.ts writes into content.generated.ts for each fragment. */
export interface PromptFragment {
  readonly slot: PromptSlot;
  readonly vars: readonly PromptVarName[];
  readonly body: string;
}

/**
 * Matches a `{{> some/_partial}}` include. Resolved by build.ts at codegen
 * time, so nothing at runtime ever has to know partials exist.
 */
export const INCLUDE_PATTERN = /\{\{>\s*([a-zA-Z0-9_\-/]+)\s*\}\}/g;
