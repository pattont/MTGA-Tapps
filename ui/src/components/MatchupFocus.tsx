import type { CSSProperties, ReactNode } from 'react';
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
import { LossesReviewSection } from '../ai/LossesReviewSection';
import { formatDate, outcomeLabel, outcomeShortLabel } from '../format';
import { LOW_SAMPLE, rateOf, type Rate } from '../matchups';
import { cellTint, SOURCE_LABELS } from '../opponentGrid';
import { makeRecentGameColumns } from '../recentGameColumns';
import { groupRecentGames } from '../matchRollup';
import { MatchRecordDetail } from './MatchRecordDetail';
import { BoardingSplit, MatchupInsights, PlanPreview, PlayedCard } from './MatchupInsights';
import { ColorPips } from './ColorPips';
import { DeckLink } from './DeckLink';
import { RateCell } from './RateCell';
import { ArtLayer } from './ArtLayer';
import { SideboardGuide } from './SideboardGuide';
import { SortableTable, type Column } from './SortableTable';
import { gameRouteHash, matchupRouteHash, type MatchupTab } from '../routes';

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
  /** This page's own address: a latest game's page and replay come back to it. */
  selfHash?: string;
  /** The tab shown; the tab row shows only with `tabHash`. */
  tab?: MatchupTab;
  /** Each tab's address (the page replaces its own with it). */
  tabHash?: (tab: MatchupTab) => string;
  /** The Sideboard guide's deck picker: writes the page's `deck=` filter. */
  onDeckChange?: (deck: string) => void;
}

/** Overview and Sideboard guide, as links that replace this page's address
 * (Back still leaves the page) and open in a new tab as they are. */
function MatchupTabs({ tab, tabHash }: { tab: MatchupTab; tabHash: (tab: MatchupTab) => string }) {
  const tabs: Array<[MatchupTab, string]> = [
    ['overview', 'Overview'],
    ['sideboard', 'Sideboard guide'],
  ];
  return (
    <nav className="matchup-tabs" aria-label="Matchup views">
      {tabs.map(([key, label]) => (
        <a
          key={key}
          href={tabHash(key)}
          className={tab === key ? 'matchup-tab matchup-tab-active' : 'matchup-tab'}
          aria-current={tab === key ? 'page' : undefined}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
              return;
            }
            event.preventDefault();
            if (tab !== key) {
              window.location.replace(tabHash(key));
            }
          }}
        >
          {label}
          {key === 'sideboard' ? <span className="badge badge-small matchup-tab-badge">Bo3</span> : null}
        </a>
      ))}
    </nav>
  );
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
  filters,
  renderNameAction,
}: {
  names: MatchupName[];
  filters: SnapshotFilters;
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
            <a className="matchup-focus-names-name" href={matchupRouteHash(entry.name, { filters })}>
              <ColorPips colors={entry.colors} />
              <span>{entry.name}</span>
            </a>
            <span className="matchup-focus-names-games">{gamesText(entry.games)}</span>
            {entry.wins != null && entry.losses != null && (
              <span className="matchup-variant-result">
                <span>{entry.wins}–{entry.losses}</span>
                <strong><RateCell rate={rateOf(entry.wins, entry.losses)} /></strong>
              </span>
            )}
            {renderNameAction ? renderNameAction(entry) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every queue but a ranked one, events included: "Casual", as Deck Manager's
 * record table and the Stream Kit deck stats call it (the API key stays `unranked`). */
const CASUAL_LABEL = 'Casual';
const CASUAL_TITLE = 'Casual (unranked queues and events)';

/** On the play / On the draw in the header, left of the overall rate: the rate with
 * its record beside it, over a win–loss bar like the overall rate's. */
function HeaderStat({ label, record, tone }: { label: string; record: WinLoss; tone: 'play' | 'draw' }) {
  const rate = rateOf(record.wins, record.losses);
  return (
    <div className={`matchup-focus-headstat matchup-focus-headstat-${tone}`}>
      <span className="matchup-focus-tile-label">{label}</span>
      {rate.rate === null ? (
        <span className="matchup-focus-tile-empty">No games</span>
      ) : (
        <>
          <span className="matchup-focus-headstat-line">
            <span className={`matchup-focus-headstat-rate${rateTone(rate)}`}>
              <RateCell rate={rate} />
            </span>
            <span className="matchup-focus-tile-record">
              {record.wins}–{record.losses}
            </span>
          </span>
          <RecordBar wins={record.wins} losses={record.losses} className="matchup-focus-headstat-bar" />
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

/**
 * A record card's figures: its label, the rate (bracketed under five decided
 * games, at a smaller size, not faint), "W–L in N games" and the win/loss bar.
 * No games: a dash over "No games", and no bar.
 */
function CardSummary({
  label,
  labelId,
  record,
  extra,
  title,
}: {
  label: string;
  labelId?: string;
  record: GameRecord;
  extra?: string;
  /** A tooltip on the label. */
  title?: string;
}) {
  const rate = rateOf(record.wins, record.losses);
  return (
    <div className="matchup-card-summary">
      <span id={labelId} className="matchup-focus-tile-label" title={title}>
        {label}
      </span>
      {record.games === 0 ? (
        <>
          <span className="matchup-card-rate matchup-card-dash" aria-hidden="true">
            —
          </span>
          <span className="matchup-focus-tile-empty">No games</span>
        </>
      ) : (
        <>
          <span className={`matchup-card-rate${rateTone(rate)}`}>
            <RateCell rate={rate} />
          </span>
          <span className="matchup-card-record">
            {record.wins}–{record.losses} in {gamesText(record.games)}
            {extra ? <span className="matchup-card-extra">{extra}</span> : null}
          </span>
          <RecordBar wins={record.wins} losses={record.losses} className="matchup-card-bar" />
        </>
      )}
    </div>
  );
}

function RecordCard({ label, record, title }: { label: string; record: GameRecord; title?: string }) {
  return (
    <div className="matchup-card">
      <CardSummary label={label} record={record} title={title} />
    </div>
  );
}

/** One Bo3 game number: its record first, the rate under it, tinted as the Opponents grid tints a cell. */
function GameCell({ label, record }: { label: string; record: GameRecord }) {
  if (record.games === 0) {
    return (
      <div className="matchup-game-cell matchup-game-cell-empty" title="No games">
        <span className="matchup-game-cell-label">{label}</span>
        <span className="matchup-game-cell-record" aria-hidden="true">
          —
        </span>
        <span className="visually-hidden">No games</span>
      </div>
    );
  }
  const tint = cellTint(record);
  const classes = ['matchup-game-cell'];
  if (tint.tone !== 'none') {
    classes.push(`tint-${tint.tone}`);
  }
  const style = tint.tone === 'none' ? undefined : ({ '--tint-strength': String(tint.strength) } as CSSProperties);
  return (
    <div className={classes.join(' ')} style={style}>
      <span className="matchup-game-cell-label">{label}</span>
      <span className="matchup-game-cell-record">
        {record.wins}–{record.losses}
      </span>
      <span className="matchup-game-cell-rate">
        <RateCell rate={rateOf(record.wins, record.losses)} />
      </span>
    </div>
  );
}

/** Best-of-3: its games' figures and match record, and games 1, 2 and 3 on the same card's right. */
function Bo3Card({ detail }: { detail: MatchupDetail }) {
  const headingId = useId();
  const empty = { games: 0, wins: 0, losses: 0 };
  const matches = detail.bo3_matches && detail.bo3_matches.matches > 0 ? matchText(detail.bo3_matches) : undefined;
  return (
    <section className="matchup-card matchup-card-bo3" aria-labelledby={headingId}>
      {/* The card is the container its body asks about, to drop the games under the summary. */}
      <div className="matchup-card-bo3-body">
        <CardSummary label="Best-of-3" labelId={headingId} record={detail.bo3 as GameRecord} extra={matches} />
        <BoardingSplit detail={detail} />
        <div className="matchup-game-strip" role="group" aria-label="Best-of-3 games by game number">
          <GameCell label="Game 1" record={detail.game1 ?? empty} />
          <GameCell label="Game 2" record={detail.game2 ?? empty} />
          <GameCell label="Game 3" record={detail.game3 ?? empty} />
        </div>
      </div>
    </section>
  );
}

/**
 * The record cards under the header, a 2×2 block: Ranked and Casual, then
 * Best-of-1 and Best-of-3, that row only with Bo3 games in view (and
 * Best-of-3 alone, full width, without Bo1 games).
 */
function RecordStrip({ detail }: { detail: MatchupDetail }) {
  const queues = Boolean(detail.ranked?.games && detail.unranked?.games);
  const bo3 = detail.bo3 && detail.bo3.games > 0;
  const bo1 = detail.bo1 && detail.bo1.games > 0;
  if (!queues && !bo3) {
    return null;
  }
  return (
    <div className="matchup-focus-strip">
      {queues ? (
        <div className="matchup-card-row">
          <RecordCard label="Ranked" record={detail.ranked as GameRecord} />
          <RecordCard label={CASUAL_LABEL} title={CASUAL_TITLE} record={detail.unranked as GameRecord} />
        </div>
      ) : null}
      {bo3 ? (
        <div className={bo1 ? 'matchup-card-row matchup-focus-formats' : 'matchup-card-row matchup-focus-formats matchup-focus-formats-bo3-only'}>
          {bo1 ? <RecordCard label="Best-of-1" record={detail.bo1 as GameRecord} /> : null}
          <Bo3Card detail={detail} />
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
        <p className="empty-state">{NO_CARDS_TEXT}</p>
      ) : (
        <ol className="matchup-focus-cards" aria-labelledby={headingId}>
          {detail.cards.map((card) => (
            <PlayedCard key={card.display_name} card={card} games={detail.games} />
          ))}
        </ol>
      )}
    </section>
  );
}

/** Sort memory for the latest games table, shared by every matchup page (SortableTable keys it by caption). */
const LATEST_CAPTION = 'Latest games against this opponent deck';

/**
 * The newest games in view as the Overview's Recent Games shows them (its
 * columns, from ``makeRecentGameColumns``). Each Bo3 expands to game and
 * replay links. A group adds each game's opponent deck name.
 */
function LatestGamesPanel({
  games,
  total,
  group,
  returnHash,
}: {
  games: MatchupRecentGame[];
  total: number;
  group: boolean;
  returnHash: string;
}) {
  const headingId = useId();
  const rows = useMemo(() => groupRecentGames(games), [games]);
  const columns = useMemo(() => {
    const list = makeRecentGameColumns({ returnHash, opponentDeck: group });
    return list.map((column) => {
      if (column.key !== 'outcome') return column;
      return {
        ...column,
        render: (row: (typeof rows)[number]) => (
          <>
            {column.render?.(row)}
            {row.sub_games && (
              <div className="mu-results">
                {row.sub_games.map((game) => (
                  <a key={game.game_id} data-result={game.outcome}
                    href={gameRouteHash(game.game_id, returnHash)}
                    aria-label={`${game.game_label} · ${outcomeLabel(game.outcome)}`}>
                    {outcomeShortLabel(game.outcome)}
                  </a>
                ))}
              </div>
            )}
          </>
        ),
      };
    });
  }, [returnHash, group]);
  if (games.length === 0) {
    return null;
  }
  return (
    <section className="matchup-focus-panel matchup-focus-latest" id="matchup-games" aria-labelledby={headingId}>
      <div className="matchup-focus-latest-head">
        <h4 id={headingId} className="matchup-focus-panel-title">
          Latest games
        </h4>
        {total > games.length ? (
          <span className="matchup-focus-latest-count">
            Latest {games.length} of {gamesText(total)}
          </span>
        ) : null}
      </div>
      <SortableTable
        fit
        caption={LATEST_CAPTION}
        columns={columns}
        getRowKey={(row) => row.match_row ? `match:${row.match_id}` : row.game_id}
        getSubRows={(row) => row.sub_games}
        renderDetailRow={(row) => row.match_row && row.match_wins != null ? <MatchRecordDetail row={row} /> : null}
        initialSort={{ key: 'started_at', direction: 'desc' }}
        pageSize={15}
        rows={rows}
      />
    </section>
  );
}

const NO_NAME_TEXT = 'This address names no opponent deck.';

function missingText(opponentDeck: string, deck?: string): string {
  if (!opponentDeck) return NO_NAME_TEXT;
  return deck
    ? `No constructed games with ${deck} against ${opponentDeck} in view.`
    : `No constructed games against ${opponentDeck} in view.`;
}

const NO_GAMES: WinLoss = { wins: 0, losses: 0 };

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
  backLabel = '← Back to Matchups',
  selfHash = backHref,
  tab = 'overview',
  tabHash,
  onDeckChange,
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
  const art = detail?.art?.image_url ? detail.art : null;
  const heading = opponentDeck.trim() ? opponentDeck : 'Opponent deck';
  // An older tracker sends no names: the one name asked for, with every game.
  const found: MatchupName[] = detail
    ? Array.isArray(detail.names)
      ? detail.names
      : [{ name: opponentDeck, games: detail.games }]
    : [];
  const several = found.length > 1;
  const colors = several && found.some((entry) => entry.colors !== detail?.colors) ? null : detail?.colors;
  // A group's source is its most played name's; it shows only for one name.
  const source = detail && !several ? detail.source : undefined;
  const sourceLabel = source ? SOURCE_LABELS[source] : undefined;
  const overall = detail ? rateOf(detail.wins, detail.losses) : null;
  const singleQueue = detail?.ranked && detail.unranked
    ? detail.ranked.games === detail.games ? 'Ranked' : detail.unranked.games === detail.games ? CASUAL_LABEL : null
    : null;
  const ownDecks = showOwnDecks && detail && Array.isArray(detail.decks) ? detail.decks : null;
  // Your deck has no games against it in view (a deck with only a sideboard
  // plan, picked on the guide): the header keeps its figures, empty.
  const emptyForDeck = shown.status === 'missing' && Boolean(filters.deck) && Boolean(opponentDeck.trim());

  return (
    <div className="matchup-focus">
      <div className="deck-detail-header matchup-page-header" id="matchup-summary">
        <a className="back-link" href={backHref}>
          {backLabel}
        </a>
        <div className={art ? 'matchup-focus-header matchup-focus-header-art' : 'matchup-focus-header'}>
          {art ? (
            // Best Deck's art layer (.best-deck-art): the card behind the header,
            // faded under the figures. The by-name address is tried when the
            // first fails; with neither the header stays plain.
            <ArtLayer
              className="best-deck-art matchup-focus-art"
              fallback={art.image_fallback_url}
              label={`Art of ${art.card_name}, the card this deck played against you most`}
              primary={art.image_url}
              role="img"
            />
          ) : null}
          <div className="matchup-focus-identity">
            <div className="matchup-focus-title">
              <p className="detail-eyebrow">{group ? 'Opponent archetype' : 'Opponent deck'}</p>
              <div className="matchup-focus-name-row">
                {colors && (
                  <span title="Matchup colors can include colors seen after sideboarding">
                    <ColorPips colors={colors} size={26} />
                  </span>
                )}
                <h2 className="matchup-focus-name">{heading}</h2>
                {renderNameAction && found.length === 1 ? renderNameAction(found[0]) : null}
              </div>
            </div>
            <p className="matchup-focus-meta">
              {singleQueue && <span title={singleQueue === CASUAL_LABEL ? CASUAL_TITLE : undefined}>{singleQueue}</span>}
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
              {filters.days && <span>Last {filters.days} {filters.days === 1 ? 'day' : 'days'}</span>}
              {filters.since && <span>From {formatDate(filters.since + 'T12:00:00')}</span>}
              {filters.until && <span>To {formatDate(filters.until + 'T12:00:00')}</span>}
              {detail?.last_faced ? <span>Last faced {formatDate(detail.last_faced)}</span> : null}
            </p>
          </div>
          {detail || emptyForDeck ? (
            <div className="matchup-focus-headstats">
              <HeaderStat label="On the play" record={detail?.play ?? NO_GAMES} tone="play" />
              <HeaderStat label="On the draw" record={detail?.draw ?? NO_GAMES} tone="draw" />
            </div>
          ) : null}
          {emptyForDeck ? (
            <div className="matchup-focus-summary">
              <span className="matchup-focus-rate" aria-hidden="true">
                —
              </span>
              <span className="matchup-focus-total">No games with this deck</span>
            </div>
          ) : null}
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

      {tabHash && opponentDeck.trim() ? <MatchupTabs tab={tab} tabHash={tabHash} /> : null}
      {tabHash && tab === 'sideboard' && opponentDeck.trim() ? (
        <SideboardGuide
          opponentDeck={opponentDeck}
          group={group}
          filters={filters}
          onDeckChange={(deck) => onDeckChange?.(deck)}
        />
      ) : (
        <>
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
      {shown.status === 'missing' ? (
        <p className="empty-state matchup-focus-missing">{missingText(opponentDeck.trim(), filters.deck)}</p>
      ) : null}

      {detail ? (
        <>
          {several ? <NamesPanel names={found} filters={filters} renderNameAction={renderNameAction} /> : null}
          <MatchupInsights detail={detail} />
          <RecordStrip detail={detail} />
          {filters.deck && tabHash && detail.plan_group && (
            <PlanPreview key={JSON.stringify([detail.plan_group, filters.deck])}
              group={detail.plan_group} deck={filters.deck} href={tabHash('sideboard')} />
          )}
          {/* Your decks beside the cards; without your decks (the filters name
              yours) the cards take the row, in two columns when it is wide. */}
          <div className={ownDecks ? 'matchup-focus-columns' : 'matchup-focus-columns matchup-focus-columns-single'}>
            {ownDecks ? <OwnDecksPanel opponentDeck={heading} rows={ownDecks} /> : null}
            <CardsPanel detail={detail} />
          </div>
          {filters.deck && tabHash ? (
            <LossesReviewSection filters={filters}
              key={`${filters.deck}\u0000${group ? 'group' : 'name'}\u0000${opponentDeck}`}
              deck={filters.deck}
              group={group ? opponentDeck : undefined}
              id="matchup-losses-review"
              opponentDeck={group ? undefined : opponentDeck}
              returnHash={selfHash}
            />
          ) : null}
          <LatestGamesPanel games={detail.recent} total={detail.games} group={group} returnHash={selfHash} />
        </>
      ) : null}
        </>
      )}
    </div>
  );
}
