// One place that turns provider/SDK failures into a sentence a user can act on.
// Raw errors from the AI SDK are often HTTP dumps ("Bad Request: {...}"), and
// each provider phrases the same problem differently.
import { APICallError } from 'ai';
import { AI_PROVIDER_LABEL, type AiProviderId } from '../../../shared/aiModels';

export function friendlyAiError(e: unknown, providerId: AiProviderId, modelId: string): string {
  const provider = AI_PROVIDER_LABEL[providerId];
  const raw = e instanceof Error ? e.message : String(e);

  if (APICallError.isInstance(e)) {
    const status = e.statusCode;
    const body = `${e.message} ${e.responseBody ?? ''}`.toLowerCase();
    if (status === 401 || status === 403) {
      return `${provider} rejected the API key. Update it in Settings → AI.`;
    }
    if (status === 404 || /model.*(not found|does not exist|not supported)/.test(body)) {
      return `The model "${modelId}" isn't available for this ${provider} key. Choose another model in Settings → AI.`;
    }
    if (status === 429) {
      return `${provider} is rate-limiting requests or your quota is used up. Wait a moment, or check your plan and billing.`;
    }
    if (status === 402 || /insufficient.*(credit|quota|balance)/.test(body)) {
      return `Your ${provider} account is out of credit. Top it up and try again.`;
    }
    if (/context|too long|maximum.*tokens|token limit/.test(body)) {
      return 'The conversation is too long for this model. Clear or compact the chat and try again.';
    }
    if (status !== undefined && status >= 500) {
      return `${provider} had a server error (${status}). Try again in a moment.`;
    }
  }
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|network/i.test(raw)) {
    return `Couldn't reach ${provider}. Check your network connection.`;
  }
  return raw;
}
