import type { ReactNode } from 'react';
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from 'react';
import {
  fetchMatchupDetail,
  MatchupNotFoundError,
  snapshotQueryString,
  type MatchupDeckInfo,
  type MatchupDetail,
  type MatchupRecentGame,
  type MatchupRow,
  type SnapshotFilters,
  type WinLoss,
} from '../api';
import { formatDate, formatDateTime, outcomeLabel, outcomeShortLabel, outcomeTone } from '../format';
import { LOW_SAMPLE, rateOf, type Rate } from '../matchups';
import { SOURCE_LABELS } from '../opponentGrid';
import { gameRouteHash } from '../routes';
import { Badge } from './Badge';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { DeckLink } from './DeckLink';
import { RateCell } from './RateCell';
import { SortableTable, type Column } from './SortableTable';

export interface MatchupFocusProps {
  /** What the view is headed with: the name, or the group's name. */
  opponentDeck: string;
  /** The exact names the view covers (a group's); defaults to opponentDeck alone. */
  names?: string[];
  /** Pips and name tag before the request answers. */
  info?: MatchupDeckInfo;
  /** Omit on the deck page: no "Your decks against it" table. */
  ownDecks?: MatchupRow[];
  /** The page's filters; the deck page adds its deck. */
  filters: SnapshotFilters;
  onClose: () => void;
  /** Drawn beside the name (one name) or beside each of "Names in this group". */
  renderNameAction?: (name: string, games: number) => ReactNode;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; detail: MatchupDetail }
  | { status: 'error'; message: string }
  /** No game in view against the deck: onClose was called; only the way back shows. */
  | { status: 'closed' };

/** An answer, kept with the request it answers, so a newer request reads as loading. */
interface Answer {
  /** The names asked for, joined. */
  namesKey: string;
  /** The filters as a query string: equal filters in a new object are the same request. */
  filtersKey: string;
  state: LoadState;
}

interface OwnDeckLine {
  deckName: string;
  games: number;
  wins: number;
  losses: number;
  winRate: Rate;
}

const LOADING: LoadState = { status: 'loading' };
/** The card list needs this many games against the deck (the endpoint's floor). */
const CARDS_MIN_GAMES = 3;
const CARDS_WAIT_TEXT = `Shown after ${CARDS_MIN_GAMES} games against this deck.`;
const NO_CARDS_TEXT = 'No nonland cards seen yet.';

function gamesText(games: number): string {
  return `${games} ${games === 1 ? 'game' : 'games'}`;
}

/** Repeats a printed rate in colour: green above 50%, red below, none while faint. */
function rateTone(rate: Rate): string {
  if (rate.rate === null || rate.rate === 50 || rate.wins + rate.losses < LOW_SAMPLE) {
    return '';
  }
  return rate.rate > 50 ? ' matchup-focus-rate-win' : ' matchup-focus-rate-loss';
}

/** A win/loss bar; the number beside it is the rate. */
function RecordBar({ wins, losses, className }: { wins: number; losses: number; className: string }) {
  const decided = wins + losses;
  if (decided === 0) {
    return null;
  }
  return (
    <span className={`win-rate-track ${className}`} aria-hidden="true">
      <span className="win-rate-fill" style={{ width: `${(100 * wins) / decided}%` }} />
    </span>
  );
}

function NamesPanel({
  names,
  renderNameAction,
}: {
  names: { name: string; games: number }[];
  renderNameAction?: (name: string, games: number) => ReactNode;
}) {
  const headingId = useId();
  return (
    <section className="matchup-focus-names" aria-labelledby={headingId}>
      <h4 id={headingId} className="matchup-focus-panel-title">
        Names in this group
      </h4>
      <ul className="matchup-focus-names-list" aria-labelledby={headingId}>
        {names.map((entry) => (
          <li key={entry.name} className="matchup-focus-names-item">
            <span className="matchup-focus-names-name">{entry.name}</span>
            <span className="matchup-focus-names-games">{gamesText(entry.games)}</span>
            {renderNameAction ? renderNameAction(entry.name, entry.games) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function SplitTile({ label, record, tone }: { label: string; record: WinLoss; tone?: 'play' | 'draw' }) {
  const rate = rateOf(record.wins, record.losses);
  return (
    <div className={tone ? `matchup-focus-tile matchup-focus-tile-${tone}` : 'matchup-focus-tile'}>
      <span className="matchup-focus-tile-label">{label}</span>
      {rate.rate === null ? (
        <span className="matchup-focus-tile-empty">No games</span>
      ) : (
        <>
          <span className={`matchup-focus-tile-rate${rateTone(rate)}`}>
            <RateCell rate={rate} />
          </span>
          <span className="matchup-focus-tile-record">
            {record.wins}–{record.losses}
          </span>
        </>
      )}
    </div>
  );
}

const OWN_DECK_COLUMNS: Column<OwnDeckLine>[] = [
  { key: 'deckName', header: 'Your deck', render: (line) => <DeckLink deckName={line.deckName} /> },
  { key: 'games', header: 'Games', numeric: true },
  {
    key: 'wins',
    header: 'Record',
    numeric: true,
    render: (line) => (
      <span className="matchup-focus-record">
        <RecordBar wins={line.wins} losses={line.losses} className="matchup-focus-record-bar" />
        <span>
          {line.wins}–{line.losses}
        </span>
      </span>
    ),
    sortValue: (line) => line.wins - line.losses,
  },
  {
    key: 'winRate',
    header: 'Win rate',
    numeric: true,
    render: (line) => <RateCell rate={line.winRate} />,
    sortValue: (line) => line.winRate.rate,
  },
];

function OwnDecksPanel({ opponentDeck, rows }: { opponentDeck: string; rows: MatchupRow[] }) {
  const headingId = useId();
  const lines = useMemo(
    () =>
      rows.map(
        (row): OwnDeckLine => ({
          deckName: row.deck_name,
          games: row.games,
          wins: row.wins,
          losses: row.losses,
          winRate: rateOf(row.wins, row.losses),
        }),
      ),
    [rows],
  );
  return (
    <section className="matchup-focus-panel" aria-labelledby={headingId}>
      <h4 id={headingId} className="matchup-focus-panel-title">
        Your decks against it
      </h4>
      <SortableTable
        caption={`Your decks against ${opponentDeck}`}
        columns={OWN_DECK_COLUMNS}
        getRowKey={(line) => line.deckName}
        initialSort={{ key: 'games', direction: 'desc' }}
        pageSize={10}
        rows={lines}
      />
    </section>
  );
}

function CardsPanel({ detail }: { detail: MatchupDetail }) {
  const headingId = useId();
  return (
    <section className="matchup-focus-panel" aria-labelledby={headingId}>
      <h4 id={headingId} className="matchup-focus-panel-title">
        What they played against you
      </h4>
      {detail.cards.length === 0 ? (
        <p className="empty-state">{detail.games < CARDS_MIN_GAMES ? CARDS_WAIT_TEXT : NO_CARDS_TEXT}</p>
      ) : (
        <ol className="matchup-focus-cards" aria-labelledby={headingId}>
          {detail.cards.map((card) => (
            <li key={card.display_name} className="matchup-focus-card">
              <span className="matchup-focus-card-name">
                <CardLink cardName={card.display_name} />
                {card.type_category ? <span className="matchup-focus-card-type">{card.type_category}</span> : null}
              </span>
              <span className="opponent-grid-bar matchup-focus-card-bar" aria-hidden="true">
                <span
                  className="opponent-grid-bar-fill"
                  style={{ width: `${detail.games > 0 ? Math.min(100, (100 * card.games) / detail.games) : 0}%` }}
                />
              </span>
              <span className="matchup-focus-card-count">
                {card.games} of {gamesText(detail.games)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function TurnOrderBadge({ wentFirst }: { wentFirst: number | null }) {
  if (wentFirst !== 0 && wentFirst !== 1) {
    return null;
  }
  const onPlay = wentFirst === 1;
  return (
    <Badge tone={onPlay ? 'play' : 'drawside'} className="matchup-focus-turn-order" title={onPlay ? 'On the play' : 'On the draw'}>
      <span aria-hidden="true">{onPlay ? 'Play' : 'Draw'}</span>
      <span className="visually-hidden">{onPlay ? 'On the play' : 'On the draw'}</span>
    </Badge>
  );
}

function LatestGamesPanel({ games }: { games: MatchupRecentGame[] }) {
  const headingId = useId();
  if (games.length === 0) {
    return null;
  }
  return (
    <section className="matchup-focus-panel" aria-labelledby={headingId}>
      <h4 id={headingId} className="matchup-focus-panel-title">
        Latest games
      </h4>
      <ol className="matchup-focus-games" aria-labelledby={headingId}>
        {games.map((game) => (
          <li key={game.game_id}>
            <a className="matchup-focus-game" href={gameRouteHash(game.game_id)}>
              <Badge tone={outcomeTone(game.outcome)} className="matchup-focus-outcome" title={outcomeLabel(game.outcome)}>
                <span aria-hidden="true">{outcomeShortLabel(game.outcome)}</span>
                <span className="visually-hidden">{outcomeLabel(game.outcome)}</span>
              </Badge>
              <span className="matchup-focus-game-deck">{game.deck_name ?? 'Unknown deck'}</span>
              <TurnOrderBadge wentFirst={game.went_first} />
              {game.started_at ? <span className="matchup-focus-game-date">{formatDateTime(game.started_at)}</span> : null}
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * One opponent deck in place of the grid: its record, play/draw and Bo3
 * splits, your decks against it, the cards it played and its latest games.
 */
export function MatchupFocus({
  opponentDeck,
  names,
  info,
  ownDecks,
  filters,
  onClose,
  renderNameAction,
}: MatchupFocusProps) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const close = useEffectEvent(() => onClose());
  const asked = names && names.length > 0 ? names : [opponentDeck];
  const namesKey = asked.join('\u0000');
  const filtersKey = snapshotQueryString(filters);
  // Reads the newest names and filters; the effect below reruns only when their keys change.
  const request = useEffectEvent((signal: AbortSignal) => fetchMatchupDetail(asked, filters, signal));

  // The grid control that opened this view is gone; keep keyboard focus in the view.
  useEffect(() => {
    backRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (state: LoadState) => setAnswer({ namesKey, filtersKey, state });
    request(controller.signal).then(
      (detail) => {
        if (!controller.signal.aborted) {
          settle({ status: 'loaded', detail });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if (error instanceof MatchupNotFoundError) {
          settle({ status: 'closed' });
          close();
          return;
        }
        settle({ status: 'error', message: error instanceof Error ? error.message : 'Dashboard API failed' });
      },
    );
    return () => controller.abort();
  }, [namesKey, filtersKey]);

  const state = answer && answer.namesKey === namesKey && answer.filtersKey === filtersKey ? answer.state : LOADING;
  const detail = state.status === 'loaded' ? state.detail : null;
  const shownInfo = info?.opponent_deck === opponentDeck ? info : undefined;
  // An older tracker sends no names: the one name asked for, with every game.
  const found = detail ? (Array.isArray(detail.names) ? detail.names : [{ name: asked[0], games: detail.games }]) : [];
  const several = found.length > 1;
  const colors = detail ? detail.colors : shownInfo?.colors;
  // The answer's source is its most played name's; a group shows the row's shared one.
  const source = detail && !several ? detail.source : shownInfo?.source;
  const sourceLabel = source ? SOURCE_LABELS[source] : undefined;
  const overall = detail ? rateOf(detail.wins, detail.losses) : null;
  const hasBo3 = detail ? detail.g1.wins + detail.g1.losses + detail.later.wins + detail.later.losses > 0 : false;

  return (
    <div className="matchup-focus">
      <div className="matchup-focus-nav">
        <button ref={backRef} className="matchup-focus-back" type="button" onClick={onClose}>
          <span aria-hidden="true">←</span> All opponent decks
        </button>
        <span className="matchup-focus-chip">
          <span>vs {opponentDeck}</span>
          <button className="matchup-focus-chip-clear" type="button" aria-label="Clear" title="Clear" onClick={onClose}>
            <span aria-hidden="true">✕</span>
          </button>
        </span>
      </div>

      {state.status === 'closed' ? null : (
        <div className="matchup-focus-header">
          <div className="matchup-focus-identity">
            {colors ? <ColorPips colors={colors} size={18} /> : null}
            <div className="matchup-focus-title">
              <h3 className="matchup-focus-name">{opponentDeck}</h3>
              {renderNameAction && found.length === 1 ? renderNameAction(found[0].name, found[0].games) : null}
            </div>
            <p className="matchup-focus-meta">
              {sourceLabel ? (
                <span className={source === 'list' ? 'opponent-grid-source opponent-grid-source-list' : 'opponent-grid-source'}>
                  {sourceLabel}
                </span>
              ) : null}
              {detail?.last_faced ? <span>Last faced {formatDate(detail.last_faced)}</span> : null}
            </p>
          </div>
          {detail && overall ? (
            <div className="matchup-focus-summary">
              <span className={`matchup-focus-rate${rateTone(overall)}`}>
                <RateCell rate={overall} />
              </span>
              <span className="matchup-focus-total">
                {detail.wins}–{detail.losses} in {gamesText(detail.games)}
              </span>
              <RecordBar wins={detail.wins} losses={detail.losses} className="matchup-focus-bar" />
            </div>
          ) : null}
        </div>
      )}

      {state.status === 'loading' ? (
        <p className="matchup-focus-status" role="status">
          Loading…
        </p>
      ) : null}
      {state.status === 'error' ? (
        <p className="matchup-focus-status matchup-focus-error" role="alert">
          {state.message}
        </p>
      ) : null}

      {detail ? (
        <>
          {several ? <NamesPanel names={found} renderNameAction={renderNameAction} /> : null}
          <div className="matchup-focus-tiles">
            <SplitTile label="On the play" record={detail.play} tone="play" />
            <SplitTile label="On the draw" record={detail.draw} tone="draw" />
            {hasBo3 ? (
              <>
                <SplitTile label="Game 1" record={detail.g1} />
                <SplitTile label="Games 2–3" record={detail.later} />
              </>
            ) : null}
          </div>
          <div className="matchup-focus-columns">
            {ownDecks ? (
              <>
                <OwnDecksPanel opponentDeck={opponentDeck} rows={ownDecks} />
                <div className="matchup-focus-side">
                  <CardsPanel detail={detail} />
                  <LatestGamesPanel games={detail.recent} />
                </div>
              </>
            ) : (
              <>
                <CardsPanel detail={detail} />
                <LatestGamesPanel games={detail.recent} />
              </>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
