// AI provider catalog shared by main and renderer: the provider union, labels,
// curated default models, and the redacted settings view the renderer gets.
//
// The curated lists are only defaults. Settings can also fetch each provider's
// live model list with the user's key (ai:listModels), because model names
// change faster than this app ships.
export const AI_PROVIDER_IDS = ['anthropic', 'openai', 'google', 'openrouter'] as const;
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export const AI_PROVIDER_LABEL: Record<AiProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google Gemini',
  openrouter: 'OpenRouter',
};

// Where a user creates a key. Opened via shell.openExternal from Settings.
export const AI_PROVIDER_KEY_URL: Record<AiProviderId, string> = {
  anthropic: 'https://console.anthropic.com/settings/keys',
  openai: 'https://platform.openai.com/api-keys',
  google: 'https://aistudio.google.com/apikey',
  openrouter: 'https://openrouter.ai/settings/keys',
};

export const AI_PROVIDER_KEY_PLACEHOLDER: Record<AiProviderId, string> = {
  anthropic: 'sk-ant-…',
  openai: 'sk-…',
  google: 'AIza…',
  openrouter: 'sk-or-…',
};

export interface AiModelOption {
  providerId: AiProviderId;
  modelId: string;
  label: string;
  // Input context window in tokens: the denominator of the context meter.
  contextWindow?: number;
}

export const AI_MODEL_CATALOG: AiModelOption[] = [
  { providerId: 'anthropic', modelId: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', contextWindow: 200_000 },
  { providerId: 'anthropic', modelId: 'claude-opus-5-5', label: 'Claude Opus 5.5', contextWindow: 200_000 },
  { providerId: 'anthropic', modelId: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', contextWindow: 200_000 },
  { providerId: 'openai', modelId: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  // Google-maintained aliases that always point at the current release.
  { providerId: 'google', modelId: 'gemini-pro-latest', label: 'Gemini Pro (latest)', contextWindow: 1_000_000 },
  { providerId: 'google', modelId: 'gemini-flash-latest', label: 'Gemini Flash (latest)', contextWindow: 1_000_000 },
  // OpenRouter's auto-router picks a capable model per request.
  { providerId: 'openrouter', modelId: 'openrouter/auto', label: 'Auto (OpenRouter picks)' },
];

export const DEFAULT_MODEL_BY_PROVIDER: Record<AiProviderId, string> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-6.1-sol',
  google: 'gemini-pro-latest',
  openrouter: 'openrouter/auto',
};

// Used when a model's window is unknown. Guessing low is safer: the meter
// over-reports pressure rather than hiding it.
export const DEFAULT_CONTEXT_WINDOW = 128_000;

export function catalogContextWindow(providerId: AiProviderId, modelId: string): number | undefined {
  return AI_MODEL_CATALOG.find((m) => m.providerId === providerId && m.modelId === modelId)?.contextWindow;
}

/** The model currently driving every AI request. */
export interface ActiveAiModel {
  providerId: AiProviderId;
  modelId: string;
  label: string;
  contextWindow: number;
  configured: boolean;
}

/** Per-provider key status. The key itself never leaves the main process. */
export interface AiProviderKeyStatus {
  hasKey: boolean;
  // Last four characters, so a user can tell two keys apart.
  keyHint: string | null;
}

/** What ai:getSettings returns: everything Settings → AI needs, minus secrets. */
export interface AiSettingsView {
  provider: AiProviderId;
  models: Record<AiProviderId, string>;
  keys: Record<AiProviderId, AiProviderKeyStatus>;
  // False when the OS keychain is unavailable and keys are stored unencrypted.
  encryptionAvailable: boolean;
  active: ActiveAiModel;
}

export type AiTestResult = { ok: true } | { ok: false; message: string };

export type AiListModelsResult = { ok: true; models: AiModelOption[] } | { ok: false; message: string };
