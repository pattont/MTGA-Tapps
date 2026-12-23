import { useEffect, useState } from 'react';
import type { AiSavedReview, AiSideboardReply, GameDetail } from '../api';
import { CardLink } from '../components/CardLink';
import { Swaps } from '../review/MatchContext';
import { replayState } from '../replayAvailability';
import { matchupRouteHash, replayRouteHash } from '../routes';
import {
  fetchSideboardEvidence,
  fetchSideboardPlan,
  saveSideboardPlan,
  type SideboardEvidence,
  type SideboardPlan,
} from '../sideboardApi';
import { needsEdit, planFromSuggestion, planMatches } from './sideboardSuggestion';

function CoachSwaps({ plan }: { plan: AiSideboardReply }) {
  return (
    <>
      {plan.summary && <p>{plan.summary}</p>}
      <div className="bo3-sides">
        {(['in', 'out'] as const).map((side) => (
          <div key={side}>
            <strong data-result={side === 'in' ? 'win' : 'loss'}>
              {side === 'in' ? 'In' : 'Out'} · {side === 'in' ? plan.in_total : plan.out_total}
            </strong>
            {plan[side].map((line) => (
              <div key={line.card}>
                {line.count}× <CardLink cardName={line.card} previewOnly />
                <small>{line.why}</small>
              </div>
            ))}
          </div>
        ))}
      </div>
      {Boolean(plan.dropped?.length) && <p className="so-error">Incomplete suggestion · {plan.dropped?.join(' · ')}</p>}
    </>
  );
}

function FuturePlan({
  review,
  deck,
  group,
  plan,
}: {
  review: AiSavedReview;
  deck: string;
  group: string;
  plan: AiSideboardReply;
}) {
  const [context, setContext] = useState<{ evidence: SideboardEvidence; saved: SideboardPlan | null } | null>(null);
  const [side, setSide] = useState<'on_play' | 'on_draw'>(plan.on_play ? 'on_play' : 'on_draw');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const picked = plan[side] ?? plan;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const evidence = await fetchSideboardEvidence({ group }, {}, deck, signal);
      const read = await fetchSideboardPlan(evidence.plan_group, deck, evidence.deck_id, signal);
      if (!read.ready) throw new Error();
      if (!signal.aborted) setContext({ evidence, saved: read.plan });
    }
    load().catch(() => {
      if (!signal.aborted) setError('Could not check your current plan. Open the guide to review it.');
    });
    return () => controller.abort();
  }, [deck, group]);
  const saved = context?.saved;
  const list = context?.evidence.decklist;
  const same = planMatches(saved ?? null, picked);
  const stale = !list?.digest || list.digest !== review.scope?.decklist_digest;
  const invalid = !list || !picked.in_total || needsEdit(picked, list, stale);
  async function save() {
    if (!context || !list || invalid) return;
    if (saved && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    try {
      const body = planFromSuggestion({ ...plan, in: picked.in, out: picked.out }, list, {
        deck,
        deckId: context.evidence.deck_id,
        opponent: context.evidence.plan_group,
        createdAt: review.created_at,
      });
      const next = await saveSideboardPlan({
        ...body,
        check_suggestion: true,
        expected_updated_at: saved?.updated_at ?? null,
        note: saved?.note || body.note,
      });
      setContext({ ...context, saved: next });
      setConfirm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the plan.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bo3-box">
      <h5>Next time against {group}</h5>
      <p className="so-fine">
        {deck} ·{' '}
        {review.scope?.history
          ? `${review.scope.games} games across all versions · ${review.scope.bo3_matches} finished ${review.scope.bo3_matches === 1 ? "match" : "matches"}`
          : 'Based on this match'}{' '}
        · {review.scope?.had_plan ? 'Compared with the plan at review time' : 'No plan at review time'}
      </p>
      {picked !== plan && <p>{plan.summary}</p>}
      {plan.on_play && plan.on_draw ? (
        <div role="group" aria-label="Suggested configuration" className="so-seg">
          {(['on_play', 'on_draw'] as const).map((s) => (
            <button
              type="button"
              disabled={busy}
              key={s}
              aria-pressed={s === side}
              onClick={() => {
                setSide(s);
                setConfirm(false);
              }}
            >
              {s === 'on_play' ? 'On the play' : 'On the draw'}
            </button>
          ))}
        </div>
      ) : (
        picked !== plan && <b>{side === 'on_play' ? 'On the play' : 'On the draw'}</b>
      )}
      <CoachSwaps plan={picked} />
      {context && (
        <>
          <strong>{saved ? 'Your current Sideboard Guide plan' : 'No saved plan for this matchup'}</strong>
          {saved && <Swaps value={{ in: saved.cards_in, out: saved.cards_out }} />}
          {stale ? (
            <p>The registered decklist changed. Review your current cards in the guide before saving.</p>
          ) : invalid ? (
            <p>Check the suggested swaps in the guide before saving.</p>
          ) : same ? (
            <p role="status">These swaps are saved in your Sideboard Guide.</p>
          ) : (
            <>
              <p className="so-fine">
                The overlay uses one plan for both sides. Saving applies the displayed swaps to {deck} against {group}.
                {saved?.note ? ' Your current note stays unchanged.' : ''}
              </p>
              <div className="bo3-buttons">
                <button
                  className="so-button so-button-ai"
                  disabled={busy || !!error}
                  type="button"
                  onClick={() => void save()}
                >
                  {busy
                    ? 'Saving…'
                    : confirm
                      ? 'Confirm replacement'
                      : saved
                        ? 'Replace saved swaps'
                        : 'Save to Sideboard Guide'}
                </button>
                {confirm && (
                  <button className="so-button" disabled={busy} type="button" onClick={() => setConfirm(false)}>
                    Cancel
                  </button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <a
        className="so-link"
        href={matchupRouteHash(group, { group: true, tab: 'sideboard', filters: { deck } })}
        target="_blank"
        rel="noreferrer"
      >
        Open Sideboard Guide ↗
      </a>
    </section>
  );
}

export function MatchAnswer({
  review,
  detail,
  returnHash,
  plans,
}: {
  review: AiSavedReview;
  detail: GameDetail;
  returnHash: string;
  plans: boolean;
}) {
  const reply = review.reply;
  const games = detail.match_games ?? [];
  return (
    <div className="bo3-answer">
      {review.question && (
        <p>
          <b>You asked</b> · {review.question}
        </p>
      )}
      {!reply ? (
        <p style={{ whiteSpace: 'pre-wrap' }}>{review.text}</p>
      ) : (
        <>
          <div className="bo3-box">
            <h5>Match assessment</h5>
            <p>{reply.verdict}</p>
            {reply.answer && <p>{reply.answer}</p>}
          </div>
          {reply.boarding?.map((board) => {
            const g = games.find((g) => g.game_number === board.game);
            return (
              <section key={board.game} className="bo3-box">
                <h5>
                  Into Game {board.game}
                  {g?.went_first == null ? '' : g.went_first ? ' · On the play' : ' · On the draw'}
                </h5>
                <strong>Your changes from Game 1</strong>
                <Swaps value={g?.from_first} />
                <p>{board.assessment}</p>
                <strong>Coach’s alternative from Game 1</strong>
                <CoachSwaps plan={board} />
              </section>
            );
          })}
          {reply.moments.length > 0 && <h5>Key decisions</h5>}
          {reply.moments.map((m, i) => {
            const game = games.find((g) => g.game_number === m.game);
            return (
              <div key={i} className="bo3-box">
                <div className="bo3-title">
                  <strong>
                    G{m.game} · Turn {m.turn} · {m.title}
                  </strong>
                  {game && replayState(game.replay) !== 'unavailable' && (
                    <a
                      className="so-replay-link replay-wide-only"
                      target="_blank"
                      rel="noreferrer"
                      href={replayRouteHash(game.game_id, { row: m.row_id, turn: m.turn, returnHash })}
                    >
                      ▶ Replay Game {m.game}, turn {m.turn}
                    </a>
                  )}
                </div>
                <p>
                  {m.assessment} · {m.what_happened}
                </p>
                <p>{m.advice}</p>
              </div>
            );
          })}
          {reply.takeaways.length > 0 && (
            <div>
              <h5>What to remember</h5>
              <ul>
                {reply.takeaways.map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </div>
          )}
          {plans &&
            reply.plan &&
            review.scope?.plan_group &&
            detail.opponent.matchup_group?.toLowerCase() !== review.scope.plan_group.toLowerCase() && (
              <p>The matchup name has changed since this review. Review the current matchup before saving a plan.</p>
            )}
          {plans &&
            reply.plan &&
            review.scope?.plan_group &&
            detail.opponent.matchup_group?.toLowerCase() === review.scope.plan_group.toLowerCase() &&
            detail.player.deck_name && (
              <FuturePlan
                review={review}
                deck={detail.player.deck_name}
                group={review.scope.plan_group}
                plan={reply.plan}
              />
            )}
          {(review.scope?.cut_text || reply.limits || !!reply.dropped?.length) && (
            <details className="coach-disclosure">
              <summary>Review notes</summary>
              {[review.scope?.cut_text, reply.limits, ...(reply.dropped ?? [])].filter(Boolean).map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
