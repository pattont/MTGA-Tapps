/** Small pieces the Settings page and its AI group share. */
import type { DeckAiProviderSettings, DeckAiSettings } from '../../api';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export function saveLabel(status: SaveStatus, idle: string): string {
  if (status === 'saving') {
    return 'Saving…';
  }
  if (status === 'saved') {
    return 'Saved';
  }
  if (status === 'error') {
    return 'Save Failed';
  }
  return idle;
}

export function deckAiProvider(deckAi: DeckAiSettings): DeckAiProviderSettings | undefined {
  return deckAi.providers.find((entry) => entry.key === deckAi.provider);
}

/** What keeps AI requests from going out: a hosted provider's key, or a local one's model. */
export function deckAiMissing(deckAi: DeckAiSettings): 'No API key' | 'No model' | null {
  const provider = deckAiProvider(deckAi);
  if (!provider) return 'No API key';
  if (provider.local) return provider.model.trim() ? null : 'No model';
  return provider.api_key.trim() ? null : 'No API key';
}
