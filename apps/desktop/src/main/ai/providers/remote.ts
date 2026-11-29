// Talks to each provider's "list models" endpoint with the user's key. It backs
// two Settings features:
//   - Test: a cheap key check that spends no tokens.
//   - Fetch models: the live model list, so the picker isn't stuck with
//     whatever names existed when this app shipped.
//
// Only reached from Settings, and only to the provider the user is configuring.
import { AI_PROVIDER_LABEL, type AiModelOption, type AiProviderId } from '../../../shared/aiModels';

const TIMEOUT_MS = 15_000;

class ProviderHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new Error(
      e instanceof Error && e.name === 'TimeoutError'
        ? 'The request timed out. Check your network connection.'
        : "Couldn't reach the provider. Check your network connection.",
      { cause: e },
    );
  }
  if (!res.ok) throw new ProviderHttpError(res.status, `HTTP ${res.status}`);
  return res.json();
}

function keyRejected(provider: AiProviderId): string {
  return `${AI_PROVIDER_LABEL[provider]} rejected this API key. Check that it's correct and active.`;
}

interface Listed {
  id?: string;
  name?: string;
  display_name?: string;
  displayName?: string;
  context_length?: number;
  inputTokenLimit?: number;
  supportedGenerationMethods?: string[];
  supported_parameters?: string[];
}

async function fetchModels(provider: AiProviderId, apiKey: string): Promise<AiModelOption[]> {
  switch (provider) {
    case 'anthropic': {
      const body = (await getJson('https://api.anthropic.com/v1/models?limit=100', {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      })) as { data?: Listed[] };
      return (body.data ?? [])
        .filter((m) => m.id)
        .map((m) => ({ providerId: provider, modelId: m.id!, label: m.display_name ?? m.id! }));
    }
    case 'openai': {
      const body = (await getJson('https://api.openai.com/v1/models', {
        authorization: `Bearer ${apiKey}`,
      })) as { data?: Listed[] };
      // /v1/models also lists embeddings, audio, image and moderation models.
      // Keep the chat-capable families.
      return (body.data ?? [])
        .map((m) => m.id ?? '')
        .filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|search)/.test(id))
        .sort()
        .reverse()
        .map((id) => ({ providerId: provider, modelId: id, label: id }));
    }
    case 'google': {
      const body = (await getJson('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
        'x-goog-api-key': apiKey,
      })) as { models?: Listed[] };
      return (body.models ?? [])
        .filter((m) => m.name?.startsWith('models/gemini') && m.supportedGenerationMethods?.includes('generateContent'))
        .map((m) => ({
          providerId: provider,
          modelId: m.name!.slice('models/'.length),
          label: m.displayName ?? m.name!,
          contextWindow: m.inputTokenLimit,
        }));
    }
    case 'openrouter': {
      // The model list is public; the key is checked separately in testKey.
      const body = (await getJson('https://openrouter.ai/api/v1/models', {})) as { data?: Listed[] };
      // The agent depends on tool calling, so hide models that can't do it.
      return (body.data ?? [])
        .filter((m) => m.id && m.supported_parameters?.includes('tools'))
        .map((m) => ({
          providerId: provider,
          modelId: m.id!,
          label: m.name ?? m.id!,
          contextWindow: m.context_length,
        }));
    }
  }
}

export async function listProviderModels(
  provider: AiProviderId,
  apiKey: string,
): Promise<{ ok: true; models: AiModelOption[] } | { ok: false; message: string }> {
  try {
    return { ok: true, models: await fetchModels(provider, apiKey) };
  } catch (e) {
    if (e instanceof ProviderHttpError && (e.status === 401 || e.status === 403)) {
      return { ok: false, message: keyRejected(provider) };
    }
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export async function testProviderKey(
  provider: AiProviderId,
  apiKey: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (provider === 'openrouter') {
    try {
      await getJson('https://openrouter.ai/api/v1/key', { authorization: `Bearer ${apiKey}` });
      return { ok: true };
    } catch (e) {
      if (e instanceof ProviderHttpError && (e.status === 401 || e.status === 403)) {
        return { ok: false, message: keyRejected(provider) };
      }
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }
  const result = await listProviderModels(provider, apiKey);
  return result.ok ? { ok: true } : result;
}
