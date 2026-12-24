import type { GameDetail, MatchGameRow, MatchSwaps } from '../api';
import { CardLink } from '../components/CardLink';
import { formatTurnDuration } from '../format';
import { matchGameWord, matchResultText } from '../share/matchReport';
import type { ReviewLoss } from './reviewApi';
import './matchContext.css';

export function MatchResult({ match, current }: { match: NonNullable<ReviewLoss['match']>; current: number | null }) {
  const result = matchResultText(
    match.games.map((g) => g.outcome),
    match.result,
  );
  return (
    <div className="bo3-record" aria-label="Best-of-3">
      {match.games.map((g, i) => (
        <span
          key={i}
          className="bo3-mark"
          data-result={g.outcome}
          aria-current={current != null && g.number === current}
          title={`Game ${g.number ?? '?'} · ${matchGameWord(g.outcome)}`}
        >
          {g.outcome === 'win' ? 'W' : g.outcome === 'loss' ? 'L' : g.outcome === 'draw' ? 'D' : '–'}
        </span>
      ))}
      <b data-result={result.result}>{result.headline}</b>
      {result.note}
    </div>
  );
}

export function Swaps({ value, totals = false }: { value: MatchSwaps | null | undefined; totals?: boolean }) {
  if (!value) return <span>Deck comparison unavailable</span>;
  if (!value.in.length && !value.out.length) return <span>No changes</span>;
  return (
    <div className="bo3-swaps">
      {(['in', 'out'] as const).map(
        (side) =>
          value[side].length > 0 && (
            <div key={side}>
              <b>
                {side === 'in' ? 'In' : 'Out'}
                {totals && ` · ${value[side].reduce((total, card) => total + card.quantity, 0)}`}
              </b>
              {value[side].map((c) => (
                <span key={c.name} data-result={side === 'in' ? 'win' : 'loss'}>
                  {c.quantity}× <CardLink cardName={c.name} previewOnly />
                </span>
              ))}
            </div>
          ),
      )}
    </div>
  );
}

export function MatchChanges({ games }: { games: MatchGameRow[] }) {
  const later = games.filter((g) => g.game_number != null && g.game_number > 1 && g.changes !== undefined);
  if (!later.length) return null;
  return (
    <div className="bo3-boarding">
      <strong>Sideboard decisions</strong>
      {later.map((g) => (
        <div className="bo3-change" key={g.game_id}>
          <strong>
            Game {Number(g.game_number) - 1} → {g.game_number}
          </strong>
          <Swaps value={g.changes} />
        </div>
      ))}
    </div>
  );
}

export function MatchContext({
  detail,
  origin,
  select,
}: {
  detail: GameDetail;
  origin: string;
  select: (id: string) => void;
}) {
  const games = detail.match_games ?? [];
  if (detail.game.best_of !== 3 || !games.length) return null;
  const result = matchResultText(
    games.map((g) => g.outcome),
    detail.game.match_result,
  );
  return (
    <section className="bo3-context">
      <div className="bo3-title">
        <strong>
          Best-of-3 · <span data-result={result.result}>{result.headline}</span>
        </strong>
        {result.note}
        {origin !== detail.game.game_id && (
          <button className="review-link-button" type="button" onClick={() => select(origin)}>
            Return to Game {games.find((g) => g.game_id === origin)?.game_number} review
          </button>
        )}
      </div>
      <div className="bo3-games">
        {games.map((g) => (
          <button
            key={g.game_id}
            type="button"
            aria-pressed={detail.game.game_id === g.game_id}
            disabled={g.outcome !== 'win' && g.outcome !== 'loss'}
            onClick={() => select(g.game_id)}
          >
            <strong>
              Game {g.game_number ?? '?'} · <span data-result={g.outcome}>{matchGameWord(g.outcome)}</span>
            </strong>
            <span>
              {g.went_first == null ? 'Order unknown' : g.went_first ? 'On the play' : 'On the draw'} ·{' '}
              {g.total_turns ?? '–'} turns · {formatTurnDuration(g.duration_seconds)}
            </span>
            <span>
              Life {g.player_life ?? '–'} / {g.opponent_life ?? '–'}
              {g.mulligans != null ? ` · ${g.mulligans} mulligan${g.mulligans === 1 ? '' : 's'}` : ''}
            </span>
          </button>
        ))}
      </div>
      <MatchChanges games={games} />
    </section>
  );
}
