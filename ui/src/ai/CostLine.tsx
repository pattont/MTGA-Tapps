import type { ReactNode } from 'react';
import type { AiReviewEstimate } from '../api';
import { SETTINGS_AI_HASH } from './ProviderMissing';
import { costMoney } from './secondOpinion';
import { MatchLogChoice } from './MatchLogChoice';
import { FREE_TIER_TEXT, matchPrice } from './aiCost';

export function SpendingPause({ message }: { message: string }) {
  return (
    <span role="status">
      {message} <a href={SETTINGS_AI_HASH}>Manage AI spending</a>
    </span>
  );
}

// Keep the last quote on screen during recalculation. Only the matching
// estimate can enable the preview and review actions.
export function CostLine({
  match,
  full,
  estimate,
  short,
  onChange,
  error,
  onShowSent,
  children,
}: {
  match: boolean;
  full: AiReviewEstimate | null;
  estimate: AiReviewEstimate | null;
  short: boolean;
  onChange: (short: boolean) => void;
  error: string | null;
  onShowSent: () => void;
  children: ReactNode;
}) {
  const legacy = match && !!full && !full.alternative;
  const cost = estimate?.cost;
  const unpriced = estimate && !estimate.local && !estimate.cost.priced;
  const other = short ? full : full?.alternative;
  return (
    <div className="coach-log">
      <div className="coach-log-row">
        {match && <MatchLogChoice full={full} short={short} onChange={onChange} updating={!estimate} />}
        <div className="coach-log-meta" role="status">
          {error ||
            (legacy ? (
              'Restart the tracker to choose a match log. This version shortens long matches automatically.'
            ) : !estimate ? (
              full ? (
                'Updating estimate…'
              ) : (
                'Estimating…'
              )
            ) : (
              <>
                {match ? (
                  estimate.match ? (
                    `${estimate.match.game_ids.length} games`
                  ) : (
                    'Entire match'
                  )
                ) : (
                  <span className="so-cost-money">{costMoney(estimate).replace(/\.$/u, '')}</span>
                )}
                {!unpriced && (!match || !estimate.local) && ` · ≈${estimate.input_tokens.toLocaleString()} tokens`}
                {' · '}
                {estimate.provider_label}
                {estimate.model && ` (${estimate.model})`}
                {estimate.local && ` at ${estimate.destination ?? 'your configured server'}`}
                {match && estimate.local && ' · No hosted fee'}
                {match && cost?.at_most_usd != null && ` · at most ${matchPrice(cost.at_most_usd, true)}`}
                {match && cost?.free_tier && ` · ${FREE_TIER_TEXT}`}
              </>
            ))}
        </div>
        <div className="coach-log-actions">
          <button className="so-link" type="button" disabled={!estimate || legacy || !!error} onClick={onShowSent}>
            What is sent
          </button>
          {children}
        </div>
      </div>
      {!match && estimate && <CutNotice estimate={estimate} />}
      {match &&
        !legacy &&
        (estimate && !estimate.fits ? (
          <span role="alert">
            {estimate.local
              ? `This log exceeds the local context of ${estimate.context_tokens.toLocaleString()} tokens.`
              : 'This match exceeds the shorter log limit.'}{' '}
            {other?.fits
              ? `Choose ${short ? 'Full log' : 'Shorter log'}.`
              : 'Review one game or increase the context in Settings → AI.'}
          </span>
        ) : (
          short && full?.alternative?.cut_text && <span>{full.alternative.cut_text}.</span>
        ))}
      {unpriced && !legacy && (
        <span>
          No price found. Unpriced requests won’t count toward a spending limit.{' '}
          {cost?.pricing_url && (
            <a href={cost.pricing_url} rel="noreferrer" target="_blank">
              Check prices ↗
            </a>
          )}
        </span>
      )}
      {estimate?.spending_pause && <SpendingPause message={estimate.spending_pause} />}
    </div>
  );
}

/** A game cut down to fit a small model, said before the click. */
function CutNotice({ estimate }: { estimate: AiReviewEstimate }) {
  if (!estimate.fits) {
    return (
      <div className="so-error" role="alert">
        <b>Too long for this model.</b> Even cut down, this game is about {estimate.input_tokens.toLocaleString()}{' '}
        tokens
        {estimate.local ? `; your local model is set to ${estimate.context_tokens.toLocaleString()}` : ''}. Raise the
        context size in Settings → AI provider if your model allows it.
      </div>
    );
  }
  if (estimate.cut_level === 0 || !estimate.cut_text) return null;
  return (
    <div className="so-notice" role="note">
      To fit {estimate.local ? `your local model (${estimate.context_tokens.toLocaleString()} tokens)` : 'the request'},
      Tapps sends a shorter log: {estimate.cut_text.charAt(0).toLowerCase()}
      {estimate.cut_text.slice(1)}.
    </div>
  );
}
