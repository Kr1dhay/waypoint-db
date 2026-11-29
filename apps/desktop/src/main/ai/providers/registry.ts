// Turns the user's saved provider + key + model (../aiSettings.ts) into an AI SDK
// `LanguageModel`. Every provider yields the same LanguageModel type, consumed
// identically by streamText, so there's nothing to normalize beyond the key
// and the constructor.
//
// It reads settings on every call, so switching provider or key in Settings
// takes effect on the next request with no restart.
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { LanguageModel } from 'ai';
import { AI_PROVIDER_LABEL, type AiProviderId } from '../../../shared/aiModels';
import { getActiveProvider, getApiKey, getModelId } from '../aiSettings';

const constructors: Record<AiProviderId, (apiKey: string, modelId: string) => LanguageModel> = {
  anthropic: (apiKey, modelId) => createAnthropic({ apiKey })(modelId),
  openai: (apiKey, modelId) => createOpenAI({ apiKey })(modelId),
  google: (apiKey, modelId) => createGoogleGenerativeAI({ apiKey })(modelId),
  // Chat Completions endpoint: the one every OpenRouter model supports.
  openrouter: (apiKey, modelId) => createOpenRouter({ apiKey }).chat(modelId),
};

export function missingKeyMessageFor(id: AiProviderId): string {
  return `No ${AI_PROVIDER_LABEL[id]} API key is set. Add one in Settings → AI.`;
}

export function isProviderConfigured(id: AiProviderId): boolean {
  return getApiKey(id) !== undefined;
}

export type ResolvedModel =
  | { ok: true; providerId: AiProviderId; modelId: string; model: LanguageModel }
  | { ok: false; providerId: AiProviderId; message: string };

/** The model every AI request should use right now, or why there isn't one. */
export function resolveActiveModel(): ResolvedModel {
  const providerId = getActiveProvider();
  const apiKey = getApiKey(providerId);
  if (!apiKey) return { ok: false, providerId, message: missingKeyMessageFor(providerId) };
  const modelId = getModelId(providerId);
  return { ok: true, providerId, modelId, model: constructors[providerId](apiKey, modelId) };
}
