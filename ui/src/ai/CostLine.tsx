import type { AiReviewEstimate } from '../api';
import { SETTINGS_AI_HASH } from './ProviderMissing';
import { costDetail, costMoney } from './secondOpinion';

export function SpendingPause({ message }: { message: string }) {
  return (
    <span role="status">
      {message} <a href={SETTINGS_AI_HASH}>Manage AI spending</a>
    </span>
  );
}

/**
 * What a request will send and cost, before the click: "About 0.1¢, at most
 * 0.3¢. Sends this game's log, about 3,700 tokens, to OpenAI (gpt-6-luna)..."
 * with "What is sent" opening the exact text.
 */
export function CostLine({
  estimate,
  error,
  onShowSent,
}: {
  estimate: AiReviewEstimate | null;
  error: string | null;
  onShowSent: () => void;
}) {
  if (error) {
    return (
      <p className="so-cost-line" role="status">
        {error}
      </p>
    );
  }
  if (!estimate) {
    return (
      <p className="so-cost-line" role="status" aria-busy="true">
        Working out the size and cost…
      </p>
    );
  }
  if (estimate.spending_pause) return <SpendingPause message={estimate.spending_pause} />;
  const pricing = !estimate.local && !estimate.cost.priced && estimate.cost.pricing_url;
  return (
    <p className="so-cost-line" role="status">
      <span className="so-cost-money">{costMoney(estimate)}</span> {costDetail(estimate)}{' '}
      {pricing ? (
        <>
          <a href={estimate.cost.pricing_url ?? undefined} rel="noreferrer" target="_blank">
            {estimate.provider_label}&apos;s prices ↗
          </a>{' '}
        </>
      ) : null}
      <button className="so-link" type="button" onClick={onShowSent}>
        What is sent
      </button>
    </p>
  );
}

/** A game cut down to fit a small model, said before the click. */
export function CutNotice({ estimate }: { estimate: AiReviewEstimate }) {
  if (!estimate.fits) {
    return (
      <div className="so-error" role="alert">
        <b>Too long for this model.</b> Even cut down, this game&apos;s log is about{' '}
        {estimate.input_tokens.toLocaleString()} tokens
        {estimate.local ? `; your local model is set to ${estimate.context_tokens.toLocaleString()}` : ''}. Raise the
        context size in Settings → AI provider if your model allows it.
      </div>
    );
  }
  if (estimate.cut_level === 0 || !estimate.cut_text) return null;
  return (
    <div className="so-notice" role="note">
      To fit {estimate.local ? `your local model (${estimate.context_tokens.toLocaleString()} tokens)` : 'the request'}, Tapps
      sends a shorter log: {estimate.cut_text.charAt(0).toLowerCase()}
      {estimate.cut_text.slice(1)}.
    </div>
  );
}
