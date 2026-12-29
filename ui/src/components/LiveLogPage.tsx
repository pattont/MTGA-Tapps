import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  fetchLiveStatus,
  reopenGameReview,
  type LiveEventRow,
  type LiveGameRow,
  type LiveNow,
  type LivePayload,
} from '../api';
import { formatDuration, formatTurnDuration, outcomeLabel, outcomeShortLabel, outcomeTone, rankText, shortFormatLabel } from '../format';
import { Badge } from './Badge';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { DeckLink } from './DeckLink';
import { DrawStatusBadge } from './DrawStatusBadge';
import { useNow } from '../stream/useNow';
import { usePageVisible } from '../usePageVisible';
import { LiveBookmarks } from './LiveBookmarks';
import { LiveLandMeter } from './LiveLandMeter';
import { LiveOpponentCards } from './LiveOpponentCards';
import { LiveTodayPanel } from './LiveTodayPanel';
import { deckGuessLine, matchScoreText } from '../liveScoreboard';
import { groupTodayGames, NO_GAMES_TEXT, todayGames, todayMatchResult } from '../liveToday';
import { ReplayLink } from './ReplayLink';
import { TimelineList } from './TimelineList';
import { gameRouteHash, gamesRouteHash } from '../routes';
import { useCommanderArt } from '../commanderArt';
import { onBookmarksChanged } from '../bookmarksApi';

/* Half a second keeps the feed feeling immediate without meaningful cost:
   each poll is a tiny indexed delta read of local SQLite, and polling
   pauses entirely while the tab is hidden. Much lower than this buys
   nothing — Arena flushes its log in bursts anyway. */
const POLL_MS = 500;
const IDLE_POLL_MS = 2000;
// Keep the faster cadence while the last events, result and review action arrive.
const RESULT_GRACE_MS = 3000;
const MAX_FEED_ROWS = 600;

/** Merge a delta poll into the feed by row id. The server re-serves a short
    tail of already-sent rows so corrections patched in place after the fact
    (an "[ID: N]" target resolving to its card) replace the stale line.
    Returns `current` untouched when nothing changed, so React skips the
    re-render on quiet polls. */
function mergeEvents(current: LiveEventRow[], incoming: LiveEventRow[]): LiveEventRow[] {
  if (current.length === 0) {
    return incoming;
  }
  const lastId = current[current.length - 1].id;
  const byId = new Map(incoming.map((row) => [row.id, row]));
  let changed = false;
  const updated = current.map((row) => {
    const replacement = byId.get(row.id);
    if (replacement && replacement.text !== row.text) {
      changed = true;
      return replacement;
    }
    return row;
  });
  const appended = incoming.filter((row) => row.id > lastId);
  if (appended.length === 0 && !changed) {
    return current;
  }
  return [...(changed ? updated : current), ...appended];
}

/** Tick only this text, independently of the feed and card lists. */
function LiveClock({ startedAt, turn = false }: { startedAt: string; turn?: boolean }) {
  const visible = usePageVisible();
  const nowMs = useNow(visible);
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return null;
  const elapsed = Math.max(0, Math.floor((nowMs - started) / 1000));
  return (turn ? ' · ' : '') + formatTurnDuration(elapsed);
}

function recordText(wins: number, losses: number): string {
  return `${wins}–${losses}`;
}

/** Expected lands among the cards seen, from the submitted decklist. */
function expectedLands(now: LiveNow): number | null {
  if (!now.cards_seen || !now.deck_size || now.deck_lands == null) return null;
  if (now.deck_size <= 0) return null;
  return Math.round((now.cards_seen * now.deck_lands * 10) / now.deck_size) / 10;
}

function LifeReadout({ life, side }: { life: number | null; side: 'player' | 'opponent' }) {
  const previous = useRef<number | null>(null);
  const [pulse, setPulse] = useState<'up' | 'down' | null>(null);

  useEffect(() => {
    if (previous.current !== null && life !== null && life !== previous.current) {
      setPulse(life > previous.current ? 'up' : 'down');
      const timer = window.setTimeout(() => setPulse(null), 700);
      previous.current = life;
      return () => window.clearTimeout(timer);
    }
    previous.current = life;
    return undefined;
  }, [life]);

  return (
    <div className={`live-life live-life-${side}`}>
      <span className={pulse ? `live-life-value live-life-${pulse}` : 'live-life-value'}>
        {life ?? '—'}
      </span>
    </div>
  );
}

function CommanderCard({ name }: { name: string | null }) {
  const [failed, setFailed] = useState(false);
  const artUrl = useCommanderArt(name);
  if (!name) {
    return (
      <div aria-hidden="true" className="live-commander live-commander-hidden" title="Not revealed yet">
        <span>?</span>
      </div>
    );
  }
  return (
    <div className="live-commander">
      {failed ? (
        <div className="live-commander-hidden">
          <span>?</span>
        </div>
      ) : artUrl ? (
        <img alt={name} loading="lazy" src={artUrl} onError={() => setFailed(true)} />
      ) : null}
      {/* Full card name, linked to /card, with the usual hover preview. */}
      <CardLink cardName={name} className="live-commander-name" returnHash="#/live">
        {name}
      </CardLink>
    </div>
  );
}

function ReviewGameButton({ gameId }: { gameId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    setBusy(true);
    setError('');
    try {
      await reopenGameReview(gameId);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : 'Could not open the game review.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button className="live-chip live-review-button" type="button" disabled={busy} onClick={open}>
        {busy ? 'Opening…' : 'Review game'}
      </button>
      {error && <span className="live-error" role="alert">{error}</span>}
    </>
  );
}

function ResultBar({ game, reviewGameId }: { game: LiveGameRow; reviewGameId?: string }) {
  const details = [
    game.outcome_reason,
    game.total_turns != null && `${game.total_turns} ${game.total_turns === 1 ? 'turn' : 'turns'}`,
    game.duration_seconds != null && formatTurnDuration(game.duration_seconds),
  ].filter(Boolean).join(' · ');
  return (
    <div className={`live-scoreboard-meta live-result live-result-${outcomeTone(game.outcome)}`}>
      <strong>{outcomeLabel(game.outcome)}</strong>
      <span className="live-result-detail">{details}</span>
      <div className="live-result-actions">
        {reviewGameId === game.id && <ReviewGameButton key={game.id} gameId={game.id} />}
        <ReplayLink availability={game.replay} gameId={game.id} returnHash="#/live" variant="button" />
      </div>
    </div>
  );
}

function Scoreboard({
  now,
  waiting,
  previousGame,
  reviewGameId,
}: {
  now: LiveNow;
  waiting: boolean;
  /** The finished game's persisted row (absent for untracked games), for its replay link. */
  previousGame?: LiveGameRow | null;
  reviewGameId?: string;
}) {
  const isBrawl = now.player_commanders.length > 0 || now.opponent_commanders.length > 0;
  const turnChip = now.turn_number
    ? `Turn ${now.turn_number}${now.active_role ? ` — ${now.active_role === 'player' ? 'You' : 'Opponent'}` : ''}`
    : 'Starting up…';
  const expected = expectedLands(now);
  const matchScore = matchScoreText(now);
  const deckGuess = now.opponent_deck ? null : deckGuessLine(now);

  return (
    <div className="live-scoreboard">
      <div className="live-scoreboard-meta">
        {now.match_type === 'best_of_3' ? (
          <span className="live-chip">
            Game {now.game_number ?? 1} of 3
            {matchScore ? (
              <>
                {' · '}
                <strong>{matchScore}</strong>
              </>
            ) : null}
          </span>
        ) : null}
        {!waiting && (
          <span
            className={
              now.active_role === 'opponent' ? 'live-chip live-chip-turn live-chip-pulse' : 'live-chip live-chip-turn'
            }
          >
            {turnChip}
            {now.turn_number && now.turn_started_at ? <LiveClock startedAt={now.turn_started_at} turn /> : null}
          </span>
        )}
        <span className="live-chips-right">
          {now.rank ? <span className="live-chip live-chip-rank">{rankText(now.rank)}</span> : null}
          {now.format ? <span className="live-chip">{shortFormatLabel(now.format)}</span> : null}
          {waiting ? (
            <span className="live-chip live-chip-turn">
              <span aria-hidden="true" className="live-pulse-dot" /> Waiting for next match…
            </span>
          ) : null}
        </span>
      </div>

      {waiting && previousGame && <ResultBar game={previousGame} reviewGameId={reviewGameId} />}

      <div className="live-versus">
        <div className="live-side">
          <p className="live-side-name">{now.player_name ?? 'You'}</p>
          <p className="live-side-detail">
            {isBrawl || !now.deck_name ? null : <DeckLink deckName={now.deck_name} />}
            <ColorPips colors={now.player_colors} />
          </p>
          {now.deck_record ? (
            <p className="live-side-stat">
              {recordText(now.deck_record.wins, now.deck_record.losses)} with this deck (
              {now.deck_record.win_rate}%)
              {now.deck_record.today_wins + now.deck_record.today_losses > 0
                ? ` · ${recordText(now.deck_record.today_wins, now.deck_record.today_losses)} today`
                : ''}
            </p>
          ) : null}
          {now.player_lands != null ? (
            <p className="live-side-stat">
              {now.player_lands} {now.player_lands === 1 ? 'land' : 'lands'} played
            </p>
          ) : null}
          {now.draw_quality && now.draw_quality.total_cards_seen > 0 ? (
            <LiveLandMeter quality={now.draw_quality} />
          ) : now.lands_seen != null && now.cards_seen ? (
            // A tracker from before the land meter: the plain count.
            <p
              className={`live-side-stat${
                expected != null && Math.abs(now.lands_seen - expected) >= 2.5
                  ? ' live-side-stat-warn'
                  : ''
              }`}
            >
              {now.lands_seen} of {now.cards_seen} cards seen were lands
              {expected != null ? ` · expected ~${expected}` : ''}
              {now.ramped_lands ? ` (${now.ramped_lands} ramped)` : ''}
            </p>
          ) : null}
          {isBrawl ? (
            <div className="live-commanders">
              {(now.player_commanders.length > 0 ? now.player_commanders : [null]).map(
                (name, index) => (
                  <CommanderCard key={name ?? `p${index}`} name={name} />
                ),
              )}
            </div>
          ) : null}
          <LifeReadout life={now.player_life} side="player" />
        </div>

        <div aria-hidden="true" className="live-vs">
          vs
        </div>

        <div className="live-side live-side-opponent">
          <p className="live-side-name">{now.opponent_name ?? 'Opponent'}</p>
          {/* Opponent colors fill in the moment their cards reveal them. */}
          <p className="live-side-detail">
            {now.opponent_deck && <strong>{now.opponent_deck}</strong>}
            <ColorPips colors={now.opponent_colors} />
          </p>
          {now.head_to_head ? (
            <p className="live-side-stat">
              {recordText(now.head_to_head.wins, now.head_to_head.losses)} vs this player
            </p>
          ) : null}
          {now.color_record ? (
            <p className="live-side-stat">
              {recordText(now.color_record.wins, now.color_record.losses)} vs{' '}
              <strong>{now.color_record.label}</strong> decks
            </p>
          ) : null}
          {(now.commander_record ?? []).map((record) => (
            <p key={record.commander} className="live-side-stat">
              {recordText(record.wins, record.losses)} vs <strong>{record.commander}</strong>
            </p>
          ))}
          {deckGuess ? (
            <p className="live-side-stat">
              Looks like <strong>{deckGuess.name}</strong>
              {deckGuess.record ? ` · you're ${recordText(deckGuess.record.wins, deckGuess.record.losses)} vs it` : ''}
            </p>
          ) : null}
          {now.opponent_lands != null ? (
            <p className="live-side-stat">
              {now.opponent_lands} {now.opponent_lands === 1 ? 'land' : 'lands'} played
            </p>
          ) : null}
          {isBrawl ? (
            <div className="live-commanders">
              {(now.opponent_commanders.length > 0 ? now.opponent_commanders : [null]).map(
                (name, index) => (
                  <CommanderCard key={name ?? `o${index}`} name={name} />
                ),
              )}
            </div>
          ) : null}
          <LifeReadout life={now.opponent_life} side="opponent" />
        </div>
      </div>

      <div className="live-scoreboard-footer">
        <span className="live-scoreboard-badges">
          {now.on_play !== null ? (
            <Badge tone={now.on_play ? 'play' : 'drawside'}>{now.on_play ? 'Play' : 'Draw'}</Badge>
          ) : null}
          {now.mulligans != null ? (
            <Badge tone={now.mulligans ? 'mull' : 'win'}>
              {now.mulligans
                ? `${now.mulligans} mulligan${now.mulligans === 1 ? '' : 's'}`
                : 'No mulligans'}
            </Badge>
          ) : null}
          {now.deck_name && isBrawl ? (
            <span className="live-scoreboard-footnote">{now.deck_name}</span>
          ) : null}
        </span>
        {!waiting && now.game_started_at && (
          <span className="live-scoreboard-clock"><LiveClock startedAt={now.game_started_at} /></span>
        )}
      </div>
    </div>
  );
}

/** Turn order below the result, omitted when unknown. */
function TurnOrderTag({ wentFirst }: { wentFirst: number | null }) {
  if (wentFirst !== 0 && wentFirst !== 1) return null;
  const onPlay = wentFirst === 1;
  return (
    <Badge
      tone={onPlay ? 'play' : 'drawside'}
      className="live-game-turn-order"
      title={onPlay ? 'On the play' : 'On the draw'}
    >
      <span aria-hidden="true">{onPlay ? 'Play' : 'Draw'}</span>
      <span className="visually-hidden">{onPlay ? 'On the play' : 'On the draw'}</span>
    </Badge>
  );
}

function GameItem({ game, inMatch = false }: { game: LiveGameRow; inMatch?: boolean }) {
  return (
    <li className="live-game-item">
      <a className="live-game-row" href={gameRouteHash(game.id, '#/live')}>
        <span className="live-game-result">
          <Badge tone={outcomeTone(game.outcome)} className="live-game-outcome" title={outcomeLabel(game.outcome)}>
            <span aria-hidden="true">{outcomeShortLabel(game.outcome)}</span>
            <span className="visually-hidden">{outcomeLabel(game.outcome)}</span>
          </Badge>
          <TurnOrderTag wentFirst={game.went_first} />
        </span>
        <span className="live-game-main">
          <span className="live-game-deck-line">
            <span className="live-game-deck" title={game.deck_name ?? undefined}>{game.deck_name ?? '(unknown deck)'}</span>
            {(game.is_flood || game.is_screw) && <DrawStatusBadge row={game} />}
          </span>
          {game.opponent_deck && (
            <span className="live-game-matchup">
              <ColorPips colors={game.opponent_colors} size={13} />
              <span className="live-game-opponent" title={game.opponent_deck}>{game.opponent_deck}</span>
            </span>
          )}
          <span className="live-game-meta">
            {game.started_at && (
              <span className="live-game-time">
                {new Date(game.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </span>
            )}
            {[
              inMatch && game.game_number ? `Game ${game.game_number}` : null,
              !inMatch && game.opponent_name ? `vs ${game.opponent_name}` : null,
              game.total_turns ? `${game.total_turns} turns` : null,
              game.duration_seconds ? formatDuration(game.duration_seconds) : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </a>
      <ReplayLink availability={game.replay} gameId={game.id} returnHash="#/live" variant="icon" />
    </li>
  );
}

function GamesList({ games, emptyText }: { games: LiveGameRow[]; emptyText: string }) {
  if (games.length === 0) {
    return <p className="empty-state">{emptyText}</p>;
  }
  return (
    <ol className="live-games">
      {groupTodayGames(games).map(({ matchId, games: rows }) => {
        if (!matchId) return <GameItem key={rows[0].id} game={rows[0]} />;
        const opponent = rows.find(game => game.opponent_name)?.opponent_name;
        const result = todayMatchResult(rows);
        return (
          <li key={matchId} className="live-match">
            <h4>
              <span className="live-match-format">BO3</span>
              <span className="live-match-foe" title={opponent ? `vs ${opponent}` : undefined}>
                {opponent ? `vs ${opponent}` : 'Best of three'}
              </span>
              <Badge tone={outcomeTone(result.outcome)}>{result.text}</Badge>
            </h4>
            <ol>
              {rows.map(game => <GameItem key={game.id} game={game} inMatch />)}
            </ol>
          </li>
        );
      })}
    </ol>
  );
}

export function LiveLogPage() {
  const [payload, setPayload] = useState<LivePayload | null>(null);
  // The last in-game snapshot: kept on screen between games so players can
  // study the final board state while they queue.
  const [lastGameNow, setLastGameNow] = useState<LiveNow | null>(null);
  const [events, setEvents] = useState<LiveEventRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [dayClock, setDayClock] = useState(() => Date.now());
  const visible = usePageVisible();
  const lastSnapshot = useRef('');
  const fastUntil = useRef(0);
  const seqRef = useRef(0);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const gameKeyRef = useRef<string | null>(null);
  const bookmarkEpoch = useRef(0);
  useEffect(() => onBookmarksChanged(() => { bookmarkEpoch.current += 1; }), []);

  const poll = useCallback(async (signal: AbortSignal) => {
    try {
      const epoch = bookmarkEpoch.current;
      const next = await fetchLiveStatus(seqRef.current, signal);
      if (signal.aborted) return;
      const received = Date.now();
      if (next.tracker.state === 'live') fastUntil.current = received + RESULT_GRACE_MS;
      seqRef.current = next.seq;
      setError(null);
      // A new game clears the previous one — the finished game lives in the
      // rail's game list; the feed is the current game only.
      const gameKey = next.now?.game_id ?? null;
      const isNewGame = gameKey !== null && gameKey !== gameKeyRef.current;
      if (isNewGame) setPausedAt(null);
      if (gameKey !== null) {
        gameKeyRef.current = gameKey;
      } else if (gameKeyRef.current !== null && next.tracker.state !== 'offline') {
        // The server stopped serving a game entirely — a fresh tracker
        // session with nothing played yet. Drop the previous session's
        // feed and scoreboard instead of showing them forever.
        gameKeyRef.current = null;
        setLastGameNow(null);
        setEvents((current) => (current.length > 0 ? [] : current));
      }
      // The server repeats a short tail for corrections even when the sequence
      // doesn't advance. Merge it independently of the scoreboard snapshot.
      if (isNewGame || next.events.length > 0) {
        setEvents((current) => {
          const base = isNewGame ? next.events : mergeEvents(current, next.events);
          return base.length > MAX_FEED_ROWS ? base.slice(-MAX_FEED_ROWS) : base;
        });
      }
      const tail = next.now?.in_game ? null : [...next.events].reverse()
        .find(row => row.player_life !== null || row.opponent_life !== null);
      // Ignore heartbeat timestamps, but never skip a correction, a bookmark
      // response, or the midnight rollover just because the feed is quiet.
      const snapshot = JSON.stringify([
        next.tracker.state, next.tracker.session_id, next.now, next.today, next.games,
        next.review_game_id, tail?.player_life, tail?.opponent_life, epoch, new Date(received).toDateString(),
      ]);
      if (snapshot === lastSnapshot.current) return;
      lastSnapshot.current = snapshot;
      setDayClock(received);
      const staleBookmarks = epoch !== bookmarkEpoch.current;
      setPayload(previous => {
        if (staleBookmarks && next.now && previous?.now?.game_id === next.now.game_id) {
          return { ...next, now: { ...next.now, bookmarks: previous.now.bookmarks } };
        }
        return next;
      });
      if (next.now?.in_game) {
        setLastGameNow(next.now);
      } else if (next.now) {
        const after = next.now;
        setLastGameNow((previous) => {
          if (after.last_game_frozen) {
            // The server refreshes deck names, colors and records after review.
            // Keep any later life totals from the feed for this game alone.
            const same = previous?.game_id === after.game_id ? previous : null;
            return {
              ...after,
              player_life: tail?.player_life ?? same?.player_life ?? after.player_life,
              opponent_life: tail?.opponent_life ?? same?.opponent_life ?? after.opponent_life,
            };
          }
          if (!previous || (after.game_id !== null && after.game_id !== previous.game_id)) {
            return previous;
          }
          const merged = {
            ...previous,
            player_colors: previous.player_colors || after.player_colors,
            opponent_colors: previous.opponent_colors || after.opponent_colors,
            player_life: tail?.player_life ?? previous.player_life,
            opponent_life: tail?.opponent_life ?? previous.opponent_life,
          };
          return merged.player_colors === previous.player_colors &&
            merged.opponent_colors === previous.opponent_colors &&
            merged.player_life === previous.player_life &&
            merged.opponent_life === previous.opponent_life
            ? previous
            : merged;
        });
      }
    } catch (exc: unknown) {
      if (signal.aborted) return;
      setError(exc instanceof Error ? exc.message : 'Live feed unavailable');
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    let timer: number | undefined;
    const controller = new AbortController();
    async function tick() {
      await poll(controller.signal);
      if (!controller.signal.aborted) {
        timer = window.setTimeout(tick, Date.now() < fastUntil.current ? POLL_MS : IDLE_POLL_MS);
      }
    }
    void tick();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [poll, visible]);

  const state = payload?.tracker.state ?? 'offline';
  const now = payload?.now ?? null;
  const lastGame = payload?.games[0] ?? null;
  // The game on the scoreboard: the live one, or between games the last one.
  const shownNow = state === 'live' && now?.in_game ? now : state !== 'offline' ? lastGameNow : null;
  const endedGame =
    state !== 'offline' && now && !now.in_game && now.game_id
      ? (payload?.games.find((game) => game.id === now.game_id) ?? null)
      : null;

  const playing = state === 'live' && !!now?.in_game;
  const lastId = events.at(-1)?.id ?? 0;
  const unread = pausedAt === null ? 0 : events.filter(row => row.id > pausedAt && row.event_type !== 'turn').length;
  // The result can arrive one refresh after the final event and resize the feed.
  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (feed && pausedAt === null) feed.scrollTop = feed.scrollHeight;
  }, [events, pausedAt, playing, endedGame?.id]);

  const onFeedScroll = () => {
    const feed = feedRef.current;
    if (!feed) return;
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    setPausedAt(previous => atBottom ? null : previous ?? lastId);
  };

  return (
    <div className="live-layout">
      <div className="live-main">
        <section className="dashboard-section" id="live-scoreboard">
          {state === 'live' && now?.in_game ? (
            <Scoreboard now={now} waiting={false} />
          ) : state === 'offline' ? (
            <div className="live-waiting">
              <p className="live-waiting-title">Tracker is not running</p>
              <p className="live-waiting-detail">
                Start the Tapps Tracker app and this page goes live automatically — no refresh
                needed.
              </p>
            </div>
          ) : lastGameNow ? (
            // Between games: the previous game's final scoreboard stays up,
            // flagged as waiting, so a break doesn't blank the page.
            <Scoreboard
              now={lastGameNow}
              waiting
              reviewGameId={payload?.review_game_id}
              previousGame={endedGame}
            />
          ) : (
            <div className="live-waiting">
              <p className="live-waiting-title">
                <span aria-hidden="true" className="live-pulse-dot" /> Waiting for a match…
              </p>
              <p className="live-waiting-detail">
                {lastGame
                  ? `Last game: ${outcomeLabel(lastGame.outcome)} with ${lastGame.deck_name ?? 'your deck'}${lastGame.opponent_name ? ` vs ${lastGame.opponent_name}` : ''}.`
                  : 'Tracking is on. Queue into a game and the scoreboard lights up here.'}
              </p>
            </div>
          )}
          {error ? (
            <p className="state-panel error-state live-error" role="alert">
              {error}
            </p>
          ) : null}
        </section>

        <section className="dashboard-section live-feed-section" id="live-feed">
          <div className="section-heading">
            <h3>Live Feed</h3>
          </div>
          <div className="live-feed-wrap">
            {/* The exact same Timeline the /game page renders, live. */}
            <div className="live-feed" ref={feedRef} onScroll={onFeedScroll}>
              <TimelineList
                cardReturnHash="#/live"
                compactFilters
                rows={events}
                filterActions={now?.game_id && (now.live_bookmark || now.bookmarks !== undefined) ? (
                  <LiveBookmarks
                    key={now.game_id}
                    now={now}
                    replayAvailable={Boolean(endedGame?.replay && endedGame.replay.state !== 'unavailable')}
                  />
                ) : null}
                emptyState={events.length === 0 ? (
                  <p className="empty-state live-feed-empty">
                    {state === 'offline' ? (
                      'Start the tracker and game events stream here live.'
                    ) : now?.in_game ? (
                      // A match is loading (the scoreboard already shows both
                      // players) — don't claim to still be looking for one.
                      <>
                        <span aria-hidden="true" className="live-pulse-dot" /> Waiting for the match to
                        begin…
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true" className="live-pulse-dot" /> Waiting for a match…
                      </>
                    )}
                  </p>
                ) : undefined}
              />
              {endedGame && !shownNow && <ResultBar game={endedGame} reviewGameId={payload?.review_game_id} />}
            </div>
            {pausedAt !== null && events.length > 0 ? (
              <button
                className="live-jump"
                type="button"
                onClick={() => {
                  setPausedAt(null);
                  const feed = feedRef.current;
                  if (feed) {
                    feed.scrollTop = feed.scrollHeight;
                  }
                }}
              >
                ↓ Jump to latest{unread ? ` · ${unread} new` : ''}
              </button>
            ) : null}
          </div>
        </section>
      </div>

      <div className={playing ? 'live-rail is-playing' : 'live-rail'} id="live-today">
        <LiveTodayPanel key={playing ? `today-${now?.game_id}` : 'idle'} compact={playing} payload={payload} nowMs={dayClock} />
        {shownNow && (
          <LiveOpponentCards key={shownNow.game_id} now={shownNow} cards={shownNow.opponent_seen ?? []} />
        )}
        {/* The games the Today box counts. */}
        <section className="dashboard-section live-games-section">
          <div className="section-heading">
            <h3>Today's Games</h3>
            <a className="live-games-all" href={gamesRouteHash()}>
              All games →
            </a>
          </div>
          <GamesList games={todayGames(payload, dayClock)} emptyText={NO_GAMES_TEXT} />
        </section>
      </div>
    </div>
  );
}
