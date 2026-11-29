// The user's AI provider choice, model per provider, and API keys.
//
// Replaces the old .env-based config. A packaged app never ships a .env, and
// macOS GUI apps don't inherit shell variables, so in-app entry is the only way
// that works for real users. It's also safer: keys no longer pass through
// process.env, which the renderer and Python kernels inherit.
//
// Keys are encrypted with safeStorage (OS keychain) via ../security/secretStorage
// and only ever decrypted here, on demand, in the main process. The renderer
// only gets the redacted AiSettingsView.
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import {
  AI_MODEL_CATALOG,
  AI_PROVIDER_IDS,
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MODEL_BY_PROVIDER,
  catalogContextWindow,
  type ActiveAiModel,
  type AiProviderId,
  type AiSettingsView,
} from '../../shared/aiModels';
import { userDataPath } from '../appPaths';
import { isMissingFileError, quarantineCorruptFile, writeJsonAtomic } from '../fsAtomic';
import { decryptSecret, encryptSecret, isEncryptionAvailable } from '../security/secretStorage';

const providerSchema = z.enum(AI_PROVIDER_IDS);

const fileSchema = z.object({
  provider: providerSchema.default('anthropic'),
  models: z.record(providerSchema, z.string().trim().min(1)).default({}),
  keys: z.record(providerSchema, z.string().min(1)).default({}),
  // Context windows learned from a provider's live model list, keyed
  // `${provider}:${modelId}`, so the context meter is right for models
  // outside the curated catalog.
  contextWindows: z.record(z.string(), z.number().int().positive()).default({}),
});

type AiSettingsFile = z.infer<typeof fileSchema>;

let settings: AiSettingsFile = fileSchema.parse({});

type Listener = () => void;
const listeners = new Set<Listener>();

function filePath(): string | null {
  const dir = userDataPath();
  return dir === null ? null : join(dir, 'ai-settings.json');
}

export async function initAiSettingsFromDisk(): Promise<void> {
  const path = filePath();
  if (path === null) return;
  try {
    settings = fileSchema.parse(JSON.parse(await readFile(path, 'utf-8')));
  } catch (e) {
    if (!isMissingFileError(e)) await quarantineCorruptFile(path);
    settings = fileSchema.parse({});
  }
}

async function persist(): Promise<void> {
  const path = filePath();
  if (path !== null) await writeJsonAtomic(path, settings);
  for (const listener of listeners) listener();
}

export function onAiSettingsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActiveProvider(): AiProviderId {
  return settings.provider;
}

export function getModelId(provider: AiProviderId): string {
  return settings.models[provider] ?? DEFAULT_MODEL_BY_PROVIDER[provider];
}

/** Decrypted key, main process only. Undefined when none is saved. */
export function getApiKey(provider: AiProviderId): string | undefined {
  const stored = settings.keys[provider];
  if (!stored) return undefined;
  try {
    return decryptSecret(stored);
  } catch {
    // Keychain changed (e.g. copied userData to a new machine). Treat it as
    // missing so the user is prompted to re-enter it.
    return undefined;
  }
}

export function contextWindowFor(provider: AiProviderId, modelId: string): number {
  return (
    settings.contextWindows[`${provider}:${modelId}`] ??
    catalogContextWindow(provider, modelId) ??
    DEFAULT_CONTEXT_WINDOW
  );
}

export function getActiveModel(): ActiveAiModel {
  const providerId = settings.provider;
  const modelId = getModelId(providerId);
  const entry = AI_MODEL_CATALOG.find((m) => m.providerId === providerId && m.modelId === modelId);
  return {
    providerId,
    modelId,
    label: entry?.label ?? modelId,
    contextWindow: contextWindowFor(providerId, modelId),
    configured: getApiKey(providerId) !== undefined,
  };
}

export function getAiSettingsView(): AiSettingsView {
  const models = {} as AiSettingsView['models'];
  const keys = {} as AiSettingsView['keys'];
  for (const id of AI_PROVIDER_IDS) {
    models[id] = getModelId(id);
    const key = getApiKey(id);
    keys[id] = { hasKey: key !== undefined, keyHint: key ? key.slice(-4) : null };
  }
  return {
    provider: settings.provider,
    models,
    keys,
    encryptionAvailable: isEncryptionAvailable(),
    active: getActiveModel(),
  };
}

export async function setActiveProvider(provider: AiProviderId): Promise<void> {
  settings = { ...settings, provider: providerSchema.parse(provider) };
  await persist();
}

export async function setModel(provider: AiProviderId, modelId: string, contextWindow?: number): Promise<void> {
  const id = z.string().trim().min(1).max(200).parse(modelId);
  const contextWindows = { ...settings.contextWindows };
  if (contextWindow && Number.isInteger(contextWindow) && contextWindow > 0) {
    contextWindows[`${provider}:${id}`] = contextWindow;
  }
  settings = { ...settings, models: { ...settings.models, [providerSchema.parse(provider)]: id }, contextWindows };
  await persist();
}

export async function setApiKey(provider: AiProviderId, apiKey: string): Promise<void> {
  const key = z.string().trim().min(8).max(500).parse(apiKey);
  settings = { ...settings, keys: { ...settings.keys, [providerSchema.parse(provider)]: encryptSecret(key) } };
  await persist();
}

export async function clearApiKey(provider: AiProviderId): Promise<void> {
  const keys = { ...settings.keys };
  delete keys[providerSchema.parse(provider)];
  settings = { ...settings, keys };
  await persist();
}

/** Settings → Privacy → Delete all local data. */
export async function resetAiSettings(): Promise<void> {
  settings = fileSchema.parse({});
  await persist();
}
