// Composition: fragments -> one system prompt string.
//
// The three invariants carried over from ../book/prompt/pipeline.ts, now
// applied to chat as well as to books:
//
//  1. ONE slot order (SLOT_ORDER in ./spec.ts). A variant chooses which slots
//     it fills; it cannot reorder them, re-head them, or slip a section in
//     between two others.
//  2. An empty section throws rather than rendering a bare heading with
//     nothing under it. ./build.ts now catches that at codegen, so this is a
//     backstop rather than the only guard.
//  3. Lazy memoisation on exactly the inputs that vary. Replaces the eager
//     "precompute all 7 drivers at module load" the old ../prompt.ts did,
//     which built six prompts nobody was going to ask for.
import { DIALECT_LABEL, type DriverId } from '../../../shared/driver';
import type { PythonStatus } from '../../../shared/python';
import { FRAGMENTS, type FragmentId } from './content.generated';
import { BASE_FRAGMENTS, FEATURE_FRAGMENTS, VARIANT_FRAGMENTS } from './manifest';
import {
  HEADLESS_SLOTS,
  SLOT_HEADING,
  SLOT_ORDER,
  VAR_PATTERN,
  variantKey,
  type ComposerMode,
  type PromptMode,
  type PromptVars,
} from './spec';

export interface ComposeOptions {
  mode: PromptMode;
  /** Defaults to 'agent'; chat only ever has 'agent'. */
  composer?: ComposerMode;
  /** The connected database — decides which content/dialect/*.md is spliced in. */
  driver: DriverId;
  /** Set only when the request carries a designated Connection B. */
  secondaryDriver?: DriverId;
  /** Set only when a local interpreter was actually detected. */
  pythonStatus?: PythonStatus;
}

/**
 * Substitutes `{{name}}` placeholders, throwing on one it has no value for.
 *
 * Strict on purpose: a silently-unsubstituted `{{dialect}}` reaching a model
 * is a prompt bug nobody notices for weeks. build.ts already proves every
 * placeholder is declared in the fragment's frontmatter, so a throw here means
 * the *caller* failed to supply a var the fragment legitimately needs.
 */
function interpolate(body: string, vars: PromptVars, id: FragmentId): string {
  return body.replace(new RegExp(VAR_PATTERN.source, 'g'), (_match, name: string) => {
    const value = vars[name as keyof PromptVars];
    if (value === undefined || value === '') {
      throw new Error(`Prompt fragment "${id}" needs {{${name}}}, which was not supplied.`);
    }
    return value;
  });
}

function renderFragment(id: FragmentId, vars: PromptVars): string {
  const fragment = FRAGMENTS[id];
  const body = interpolate(fragment.body, vars, id).trim();
  if (body.length === 0) {
    throw new Error(`Prompt fragment "${id}" rendered empty — every section must say something.`);
  }
  return HEADLESS_SLOTS.includes(fragment.slot)
    ? body
    : `## ${SLOT_HEADING[fragment.slot]}\n${body}`;
}

/** Builds the prompt for one variant, with no memoisation. */
export function renderPrompt(options: ComposeOptions): string {
  const { mode, composer = 'agent', driver, secondaryDriver, pythonStatus } = options;
  const variant = variantKey(mode, composer);

  const vars: PromptVars = {
    dialect: DIALECT_LABEL[driver],
    secondaryDialect: secondaryDriver ? DIALECT_LABEL[secondaryDriver] : undefined,
    pythonVersion: pythonStatus?.interpreter?.version,
    pythonPath: pythonStatus?.interpreter?.path,
  };

  // Base first, then the mode's own sections, then the dialect doc for
  // whatever is actually connected, then any active feature. Order within
  // this array does not matter — the sort below is what decides the layout —
  // but reading it in layer order makes the pipeline visible.
  const ids: FragmentId[] = [
    ...BASE_FRAGMENTS,
    ...VARIANT_FRAGMENTS[variant],
    `dialect/${driver}`,
  ];

  // A feature fragment is included only when the session genuinely has that
  // thing, and only on a surface that can use it (both are chat-only: no book
  // has a secondary connection target or a proposeNotebook tool).
  if (mode === 'chat' && secondaryDriver) ids.push(FEATURE_FRAGMENTS.dualConnection);
  if (mode === 'chat' && pythonStatus?.interpreter) ids.push(FEATURE_FRAGMENTS.pythonRuntime);

  const bySlot = new Map<string, FragmentId>();
  for (const id of ids) {
    const { slot } = FRAGMENTS[id];
    const existing = bySlot.get(slot);
    if (existing !== undefined) {
      // Two fragments competing for one slot would silently drop one of them.
      // Almost always a manifest entry duplicating something the base layer
      // already supplies.
      throw new Error(`Prompt variant "${variant}" fills slot "${slot}" twice: "${existing}" and "${id}".`);
    }
    bySlot.set(slot, id);
  }

  const blocks: string[] = [];
  for (const slot of SLOT_ORDER) {
    const id = bySlot.get(slot);
    if (id !== undefined) blocks.push(renderFragment(id, vars));
  }

  return blocks.join('\n\n');
}

// Composing walks ~10 fragments and a string join. Cheap, but it happens on
// every turn of every conversation, and the result varies on only these five
// things — so it is memoised on exactly them. The python vars are part of the
// key because the user can change interpreter mid-session (src/main/python/
// settings.ts), which must not be served from a stale entry.
const cache = new Map<string, string>();

/** The memoised form. This is what the app calls. */
export function composePrompt(options: ComposeOptions): string {
  const key = [
    options.mode,
    options.composer ?? 'agent',
    options.driver,
    options.secondaryDriver ?? '',
    options.pythonStatus?.interpreter?.version ?? '',
    options.pythonStatus?.interpreter?.path ?? '',
  ].join('|');

  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const built = renderPrompt(options);
  cache.set(key, built);
  return built;
}
