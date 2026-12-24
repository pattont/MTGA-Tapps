import { useState } from 'react';
import { Eye } from 'lucide-react';
import type { AiCardImage, AiSideboardReply, AiSideboardReview, AiSwapLine } from '../api';
import { CardLink } from '../components/CardLink';
import { DeckModal } from '../components/DeckModal';
import { ManaCost } from '../components/ManaCost';
import { formatDate } from '../format';
import type { CardManaInfo } from '../manaCosts';
import type { SideboardEvidence, SideboardPlan } from '../sideboardApi';
import { lastBoardedGame } from '../sideboardGuide';
import { useCardImage } from './cardImages';
import { combinedPlan } from './combinedPlan';
import { SpendingPause } from './CostLine';
import { JobProgress } from './JobProgress';
import { SETTINGS_AI_HASH } from './ProviderMissing';
import { actualCostText, answeredBy } from './secondOpinion';
import {
  needsEdit,
  cardsAfter,
  confidenceOf,
  imageKey,
  planMatches,
  sideboardCostText,
  sideboardPreviewText,
  splitSummary,
  suggestionDiff,
} from './sideboardSuggestion';
import type { SideboardSuggestion } from './useSideboardSuggestion';

const LEAVE_NOTE = 'You can leave this page. The suggestion is saved with this matchup when it arrives.';

/** "✦ Suggest a plan" / "✦ Suggest changes": a request on click, or the way to Settings without a provider. */
export function SuggestButton({ ai, label, small }: { ai: SideboardSuggestion; label: string; small?: boolean }) {
  const className = `sbg-btn sbg-btn-ai${small ? ' sbg-btn-small' : ''}`;
  if (!ai.providerReady) {
    return (
      <a className={className} href={SETTINGS_AI_HASH}>
        ✦ {label}
      </a>
    );
  }
  const blocked =
    !ai.estimate || !ai.estimate.provider_ready || !ai.estimate.fits || Boolean(ai.estimate.spending_pause);
  return (
    <button className={className} disabled={ai.starting || ai.job !== null || blocked} type="button" onClick={ai.start}>
      {ai.starting ? 'Starting…' : `✦ ${label}`}
    </button>
  );
}

/** What a click sends and costs, before the click. */
export function SuggestCostLine({ ai }: { ai: SideboardSuggestion }) {
  // While a suggestion is being written its card says so.
  if (ai.job) return null;
  if (!ai.providerReady) {
    return (
      <p className="sbg-hint sbg-ai-cost">
        Needs an AI provider: your own key (OpenAI, Anthropic, Google, xAI) or a model on this computer.
        {ai.providerMissing ? ` No ${ai.providerMissing} is set yet.` : ''} Set one up in{' '}
        <a href={SETTINGS_AI_HASH}>Settings → AI</a>.
      </p>
    );
  }
  const ready = ai.estimate?.fits && !ai.estimate.spending_pause && !ai.estimateError;
  return (
    <div className="sbg-request">
      <PlanEstimate ai={ai} />
      <div className="sbg-request-actions">
        {ai.setNotes && (
          <label>
            <input type="checkbox" checked={ai.notes ?? false} disabled={ai.starting}
              onChange={(e) => ai.setNotes?.(e.target.checked)} />
            Include saved plan note
          </label>
        )}
        {!ai.estimate?.spending_pause && (
          <button type="button" className="sbg-btn sbg-btn-small" onClick={ai.showSent} disabled={!ready || ai.starting}>
            <Eye size={15} aria-hidden="true" />
            What is sent
          </button>
        )}
      </div>
    </div>
  );
}
function PlanEstimate({ ai }: { ai: SideboardSuggestion }) {
  if (ai.estimateError) {
    return (
      <p className="sbg-hint sbg-ai-cost" role="status">
        {ai.estimateError}{' '}
        <button type="button" className="so-link" onClick={ai.refresh}>
          Refresh estimate
        </button>
      </p>
    );
  }
  if (!ai.estimate) {
    return (
      <p className="sbg-hint sbg-ai-cost" role="status" aria-busy="true">
        Working out the size and cost…
      </p>
    );
  }
  if (ai.estimate.spending_pause) return <SpendingPause message={ai.estimate.spending_pause} />;
  if (!ai.estimate.fits) {
    return (
      <p className="sbg-hint sbg-ai-cost" role="alert">
        <b>Too long for this model.</b> Even cut down, it is about {ai.estimate.input_tokens.toLocaleString()} tokens
        {ai.estimate.local ? `; your local model is set to ${ai.estimate.context_tokens.toLocaleString()}` : ''}. Raise
        the context size in Settings → AI provider if your model allows it.
      </p>
    );
  }
  const { money, model, billing, notice } = sideboardCostText(ai.estimate);
  return (
    <div className="sbg-quote" role="status">
      <div><b>{money}</b>{billing && <span>{billing}</span>}</div>
      <span>{model}</span>
      {notice && <span>{notice}</span>}
    </div>
  );
}

function Cost({ cost }: { cost: string | null | undefined }) {
  if (!cost) return null;
  const info: CardManaInfo = { mana_cost: cost, cmc: 0 };
  return <ManaCost info={info} />;
}

function SwapLine({
  line,
  direction,
  cost,
  images,
}: {
  line: AiSwapLine;
  direction: 'in' | 'out';
  cost: string | null;
  images: Record<string, AiCardImage>;
}) {
  const key = imageKey(line.card);
  const art = useCardImage(key, images[key]?.art_url, 'art_crop');
  return (
    <li className={`sbg-ai-line sbg-ai-${direction}`}>
      <span
        aria-hidden="true"
        className={art ? 'sbg-ai-thumb' : 'sbg-ai-thumb sbg-ai-thumb-name'}
        style={art ? { backgroundImage: `url(${art})` } : undefined}
      >
        {art ? null : line.card.split(' // ')[0]}
      </span>
      <span className="sbg-ai-line-body">
        <span className="sbg-ai-line-name">
          <b className="sbg-ai-qty">{line.count}×</b> <CardLink cardName={line.card} />
          <Cost cost={cost} />
        </span>
        {line.why ? <span className="sbg-ai-why">{line.why}</span> : null}
      </span>
    </li>
  );
}

function Column({
  direction,
  lines,
  evidence,
  images,
}: {
  direction: 'in' | 'out';
  lines: readonly AiSwapLine[];
  evidence: SideboardEvidence;
  images: Record<string, AiCardImage>;
}) {
  const pool = direction === 'in' ? evidence.decklist.sideboard : evidence.decklist.main;
  const total = lines.reduce((sum, line) => sum + line.count, 0);
  return (
    <div className={`sbg-ai-col sbg-ai-col-${direction}`}>
      <h4>
        {direction === 'in' ? 'In' : 'Out'} · {total}
      </h4>
      {lines.length === 0 ? (
        <p className="sbg-plan-none">{direction === 'in' ? 'Nothing in' : 'Nothing out'}</p>
      ) : (
        <ul>
          {lines.map((line) => (
            <SwapLine
              key={line.card}
              cost={pool.find((card) => card.name === line.card)?.mana_cost ?? null}
              direction={direction}
              images={images}
              line={line}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function Head({ review, onHide }: { review: AiSideboardReview | null; onHide?: () => void }) {
  const confidence = review ? confidenceOf(review.scope) : null;
  const cost = review ? actualCostText(review) : null;
  const by = review ? answeredBy(review) : null;
  return (
    <div className="sbg-ai-head">
      <h3>Suggested plan</h3>
      <span className="so-ai-tag">AI</span>
      <span className="sbg-spacer" />
      {onHide ? (
        <button aria-label="Hide the suggestion" className="sbg-ai-hide" title="Hide" type="button" onClick={onHide}>
          ×
        </button>
      ) : null}
      {confidence || review ? (
        <div className="sbg-ai-meta">
          {confidence ? <span>{confidence.text}</span> : null}
          {review ? (
            <span className="sbg-ai-when">
              {formatDate(review.created_at)}
              {by ? ` · ${by}` : ''}
              {cost ? ` · ${cost}` : ''}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The Suggested plan card beside the evidence: a running request, a failure,
 * or the newest saved suggestion with its In and Out lines, the count after
 * the swaps, the comparison with the last boarded game, what to watch for
 * and the buttons. Using it is the player's click; nothing saves on its own.
 */
export function SuggestedPlan({
  ai,
  evidence,
  plan,
  saving,
  useError,
  onUse,
  onEdit,
}: {
  ai: SideboardSuggestion;
  evidence: SideboardEvidence;
  plan: SideboardPlan | null;
  saving: boolean;
  useError: string | null;
  onUse: (review: AiSideboardReview, reply: AiSideboardReply) => void;
  onEdit: (review: AiSideboardReview, reply: AiSideboardReply) => void;
}) {
  const [pick, setPick] = useState<{ id: number; key: 'base' | 'on_play' | 'on_draw' | 'both' } | null>(null);
  const failure = ai.failure ? (
    <div className="so-error" role="alert">
      <b>{ai.failure.message}.</b> {ai.failure.hint ?? ''}
      {ai.failure.code === 'no_provider' ? (
        <>
          {' '}
          <a href={SETTINGS_AI_HASH}>Settings → AI</a>
        </>
      ) : null}
    </div>
  ) : null;

  if (ai.job) {
    return (
      <section aria-label="Suggested plan" className="sbg-box sbg-suggest">
        <Head review={null} />
        <JobProgress
          cancelling={ai.cancelling}
          job={ai.job}
          leaveNote={LEAVE_NOTE}
          subject="the matchup"
          onCancel={ai.cancel}
        />
      </section>
    );
  }
  const review = ai.shown;
  if (!review) {
    if (!failure) return null;
    return (
      <section aria-label="Suggested plan" className="sbg-box sbg-suggest">
        <Head review={null} />
        {failure}
        <div className="sbg-plan-actions">
          <SuggestButton ai={ai} label="Try again" />
        </div>
      </section>
    );
  }
  const base = review.status === 'structured' ? review.reply : null;
  const combined = base && combinedPlan(base);
  const selected = combined?.includesBase ? 'both' : pick?.id === review.id ? pick.key : 'base';
  const variant = selected === 'both' ? combined?.shared : selected === 'base' ? null : base?.[selected];
  const choices = combined ? (['base', 'both'] as const) : (['base', 'on_play', 'on_draw'] as const);
  const reply =
    variant && base
      ? {
          ...base,
          in: variant.in,
          out: variant.out,
          in_total: variant.in_total,
          out_total: variant.out_total,
          dropped: variant.dropped,
        }
      : base;
  const images = ai.images ?? {};
  if (!reply) {
    return (
      <section aria-label="Suggested plan" className="sbg-box sbg-suggest">
        <Head review={review} onHide={ai.hide} />
        <p className="sbg-hint">
          <span className="so-plain-tag">Plain text</span> The model didn&apos;t answer in the format Tapps asked for,
          so here is what it wrote. Nothing in it can be used as a plan.
        </p>
        <div className="sbg-ai-plain">{review.text}</div>
        {failure}
        <div className="sbg-plan-actions">
          <SuggestButton ai={ai} label="Ask again" />
        </div>
      </section>
    );
  }
  const [lead, rest] = splitSummary(reply.summary);
  const after = cardsAfter(evidence.decklist.main_count, reply);
  const diff = suggestionDiff(reply, lastBoardedGame(evidence));
  const check = needsEdit(
    reply,
    evidence.decklist,
    review.stale || Boolean(review.scope?.decklist_digest && review.scope.decklist_digest !== evidence.decklist.digest),
  );
  const already = !check && planMatches(plan, reply);
  const empty = reply.in.length === 0 && reply.out.length === 0;
  return (
    <section aria-label="Suggested plan" className="sbg-box sbg-suggest">
      <Head review={review} onHide={ai.hide} />
      {review.stale ? (
        <p className="so-notice sbg-ai-stale" role="note">
          Your list changed after this was suggested. Ask again for a plan that fits it.
        </p>
      ) : null}
      {combined?.includesBase && <strong>Same swaps on play and draw</strong>}
      {base && !combined?.includesBase && (base.on_play || base.on_draw) && (
        <div className="coach-options">
          {choices.map((key) =>
            key === 'base' || key === 'both' || base[key] ? (
              <button
                className="sbg-btn"
                type="button"
                key={key}
                aria-pressed={key === selected}
                onClick={() => setPick({ id: review.id, key })}
              >
                {key === 'base' ? 'Common plan' : key === 'both' ? 'Play and draw' : key === 'on_play' ? 'On the play' : 'On the draw'}
              </button>
            ) : null,
          )}
          <span>Save the selected swaps as your plan. Balanced variants appear in the plan note.</span>
        </div>
      )}
      {check && <p className="so-notice">Check the list and quantities in Edit first before saving.</p>}
      {reply.summary ? (
        <p className="sbg-ai-summary">
          <b>{lead}</b>
          {rest ? ` ${rest}` : ''}
        </p>
      ) : null}
      {variant?.summary && variant.summary !== reply.summary && <p className="sbg-ai-summary">{variant.summary}</p>}
      {variant?.on_play_vs_draw && variant.on_play_vs_draw !== reply.on_play_vs_draw && (
        <p className="sbg-hint">{variant.on_play_vs_draw}</p>
      )}
      <div className="sbg-ai-cols">
        <Column direction="in" evidence={evidence} images={images} lines={reply.in} />
        <Column direction="out" evidence={evidence} images={images} lines={reply.out} />
      </div>
      <div className="sbg-ai-foot">
        <p className="sbg-ai-total">
          {evidence.decklist.main_count > 0 ? (
            <b className={after.balanced ? 'sbg-ai-ok' : 'sbg-ai-off'}>{after.total} cards after swaps</b>
          ) : null}
          {!after.balanced ? (
            <span className="sbg-hint">
              {' '}
              {reply.in_total} in, {reply.out_total} out: shown as the model gave it.
            </span>
          ) : null}
          {reply.on_play_vs_draw ? <span className="sbg-hint"> {reply.on_play_vs_draw}</span> : null}
        </p>
        {diff ? <p className="sbg-hint sbg-ai-diff">{diff}</p> : null}
        {reply.watch_for.length ? (
          <div className="sbg-ai-watch">
            <span className="sbg-ai-label">Watch for</span>
            {reply.watch_for.map((item, index) => (
              <p className="sbg-ai-watch-item" key={index}>
                {item.card ? <b>{item.card}</b> : null}
                {item.card && item.why ? ': ' : ''}
                {item.why}
              </p>
            ))}
          </div>
        ) : null}
        {reply.dropped?.length ? (
          <p className="sbg-hint sbg-ai-dropped">Left out of this suggestion: {reply.dropped.join('; ')}.</p>
        ) : null}
        {failure}
        {useError ? (
          <p className="sbg-error" role="alert">
            {useError}
          </p>
        ) : null}
        <div className="sbg-plan-actions">
          {already ? (
            <span className="sbg-in-plan" role="status">
              ✓ This is your plan
            </span>
          ) : (
            <button
              className="sbg-btn sbg-btn-primary"
              disabled={saving || empty || check}
              type="button"
              onClick={() => onUse(review, reply)}
            >
              {saving ? 'Saving…' : 'Use as my plan'}
            </button>
          )}
          <button className="sbg-btn" disabled={saving} type="button" onClick={() => onEdit(review, reply)}>
            Edit first
          </button>
          <SuggestButton ai={ai} label="Ask again" />
        </div>
        <p className="sbg-hint sbg-ai-fine">
          {already
            ? 'Saved as your plan: the overlay shows it between games.'
            : `Using it saves it as your plan${plan ? ', in place of the one saved now' : ''}; the overlay shows it between games.`}{' '}
          An opinion from {review.model} ({review.provider_label}), from your games: check it before you trust it.
        </p>
        {ai.notice ? (
          <p className="sbg-hint" role="status">
            {ai.notice}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/** "What is sent": exactly the text a click sends. */
export function WhatIsSent({ ai }: { ai: SideboardSuggestion }) {
  if (!ai.sent) return null;
  const sent = ai.sent;
  return (
    <DeckModal
      busy={false}
      className="so-sent-dialog"
      returnFocus={null}
      subtitle={
        <span className="so-fine">
          {ai.estimate ? sideboardPreviewText(ai.estimate, Boolean(ai.notes)) : 'Check for personal details before sending.'}
        </span>
      }
      title="What is sent"
      wide
      onClose={ai.closeSent}
    >
      {sent === 'loading' ? (
        <p role="status">Loading…</p>
      ) : 'error' in sent ? (
        <p className="so-error" role="alert">
          {sent.error}
        </p>
      ) : (
        <pre className="so-sent-text">{sent.text}</pre>
      )}
    </DeckModal>
  );
}
