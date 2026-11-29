import type { ReactNode } from 'react';
import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react';
import {
  fetchMatchupDetail,
  MatchupNotFoundError,
  snapshotQueryString,
  type GameRecord,
  type MatchupDetail,
  type MatchupName,
  type MatchupOwnDeck,
  type MatchupRecentGame,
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
  /** The exact name, or the group's name with `group`. */
  opponentDeck: string;
  /** An archetype group: the tracker resolves its names over the games in view. */
  group?: boolean;
  /** The page's filters (deck, format, days, since, until). */
  filters: SnapshotFilters;
  /** "Your decks against it"; left out when the filters already name your deck. */
  showOwnDecks?: boolean;
  /** Drawn beside the name (one name) or beside each of "Names in this group". */
  renderNameAction?: (entry: MatchupName) => ReactNode;
  /** A change reads the data again (after a rename). */
  reloadKey?: number;
  /** No game in view against it (or no name): the view shows its empty state. */
  onNotFound?: () => void;
  /** Where the header's back link goes. */
  backHref: string;
  backLabel?: string;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; detail: MatchupDetail }
  | { status: 'error'; message: string }
  /** No game in view against the deck, or no name: only the header and the way back show. */
  | { status: 'missing' };

/** An answer, kept with the request it answers, so a newer request reads as loading. */
interface Answer {
  /** The name asked for, and whether it is a group's, with the reload count. */
  targetKey: string;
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
  names: MatchupName[];
  renderNameAction?: (entry: MatchupName) => ReactNode;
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
            {renderNameAction ? renderNameAction(entry) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The unranked side's label: every queue but a ranked one, events included. */
const UNRANKED_LABEL = 'Unranked';

function SplitTile({
  label,
  record,
  tone,
  small = false,
}: {
  label: string;
  /** A record with `games` and none of them shows a dash over "No games", so tiles in a row stay aligned. */
  record: WinLoss | GameRecord;
  tone?: 'play' | 'draw';
  small?: boolean;
}) {
  const rate = rateOf(record.wins, record.losses);
  const classes = ['matchup-focus-tile'];
  if (tone) classes.push(`matchup-focus-tile-${tone}`);
  if (small) classes.push('matchup-focus-tile-small');
  const noGames = 'games' in record && record.games === 0;
  return (
    <div className={classes.join(' ')}>
      <span className="matchup-focus-tile-label">{label}</span>
      {noGames ? (
        <>
          <span className="matchup-focus-tile-rate matchup-focus-tile-dash" aria-hidden="true">
            —
          </span>
          <span className="matchup-focus-tile-empty">No games</span>
        </>
      ) : rate.rate === null ? (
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

function matchText(matches: { matches: number; wins: number; losses: number }): string {
  const counted = matches.wins + matches.losses;
  // A match level in view (1-1, unfinished) is a match but neither side's.
  return counted === matches.matches
    ? `${matches.wins}–${matches.losses} in matches`
    : `${matches.wins}–${matches.losses} in ${matches.matches} matches`;
}

/** Best-of-3 as one group: its games' rate and record, its match record, then games 1, 2 and 3. */
function Bo3Box({ detail }: { detail: MatchupDetail }) {
  const headingId = useId();
  const bo3 = detail.bo3 as GameRecord;
  const rate = rateOf(bo3.wins, bo3.losses);
  const empty = { games: 0, wins: 0, losses: 0 };
  return (
    <section className="matchup-focus-bo3" aria-labelledby={headingId}>
      <div className="matchup-focus-bo3-head">
        <span id={headingId} className="matchup-focus-tile-label">
          Best-of-3
        </span>
        <span className={`matchup-focus-tile-rate${rateTone(rate)}`}>
          {rate.rate === null ? '—' : <RateCell rate={rate} />}
        </span>
        <span className="matchup-focus-tile-record">
          {bo3.wins}–{bo3.losses} in {gamesText(bo3.games)}
        </span>
        {detail.bo3_matches && detail.bo3_matches.matches > 0 ? (
          <span className="matchup-focus-tile-record matchup-focus-bo3-matches">{matchText(detail.bo3_matches)}</span>
        ) : null}
      </div>
      <div className="matchup-focus-bo3-games" role="group" aria-label="Best-of-3 games by game number">
        <SplitTile label="Game 1" record={detail.game1 ?? empty} small />
        <SplitTile label="Game 2" record={detail.game2 ?? empty} small />
        <SplitTile label="Game 3" record={detail.game3 ?? empty} small />
      </div>
    </section>
  );
}

/**
 * The record strip: On the play / On the draw / Ranked / Unranked, then
 * Best-of-1 beside the Best-of-3 group, that row only with Bo3 games in view
 * (and Best-of-3 alone, full width, without Bo1 games).
 */
function RecordStrip({ detail }: { detail: MatchupDetail }) {
  const queues = detail.ranked && detail.unranked;
  const bo3 = detail.bo3 && detail.bo3.games > 0;
  const bo1 = detail.bo1 && detail.bo1.games > 0;
  return (
    <div className="matchup-focus-strip">
      <div className="matchup-focus-tiles">
        <SplitTile label="On the play" record={detail.play} tone="play" />
        <SplitTile label="On the draw" record={detail.draw} tone="draw" />
        {queues ? (
          <>
            <SplitTile label="Ranked" record={detail.ranked as GameRecord} />
            <SplitTile label={UNRANKED_LABEL} record={detail.unranked as GameRecord} />
          </>
        ) : null}
      </div>
      {bo3 ? (
        <div className={bo1 ? 'matchup-focus-formats' : 'matchup-focus-formats matchup-focus-formats-bo3-only'}>
          {bo1 ? <SplitTile label="Best-of-1" record={detail.bo1 as GameRecord} /> : null}
          <Bo3Box detail={detail} />
        </div>
      ) : null}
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

function OwnDecksPanel({ opponentDeck, rows }: { opponentDeck: string; rows: MatchupOwnDeck[] }) {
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

const NO_NAME_TEXT = 'This address names no opponent deck.';

function missingText(opponentDeck: string): string {
  return opponentDeck ? `No constructed games against ${opponentDeck} in view.` : NO_NAME_TEXT;
}

/**
 * One opponent deck's page body, headed by its name and the way back: its
 * record, play/draw and Bo3 splits, your decks against it, the cards it
 * played and its latest games. A group is read by its name: the tracker finds
 * its names over the games in view (`/api/matchup?group=`).
 */
export function MatchupFocus({
  opponentDeck,
  group = false,
  filters,
  showOwnDecks = true,
  renderNameAction,
  reloadKey = 0,
  onNotFound,
  backHref,
  backLabel = '← Back to Opponents',
}: MatchupFocusProps) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const notFound = useEffectEvent(() => onNotFound?.());
  const targetKey = `${group ? 'group' : 'name'}\u0000${opponentDeck}\u0000${reloadKey}`;
  const filtersKey = snapshotQueryString(filters);
  // Reads the newest name and filters; the effect below reruns only when their keys change.
  const request = useEffectEvent((signal: AbortSignal) =>
    fetchMatchupDetail(group ? { group: opponentDeck } : opponentDeck, filters, signal),
  );

  useEffect(() => {
    const settle = (state: LoadState) => setAnswer({ targetKey, filtersKey, state });
    if (!opponentDeck.trim()) {
      settle({ status: 'missing' });
      notFound();
      return;
    }
    const controller = new AbortController();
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
          settle({ status: 'missing' });
          notFound();
          return;
        }
        settle({ status: 'error', message: error instanceof Error ? error.message : 'Dashboard API failed' });
      },
    );
    return () => controller.abort();
  }, [opponentDeck, targetKey, filtersKey]);

  const current = answer && answer.targetKey === targetKey && answer.filtersKey === filtersKey ? answer : null;
  const state = current ? current.state : LOADING;
  // While a reload (after a rename) is under way, the last answer stays on screen.
  const shown = state.status === 'loading' && answer?.state.status === 'loaded' && answer.filtersKey === filtersKey ? answer.state : state;
  const detail = shown.status === 'loaded' ? shown.detail : null;
  const heading = opponentDeck.trim() ? opponentDeck : 'Opponent deck';
  // An older tracker sends no names: the one name asked for, with every game.
  const found: MatchupName[] = detail
    ? Array.isArray(detail.names)
      ? detail.names
      : [{ name: opponentDeck, games: detail.games }]
    : [];
  const several = found.length > 1;
  const colors = detail?.colors;
  // A group's source is its most played name's; it shows only for one name.
  const source = detail && !several ? detail.source : undefined;
  const sourceLabel = source ? SOURCE_LABELS[source] : undefined;
  const overall = detail ? rateOf(detail.wins, detail.losses) : null;
  const ownDecks = showOwnDecks && detail && Array.isArray(detail.decks) ? detail.decks : null;

  return (
    <div className="matchup-focus">
      <div className="deck-detail-header matchup-page-header" id="matchup-summary">
        <a className="back-link" href={backHref}>
          {backLabel}
        </a>
        <div className="matchup-focus-header">
          <div className="matchup-focus-identity">
            <div className="matchup-focus-title">
              <p className="detail-eyebrow">{group ? 'Opponent archetype' : 'Opponent deck'}</p>
              <div className="matchup-focus-name-row">
                {colors ? <ColorPips colors={colors} size={22} /> : null}
                <h2 className="matchup-focus-name">{heading}</h2>
                {renderNameAction && found.length === 1 ? renderNameAction(found[0]) : null}
              </div>
            </div>
            <p className="matchup-focus-meta">
              {sourceLabel ? (
                <span className={source === 'list' ? 'opponent-grid-source opponent-grid-source-list' : 'opponent-grid-source'}>
                  {sourceLabel}
                </span>
              ) : null}
              {filters.deck ? (
                <span>
                  With <DeckLink deckName={filters.deck} />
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
      </div>

      {shown.status === 'loading' ? (
        <p className="matchup-focus-status" role="status">
          Loading…
        </p>
      ) : null}
      {shown.status === 'error' ? (
        <p className="matchup-focus-status matchup-focus-error" role="alert">
          {shown.message}
        </p>
      ) : null}
      {shown.status === 'missing' ? <p className="empty-state matchup-focus-missing">{missingText(opponentDeck.trim())}</p> : null}

      {detail ? (
        <>
          {several ? <NamesPanel names={found} renderNameAction={renderNameAction} /> : null}
          <RecordStrip detail={detail} />
          <div className="matchup-focus-columns">
            {ownDecks ? (
              <>
                <OwnDecksPanel opponentDeck={heading} rows={ownDecks} />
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
