/** The section before an AI provider is set up: what it does and where to set it up. */
export const SETTINGS_AI_HASH = '#/settings?section=settings-ai-group';

export function ProviderMissing({ missing }: { missing: string | null }) {
  return (
    <div className="so-missing">
      <p>
        Get an AI opinion on this game: what turned it, and what to try next time. It needs an AI provider: your own key
        (OpenAI, Anthropic, Google, xAI) or a model on this computer (Ollama, LM Studio).
        {missing ? ` No ${missing} is set yet.` : ''}
      </p>
      <div className="so-row">
        <a className="so-button" href={SETTINGS_AI_HASH}>
          Set up in Settings → AI
        </a>
        <span className="so-fine">Don&apos;t want AI? Turn it off there.</span>
      </div>
    </div>
  );
}
