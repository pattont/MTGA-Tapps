import type { MatchGameRow, MatchSwaps } from '../api';
import { CardLink } from '../components/CardLink';
import { Section } from '../components/Section';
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
  const changes = later.map(g => (
    <div className="bo3-change" key={g.game_id}>
      <strong>
        Game {Number(g.game_number) - 1} → {g.game_number}
      </strong>
      <Swaps value={g.changes} />
    </div>
  ));
  return (
    <Section id="game-sideboard" title="Sideboard Decisions">
      <div className="bo3-boarding">{changes}</div>
    </Section>
  );
}
