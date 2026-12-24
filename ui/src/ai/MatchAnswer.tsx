import { useEffect, useState } from 'react';
import type { AiSavedReview, AiSideboardReply, GameDetail } from '../api';
import { Badge } from '../components/Badge';
import { CardLink } from '../components/CardLink';
import { Swaps } from '../review/MatchContext';
import { combinedPlan } from './combinedPlan';
import { MatchDecisions } from './MatchDecisions';
import { reviewNotes } from './secondOpinion';
import { matchResultText } from '../share/matchReport';
import { matchupRouteHash } from '../routes';
import {
  fetchSideboardEvidence,
  fetchSideboardPlan,
  saveSideboardPlan,
  type SideboardEvidence,
  type SideboardPlan,
} from '../sideboardApi';
import { needsEdit, planFromSuggestion, planMatches } from './sideboardSuggestion';

function Explanation({ text }: { text: string }) {
  const sentences =
    text.length > 300 && typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text), (s) => s.segment)
      : [];
  return sentences.length >= 3 ? (
    <ul className="bo3-list">
      {sentences.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  ) : (
    <p>{text}</p>
  );
}

// Only the line prefixes from combinedPlan identify a side. Keep common
// advice and the plain text used by saved notes and exports intact.
function SwapReasons({ text }: { text: string }) {
  return text.split(/\n(?=(?:Play|Draw) — )/u).map((line, index) => {
    const prefix = /^(Play|Draw) — /u.exec(line);
    if (!prefix) return line;
    return (
      <span className="bo3-side-reason" key={index}>
        <Badge tone={prefix[1] === 'Play' ? 'play' : 'drawside'}>{prefix[1]}</Badge>
        <span>{line.slice(prefix[0].length)}</span>
      </span>
    );
  });
}

function CoachSwaps({ plan, shared = false }: { plan: AiSideboardReply; shared?: boolean }) {
  const lines = (side: 'in' | 'out') => plan[side].map((line) => ({ name: line.card, quantity: line.count }));
  const advice = [...new Set([plan.summary, plan.on_play_vs_draw].filter(Boolean))].join('\n');
  return (
    <>
      {!shared && plan.summary && <Explanation text={plan.summary} />}
      {!!(plan.in.length || plan.out.length) && <Swaps value={{ in: lines('in'), out: lines('out') }} totals />}
      {!shared && plan.on_play_vs_draw && plan.on_play_vs_draw !== plan.summary && <p>{plan.on_play_vs_draw}</p>}
      {((shared && advice) || [...plan.in, ...plan.out].some((line) => line.why)) && (
        <details className="coach-disclosure bo3-why">
          <summary>Why these swaps?</summary>
          {shared && advice && <p><SwapReasons text={advice} /></p>}
          <div className="bo3-sides">
            {(['in', 'out'] as const).map((side) => (
              <div key={side}>
                {plan[side]
                  .filter((line) => line.why)
                  .map((line) => (
                    <div key={line.card}>
                      <strong data-result={side === 'in' ? 'win' : 'loss'}>
                        {side === 'in' ? '+' : '−'}
                        {line.count} <CardLink cardName={line.card} previewOnly />
                      </strong>
                      <small>{line.why && <SwapReasons text={line.why} />}</small>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </details>
      )}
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
  const combined = combinedPlan(plan);
  const picked = combined?.shared ?? plan[side] ?? plan;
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
      <div className="bo3-meta">
        <span>{deck}</span>
        <span>
          {review.scope?.history
            ? `Matchup history · ${review.scope.bo3_matches} completed ${review.scope.bo3_matches === 1 ? 'match' : 'matches'} including this one`
            : 'Based on this match'}
        </span>
        {review.scope?.had_plan && <span>Compared with your plan at review time</span>}
      </div>
      {picked !== plan && plan.summary && plan.summary !== picked.summary && <Explanation text={plan.summary} />}
      {picked !== plan && plan.on_play_vs_draw && plan.on_play_vs_draw !== plan.summary && (
        <p>{plan.on_play_vs_draw}</p>
      )}
      {combined ? (
        <strong>Same swaps on play and draw</strong>
      ) : plan.on_play && plan.on_draw ? (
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
      <CoachSwaps key={side} plan={picked} shared={!!combined} />
      <div className="bo3-guide">
        {context && (
          <>
            {saved && !same && (
              <>
                <strong>Your saved swaps</strong>
                <Swaps value={{ in: saved.cards_in, out: saved.cards_out }} />
              </>
            )}
            {stale ? (
              <p>The registered decklist changed. Review your current cards in the guide before saving.</p>
            ) : invalid ? (
              <p>Check the suggested swaps in the guide before saving.</p>
            ) : same ? (
              <p role="status">These swaps are saved in your Sideboard Guide.</p>
            ) : (
              <>
                <p className="so-fine">
                  The overlay uses one plan for both sides. Saving applies the displayed swaps to {deck} against {group}
                  .{saved?.note ? ' Your current note stays unchanged.' : ''}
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
      </div>
    </section>
  );
}

export function MatchAnswer({
  review,
  detail,
  returnHash,
  onShowTurn,
  plans,
}: {
  review: AiSavedReview;
  detail: GameDetail;
  returnHash: string;
  onShowTurn: (turn: number) => void;
  plans: boolean;
}) {
  const reply = review.reply;
  const games = detail.match_games ?? [];
  const result = matchResultText(
    games.map((g) => g.outcome),
    detail.game.match_result,
  );
  const notes = reply && reviewNotes(reply);
  const remarks = [...new Set([review.scope?.cut_text, notes?.limits, ...(notes?.dropped ?? [])].filter(Boolean))];
  return (
    <div className="bo3-answer">
      {review.question && (
        <div className="so-question">
          <span className="so-asked">You asked</span>
          <span className="so-question-text">{review.question}</span>
        </div>
      )}
      {!reply ? (
        <p style={{ whiteSpace: 'pre-wrap' }}>{review.text}</p>
      ) : (
        <>
          <div className="bo3-overview">
            <section>
              <h5>
                Match assessment{' '}
                <span className="bo3-result" data-result={result.result}>
                  {result.headline}
                </span>
              </h5>
              {result.note && <p>{result.note}</p>}
              {reply.verdict && <p className="bo3-verdict">{reply.verdict}</p>}
              {reply.answer && reply.answer !== reply.verdict && <p>{reply.answer}</p>}
            </section>
            {reply.takeaways.length > 0 && (
              <section>
                <h5>What to remember</h5>
                <ul className="bo3-list">
                  {reply.takeaways.map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          {games.length > 0 && (reply.moments.length > 0 || !!reply.boarding?.length || games.some(g => g.changes)) && (
            <MatchDecisions
              detail={detail}
              reply={reply}
              returnHash={returnHash}
              onShowTurn={onShowTurn}
              boarding={(game) => {
                const board = reply.boarding?.find((b) => b.game === game.game_number);
                if (!game.game_number || game.game_number === 1 || (!board && !game.changes)) return null;
                const previous = game.changes ? game.game_number - 1 : 1;
                return (
                  <section className="bo3-box">
                    <h5>Sideboarding into Game {game.game_number}</h5>
                    <strong>Your changes from Game {previous}</strong>
                    <Swaps value={game.changes ?? game.from_first} totals />
                    {board?.keep && <strong>Coach agrees with your list for Game {game.game_number}</strong>}
                    {board?.assessment && !board.keep && !board.in.length && !board.out.length && (
                      <strong>Coach’s comments · No swaps verified</strong>
                    )}
                    {board?.assessment && <Explanation text={board.assessment} />}
                    {board && !board.keep && (
                      <>
                        {!!(board.in.length || board.out.length) && (
                          <strong>Coach’s alternative from Game 1</strong>
                        )}
                        <CoachSwaps plan={board} />
                      </>
                    )}
                  </section>
                );
              }}
            />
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
          {remarks.length > 0 && (
            <details className="coach-disclosure">
              <summary>Review notes</summary>
              {remarks.map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </details>
          )}
        </>
      )}
    </div>
  );
}
