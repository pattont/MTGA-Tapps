/** Settings → AI's requests: its switches, the price lookup and the usage log. */
import type { AiPrices, AiSettings, AiUsageMonth } from '../api';

async function jsonOrError<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `The tracker answered ${response.status}`;
    try {
      const body = (await response.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // keep the status message
    }
    throw new Error(message);
  }
  return (await response.json()) as T;
}

function post(path: string, body: unknown): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export type AiSettingsChange = Partial<
  Pick<
    AiSettings,
    'enabled' | 'game_review' | 'sideboard_plan' | 'losses_review' | 'local_context_tokens' | 'local_timeout_seconds'
  >
>;

/** Save some of the "ai" section's keys (the master switch first of all). */
export async function saveAiSettings(change: AiSettingsChange): Promise<AiSettings> {
  const body = await jsonOrError<{ ai: AiSettings }>(await post('/api/settings/ai', change));
  return body.ai;
}

/**
 * Prices as the tracker has them now. With a model, its price is looked up
 * in the background first (a model picked in the form); `running` says to
 * ask again shortly.
 */
export async function lookupModelPrice(provider: string, model = ''): Promise<AiPrices> {
  const body = await jsonOrError<{ prices: AiPrices }>(
    await post('/api/settings/ai/prices', model ? { provider, model } : { provider }),
  );
  return body.prices;
}

/** A calendar month of AI requests ("YYYY-MM"; default this month). */
export async function fetchAiUsage(month?: string, signal?: AbortSignal): Promise<AiUsageMonth> {
  const query = month ? `?month=${encodeURIComponent(month)}` : '';
  return jsonOrError<AiUsageMonth>(await fetch(`/api/ai-usage${query}`, { signal }));
}
