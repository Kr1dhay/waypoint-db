// Which fragments each prompt variant is built from.
//
// This file is the one place that answers "what is in this prompt". Two
// properties matter:
//
//  1. BASE_FRAGMENTS is spliced in by ../prompts/render.ts, not listed here
//     per variant. A variant physically cannot opt out of the base layer,
//     which is what makes "every prompt gets this" mechanical rather than a
//     convention someone has to remember.
//  2. VARIANT_FRAGMENTS is a total Record over PromptVariant holding
//     FragmentIds. Adding a variant is a compile error until it is filled;
//     renaming or deleting a .md is a compile error in every variant that
//     used it. That is the same guarantee ../book/prompt/pipeline.ts bought
//     with its total Record over a slot union.
//
// The dialect layer is not listed either — render.ts appends
// `dialect/<driver>` for whichever database is actually connected.
import type { FragmentId } from './content.generated';
import type { PromptVariant } from './spec';

/**
 * The base layer: what the product is, and the ground rules that hold whatever
 * surface the model is on. Every variant, unconditionally.
 *
 * One file on purpose. These rules only make sense read together, and a single
 * `base/base.md` is the thing a person opens when they want to change what is
 * true of every prompt in the app — splitting it across several files made
 * that a hunt rather than a file.
 */
export const BASE_FRAGMENTS = ['base/base'] as const satisfies readonly FragmentId[];

/** The mode layer: everything specific to one surface. */
export const VARIANT_FRAGMENTS: Record<PromptVariant, readonly FragmentId[]> = {
  'chat:agent': [
    'modes/chat/agent/identity',
    'modes/chat/agent/capabilities',
    'modes/chat/agent/results',
    'modes/chat/agent/presentation',
  ],
  'book-safety:agent': [
    'modes/book-safety/agent/identity',
    'modes/book-safety/agent/capabilities',
    'modes/book-safety/agent/artifact',
    'modes/book-safety/agent/economy',
    'modes/book-safety/agent/editing',
    'modes/book-safety/agent/chatVsBook',
    'modes/book-safety/agent/presentation',
  ],
  'book-safety:ask': [
    'modes/book-safety/ask/identity',
    'modes/book-safety/ask/capabilities',
    'modes/book-safety/ask/chatVsBook',
  ],
  'book-python:agent': [
    'modes/book-python/agent/identity',
    'modes/book-python/agent/capabilities',
    'modes/book-python/agent/artifact',
    'modes/book-python/agent/economy',
    'modes/book-python/agent/editing',
    'modes/book-python/agent/chatVsBook',
    'modes/book-python/agent/presentation',
  ],
  'book-python:ask': [
    'modes/book-python/ask/identity',
    'modes/book-python/ask/capabilities',
    'modes/book-python/ask/chatVsBook',
  ],
};

/**
 * The feature layer: fragments included only when the session actually has
 * that thing. Both are chat-only — `proposeSql`'s secondary target and
 * `proposeNotebook` exist on no other surface.
 */
export const FEATURE_FRAGMENTS = {
  dualConnection: 'features/dual-connection',
  pythonRuntime: 'features/python-runtime',
} as const satisfies Record<string, FragmentId>;
