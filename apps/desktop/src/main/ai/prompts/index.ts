// The prompt pipeline's public surface.
//
// Everything that builds a system prompt in this app goes through
// composePrompt: ../prompt.ts for chat and ../book/profiles/BookProfile.ts for
// both book kinds.
//
// Editing a prompt means editing a .md file under ./content/ and running
// `pnpm prompts:build`. See ./README.md.
export { composePrompt, renderPrompt, type ComposeOptions } from './render';
export {
  SLOT_HEADING,
  SLOT_ORDER,
  variantKey,
  type ComposerMode,
  type PromptMode,
  type PromptSlot,
  type PromptVariant,
} from './spec';
export { BASE_FRAGMENTS, FEATURE_FRAGMENTS, VARIANT_FRAGMENTS } from './manifest';
export { FRAGMENTS, type FragmentId } from './content.generated';
