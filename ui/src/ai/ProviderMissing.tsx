/** The AI Coach before an AI provider is set up: one sentence and where to set it up. */
export const SETTINGS_AI_HASH = '#/settings?section=settings-ai-group';

export function ProviderMissing({
  missing,
  again = false,
}: {
  missing: string | null;
  /** A saved answer is above: the sentence is about asking again. */
  again?: boolean;
}) {
  const lead = again
    ? 'To ask again, the AI Coach needs'
    : 'The AI Coach reads this game and says what turned it, once it has';
  return (
    <div className="so-missing">
      <p>
        {lead} an AI provider: your own key (OpenAI, Anthropic, Google, xAI) or a model on this computer (Ollama, LM
        Studio){missing ? `; no ${missing} is set yet` : ''}.
      </p>
      <a className="so-button" href={SETTINGS_AI_HASH}>
        Set up in Settings → AI
      </a>
    </div>
  );
}
