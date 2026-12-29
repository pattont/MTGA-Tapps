import { LOW_SAMPLE, rateOf } from '../matchups';
import { cellRate, type GridRow } from '../opponentGrid';
import type { OverviewOpponent } from '../useMatchupOverview';
import { MatchupArt, RecentResults } from './MatchupGridTools';
import { ColorPips } from './ColorPips';

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

/** Green above 50%, red below; none at 50% or over too few games. */
function rateTone(row: GridRow): 'win' | 'loss' | null {
  const { rate } = rateOf(row.total.wins, row.total.losses);
  if (rate === null || rate === 50 || row.total.wins + row.total.losses < LOW_SAMPLE) {
    return null;
  }
  return rate > 50 ? 'win' : 'loss';
}

export function HighlightTile({
  label,
  row,
  toned,
  mana,
  href,
  opponent,
  total,
}: {
  label: string;
  row: GridRow;
  /** Best and Toughest tint the whole tile; Most faced only its rate. */
  toned: boolean;
  mana?: boolean;
  href: string | undefined;
  opponent?: OverviewOpponent;
  total?: number;
}) {
  const rate = cellRate(row.total);
  const tone = rateTone(row);
  const { wins, losses, games } = row.total;
  const decided = wins + losses;
  const record = `${wins}–${losses} in ${gamesText(games)}`;
  const classes = ['opponents-section-tile'];
  const recent = opponent?.recent.slice().reverse() ?? [];
  const share = total ? ((games / total) * 100).toFixed(1) + '% of field' : '';
  if (mana) classes.push('color-highlight');
  if (total) classes.push('grid-highlight');
  if (toned && tone) {
    classes.push(`opponents-section-tile-${tone}`);
  }
  const rateClasses = ['opponents-section-tile-rate'];
  if (tone) {
    rateClasses.push(`opponents-section-tile-rate-${tone}`);
  }
  if (rate?.low) {
    rateClasses.push('low-sample');
  }
  return (
    <a
      className={classes.join(' ')}
      aria-description={share ? [share, recent.length && 'Recent games, oldest first, ' + recent.join(', ')].filter(Boolean).join('. ') : undefined}
      href={href}
      aria-label={`${label}: ${row.label}, ${
        rate ? `${rate.text.replace(/[()]/g, '')} win rate, ${rate.low ? 'small sample, ' : ''}` : ''
      }${record}`}
    >
      {mana ? <span className="color-highlight-mana" aria-hidden="true">
        <ColorPips colors={row.colors} size={row.colors.length > 3 ? 31 : 37} />
      </span> : total && <MatchupArt card={opponent?.card} />}
      {total ? (
        <span className="grid-highlight-head">
          <span className="opponents-section-tile-label">{label}</span>
          <span>{share}</span>
        </span>
      ) : <span className="opponents-section-tile-label">{label}</span>}
      <span className="opponents-section-tile-name">
        {!mana && row.colors ? <ColorPips colors={row.colors} size={16} /> : null}
        <span className="opponents-section-tile-deck">{row.label}</span>
      </span>
      <span className="opponents-section-tile-stats">
        <span className={rateClasses.join(' ')}>{rate ? rate.text : '—'}</span>
        {decided > 0 ? (
          <span className="win-rate-track" aria-hidden="true">
            <span className="win-rate-fill" style={{ width: `${(100 * wins) / decided}%` }} />
          </span>
        ) : null}
        <span className="opponents-section-tile-record">{record}</span>
      </span>
      {total && opponent?.recent.length ? <RecentResults results={opponent.recent} /> : null}
    </a>
  );
}
