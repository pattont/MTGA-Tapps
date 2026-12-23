import { LiveBookmarks } from './LiveBookmarks';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchLiveStatus,
  reopenGameReview,
  type LiveEventRow,
  type LiveGameRow,
  type LiveNow,
  type LivePayload,
} from '../api';
import { formatDuration, outcomeLabel, outcomeShortLabel, outcomeTone, rankText, shortFormatLabel } from '../format';
import { Badge } from './Badge';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { DeckLink } from './DeckLink';
import { LiveLandMeter } from './LiveLandMeter';
import { LiveOpponentCards } from './LiveOpponentCards';
import { LiveTodayPanel } from './LiveTodayPanel';
import { deckGuessLine, matchScoreText } from '../liveScoreboard';
import { NO_GAMES_TEXT, todayGames } from '../liveToday';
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

function gameClock(startedAt: string | null, nowMs: number): string | null {
  if (!startedAt) {
    return null;
  }
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) {
    return null;
  }
  return formatDuration(Math.max(0, Math.floor((nowMs - started) / 1000)));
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

function Scoreboard({
  now,
  clockMs,
  waiting,
  previousOutcome = null,
  previousReason = null,
  previousGame = null,
  reviewGameId,
}: {
  now: LiveNow;
  clockMs: number;
  /** Game over: keep showing the final scoreboard, flagged as waiting. */
  waiting: boolean;
  /** Outcome of the finished game shown while waiting ('win' | 'loss' | 'draw'). */
  previousOutcome?: string | null;
  /** How that game ended (e.g. "Opponent conceded"). */
  previousReason?: string | null;
  /** The finished game's persisted row (absent for untracked games), for its replay link. */
  previousGame?: LiveGameRow | null;
  reviewGameId?: string;
}) {
  const isBrawl = now.player_commanders.length > 0 || now.opponent_commanders.length > 0;
  const clock = waiting ? null : gameClock(now.game_started_at, clockMs);
  // Time spent on the current turn, ticking off the same clock as the game
  // timer; resets whenever the tracker stamps a new turn_started_at.
  const turnTimer = waiting ? null : gameClock(now.turn_started_at ?? null, clockMs);
  const turnChip =
    now.turn_number && now.active_role
      ? `Turn ${now.turn_number} — ${now.active_role === 'player' ? 'You' : 'Opponent'}${
          turnTimer ? ` · ${turnTimer}` : ''
        }`
      : now.turn_number
        ? `Turn ${now.turn_number}${turnTimer ? ` · ${turnTimer}` : ''}`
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
        {waiting ? (
          <>
            <span
              className={`live-chip live-chip-previous${
                previousOutcome ? ` live-chip-previous-${previousOutcome}` : ''
              }`}
            >
              Previous Game{previousOutcome ? ` — ${outcomeLabel(previousOutcome)}` : ''}
              {previousReason ? ` · ${previousReason}` : ''}
            </span>
            {reviewGameId && reviewGameId === previousGame?.id ? (
              <ReviewGameButton key={reviewGameId} gameId={reviewGameId} />
            ) : null}
            {previousGame ? (
              <ReplayLink
                availability={previousGame.replay}
                gameId={previousGame.id}
                returnHash="#/live"
                variant="button"
              />
            ) : null}
          </>
        ) : (
          <span
            className={
              now.active_role === 'opponent' ? 'live-chip live-chip-turn live-chip-pulse' : 'live-chip live-chip-turn'
            }
          >
            {turnChip}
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
        {clock ? <span className="live-scoreboard-clock">{clock}</span> : null}
      </div>
    </div>
  );
}

/** A tiny teal "Play" / purple "Draw" pill after the deck name; nothing when unknown. */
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

function GamesList({ games, emptyText }: { games: LiveGameRow[]; emptyText: string }) {
  if (games.length === 0) {
    return <p className="empty-state">{emptyText}</p>;
  }
  return (
    <ol className="live-games">
      {games.map((game) => (
        <li key={game.id} className="live-game-item">
          <a className="live-game-row" href={gameRouteHash(game.id, '#/live')}>
            <Badge tone={outcomeTone(game.outcome)} className="live-game-outcome" title={outcomeLabel(game.outcome)}>
              <span aria-hidden="true">{outcomeShortLabel(game.outcome)}</span>
              <span className="visually-hidden">{outcomeLabel(game.outcome)}</span>
            </Badge>
            <span className="live-game-main">
              <span className="live-game-deck-line">
                <span className="live-game-deck">{game.deck_name ?? '(unknown deck)'}</span>
                <TurnOrderTag wentFirst={game.went_first} />
              </span>
              <span className="live-game-meta">
                {[
                  game.opponent_name ? `vs ${game.opponent_name}` : null,
                  game.total_turns ? `${game.total_turns} turns` : null,
                  game.duration_seconds ? formatDuration(game.duration_seconds) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="live-game-time">
              {game.started_at
                ? new Date(game.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                : ''}
            </span>
          </a>
          <ReplayLink availability={game.replay} gameId={game.id} returnHash="#/live" variant="icon" />
        </li>
      ))}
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
  const [following, setFollowing] = useState(true);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const seqRef = useRef(0);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const gameKeyRef = useRef<string | null>(null);
  const bookmarkEpoch = useRef(0);
  useEffect(() => onBookmarksChanged(() => { bookmarkEpoch.current += 1; }), []);

  const poll = useCallback(async () => {
    try {
      const epoch = bookmarkEpoch.current;
      const next = await fetchLiveStatus(seqRef.current);
      seqRef.current = next.seq;
      setPayload((previous) => {
        // A poll already in flight when a bookmark write completed may have
        // read its old list. Keep the current list until the next poll.
        if (epoch !== bookmarkEpoch.current && next.now && previous?.now?.game_id === next.now.game_id) {
          return { ...next, now: { ...next.now, bookmarks: previous.now.bookmarks } };
        }
        return next;
      });
      setError(null);
      // A new game clears the previous one — the finished game lives in the
      // rail's game list; the feed is the current game only.
      const gameKey = next.now?.game_id ?? null;
      const isNewGame = gameKey !== null && gameKey !== gameKeyRef.current;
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
      if (next.now?.in_game) {
        setLastGameNow(next.now);
      } else if (next.now) {
        // Game over: the frozen scoreboard keeps the last in-game snapshot,
        // but the endgame log lines land after that snapshot — fold in the
        // final life totals and the persisted deck colors as they arrive.
        const after = next.now;
        const tail = [...next.events]
          .reverse()
          .find((row) => row.player_life !== null || row.opponent_life !== null);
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
      if (isNewGame || next.events.length > 0) {
        setEvents((current) => {
          const base = isNewGame ? next.events : mergeEvents(current, next.events);
          if (base === current) {
            return current;
          }
          return base.length > MAX_FEED_ROWS ? base.slice(-MAX_FEED_ROWS) : base;
        });
      }
    } catch (exc: unknown) {
      setError(exc instanceof Error ? exc.message : 'Live feed unavailable');
    }
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    let cancelled = false;

    async function tick() {
      if (!cancelled && !document.hidden) {
        await poll();
      }
      if (!cancelled) {
        timer = window.setTimeout(() => void tick(), POLL_MS);
      }
    }

    void tick();
    return () => {
      cancelled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    };
  }, [poll]);

  // A ticking clock for the game timer without waiting on polls.
  useEffect(() => {
    const id = window.setInterval(() => setClockMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-follow the feed unless the user scrolled up.
  useEffect(() => {
    const feed = feedRef.current;
    if (feed && following) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [events, following]);

  const onFeedScroll = useCallback(() => {
    const feed = feedRef.current;
    if (!feed) {
      return;
    }
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    setFollowing(atBottom);
  }, []);

  const state = payload?.tracker.state ?? 'offline';
  const now = payload?.now ?? null;
  const lastGame = payload?.games[0] ?? null;
  // The game on the scoreboard: the live one, or between games the last one.
  const shownNow = state === 'live' && now?.in_game ? now : state !== 'offline' ? lastGameNow : null;
  // The finished game the feed is still showing (it persists the moment the
  // match ends) — drives the /game-style end-of-game banner under the feed.
  const endedGame =
    state !== 'offline' && now && !now.in_game && now.game_id
      ? (payload?.games.find((game) => game.id === now.game_id) ?? null)
      : null;

  return (
    <div className="live-layout">
      <div className="live-main">
        <section className="dashboard-section" id="live-scoreboard">
          {state === 'live' && now?.in_game ? (
            <Scoreboard clockMs={clockMs} now={now} waiting={false} />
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
              clockMs={clockMs}
              now={lastGameNow}
              waiting
              reviewGameId={payload?.review_game_id}
              previousOutcome={
                payload?.games.find((game) => game.id === lastGameNow.game_id)?.outcome ?? null
              }
              previousReason={
                payload?.games.find((game) => game.id === lastGameNow.game_id)?.outcome_reason ??
                null
              }
              previousGame={payload?.games.find((game) => game.id === lastGameNow.game_id) ?? null}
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
            {state !== 'offline' && !now?.in_game && events.length > 0 ? (
              <span className="live-chip live-chip-turn">
                <span aria-hidden="true" className="live-pulse-dot" /> Waiting for next match…
              </span>
            ) : null}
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
              {/* Same closing banner the /game timeline shows, once the
                  finished game has persisted. */}
              {endedGame && events.length > 0 ? (
                <div className={`timeline-end timeline-end-${endedGame.outcome ?? 'unknown'}`}>
                  <strong>
                    Game ended —{' '}
                    {endedGame.outcome === 'win'
                      ? 'You won'
                      : endedGame.outcome === 'loss'
                        ? 'You lost'
                        : endedGame.outcome === 'draw'
                          ? 'Draw'
                          : 'Result unknown'}
                  </strong>
                  {endedGame.outcome_reason ? <span>{endedGame.outcome_reason}</span> : null}
                  <span>
                    {endedGame.duration_seconds ? `${formatDuration(endedGame.duration_seconds)} · ` : ''}
                    {endedGame.total_turns ?? '?'} turns
                  </span>
                  <ReplayLink
                    availability={endedGame.replay}
                    gameId={endedGame.id}
                    returnHash="#/live"
                    variant="button"
                  />
                </div>
              ) : null}
            </div>
            {!following && events.length > 0 ? (
              <button
                className="live-jump"
                type="button"
                onClick={() => {
                  setFollowing(true);
                  const feed = feedRef.current;
                  if (feed) {
                    feed.scrollTop = feed.scrollHeight;
                  }
                }}
              >
                ↓ Jump to latest
              </button>
            ) : null}
          </div>
        </section>
      </div>

      <div className="live-rail" id="live-today">
        <LiveTodayPanel payload={payload} nowMs={clockMs} />
        {shownNow && (shownNow.opponent_seen?.length ?? 0) > 0 ? (
          <LiveOpponentCards cards={shownNow.opponent_seen ?? []} />
        ) : null}

        {/* The games the Today box counts. */}
        <section className="dashboard-section live-games-section">
          <div className="section-heading">
            <h3>Today's Games</h3>
            <a className="live-games-all" href={gamesRouteHash()}>
              All games →
            </a>
          </div>
          <GamesList games={todayGames(payload, clockMs)} emptyText={NO_GAMES_TEXT} />
        </section>
      </div>
    </div>
  );
}
