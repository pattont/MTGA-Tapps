import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react';
import { memo, useCallback, useEffect, useState } from 'react';
import {
  fetchGameDetail,
  type GameShare,
  type GameDetail,
  type GameDrawnCardRow,
  type GameParticipant,
  type GamePlayedCardRow,
  type GameTimelineRow,
} from '../api';
import { fetchDeckRenames, fetchDeckTypes, resetGameDeckName, saveGameDeckName } from '../api';
import { DeckNameEditor } from './DeckNameEditor';
import { pageTitle } from '../branding';
import { formatDateTime, formatDuration, formatNumber } from '../format';
import { gameRouteHash, matchupRouteHash, parseGameRoute, replayRouteHash, type GameFocus } from '../routes';
import { useGameBookmarks } from '../useGameBookmarks';
import { useGameNote } from '../useGameNote';
import { YourTake } from './YourTake';
import { replayState } from '../replayAvailability';
import type { CardManaInfo } from '../manaCosts';
import { useGameMana } from '../useGameMana';
import { LazyShareDialog } from './LazyShareDialog';
import { shareExtrasOf } from './shareLauncher';
import { ReplayLink } from './ReplayLink';
import { ManaCost } from './ManaCost';
import { gameDraws } from '../gameDraws';
import { GameDrawBadge, GameInsights, GameMetrics } from './GameInsights';
import { GameCombat } from './GameCombat';
import { GameOpponentCards } from './GameOpponentCards';
import { CardLink } from './CardLink';
import { gameSideboarding, opponentDeckDisplay } from '../gameDeck';
import { GameSummary } from './GameSummary';
import { GameDeckStacks } from './GameDeckStacks';
import { MulliganHistory, OpeningHandCards } from './OpeningHandCards';
import { ColorPips } from './ColorPips';
import { CommanderVersus } from './CommanderPanel';
import { Section } from './Section';
import { LifeChart } from './LifeChart';
import { MetricCard } from './MetricCard';
import { SortableTable, type Column } from './SortableTable';
import { TimelineList } from './TimelineList';
import { timelineEnding } from '../timelineActions';
import { SecondOpinionSection } from '../ai/SecondOpinionSection';
import { TypeChip } from './TypeChip';

const DETAIL_REFRESH_MS = 20_000;

type LoadState =
  | { status: 'loading' }
  | { status: 'loaded'; detail: GameDetail; refreshError?: string }
  | { status: 'error'; message: string };

export { SHARE_EXTRAS_TIMEOUT_MS } from './shareLauncher';

/** The address without `?share=1`, once the dialog it asked for is open (as the replay drops `?export=`). */
function dropShareParam(): void {
  const [path, query = ''] = window.location.hash.split('?');
  const params = new URLSearchParams(query);
  if (!params.has('share')) return;
  params.delete('share');
  const rest = params.toString();
  try {
    window.history.replaceState(window.history.state, '', `${path}${rest ? `?${rest}` : ''}`);
  } catch {
    // History unavailable: a reload opens the dialog again, which is harmless.
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}


/** Card-table row enriched with its mana cost for the Mana column. */
type WithMana<T> = T & { mana: CardManaInfo | null; mana_cmc: number | null };

function manaColumn<T extends { mana: CardManaInfo | null; mana_cmc: number | null }>(): Column<T> {
  return {
    key: 'mana_cmc' as keyof T,
    header: 'Mana',
    render: (row) => <ManaCost info={row.mana} />,
    sortValue: (row) => row.mana_cmc,
  };
}

const drawnColumns: Column<WithMana<GameDrawnCardRow>>[] = [
  {
    key: 'turn_number',
    header: 'Turn',
    render: (row) => formatNumber(row.turn_number),
    sortValue: (row) => row.turn_number,
    numeric: true,
  },
  { key: 'draw_position', header: '#', numeric: true },
  {
    key: 'display_name',
    header: 'Card',
    render: (row) => <CardLink cardName={row.display_name} />,
    sortValue: (row) => row.display_name,
  },
  manaColumn(),
  {
    key: 'type_category',
    header: 'Type',
    render: (row) => <TypeChip type={row.type_category} />,
    sortValue: (row) => row.type_category,
  },
];

function formatTurnList(turns: number[] | undefined): string {
  if (!turns || turns.length === 0) {
    return '—';
  }
  return turns.map((turn) => `T${turn}`).join(', ');
}

const playedColumns: Column<WithMana<GamePlayedCardRow>>[] = [
  {
    key: 'turns_played',
    header: 'Turn(s)',
    render: (row) => formatTurnList(row.turns_played),
    sortValue: (row) =>
      row.turns_played && row.turns_played.length > 0 ? row.turns_played[0] : Number.POSITIVE_INFINITY,
    numeric: true,
  },
  {
    key: 'display_name',
    header: 'Card',
    render: (row) => <CardLink cardName={row.display_name} />,
    sortValue: (row) => row.display_name,
  },
  manaColumn(),
  {
    key: 'type_category',
    header: 'Type',
    render: (row) => <TypeChip type={row.type_category} />,
    sortValue: (row) => row.type_category,
  },
  { key: 'played_count', header: 'Played', numeric: true },
];

/** Where the Opponent Deck name came from: the hover note on the name. */
const DECK_LABEL_SOURCE_LINES: Record<string, string> = {
  list: 'Matches current meta decks',
  rule: 'From its signature cards',
  ai: 'Named by Deck AI',
  role: 'By its colors and cards',
  makeup: 'By its colors and cards',
  user: 'Named by you',
};

/** Opponent Deck: the server's shown name (a matched deck name or the
 * Deck AI name, else the colour label), where it came from, and the Deck AI
 * name when it differs. Manual corrections override the observed pips. An
 * older server sends no ``deck_label``: the AI name, else the colour label.
 * With ``onChanged``, a game the server says can be edited gets a pencil
 * beside the label that opens the name editor in the card. */
export function OpponentDeckTypeCard({
  opponent,
  gameId,
  rawFormat,
  onChanged,
}: {
  opponent: GameParticipant;
  gameId?: string;
  /** The game's raw match format: the editor suggests its deck types. */
  rawFormat?: string | null;
  /** After a save or reset: the page fetches the game again. */
  onChanged?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [types, setTypes] = useState<string[]>([]);
  const [usedTypes, setUsedTypes] = useState<string[]>([]);
  const editable = opponent.deck_name_editable === true && !!gameId && !!onChanged;
  const { colors, colorLabel, archetype, label } = opponentDeckDisplay(opponent);

  // The suggestions load as the editor opens; without them it still takes typed text.
  useEffect(() => {
    if (!editing) {
      return;
    }
    const controller = new AbortController();
    fetchDeckTypes(rawFormat, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setTypes(loaded);
      },
      () => undefined,
    );
    fetchDeckRenames(undefined, controller.signal).then(
      (body) => {
        if (!controller.signal.aborted) setUsedTypes(body.used_types);
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [editing, rawFormat]);

  if (editing && editable && gameId && onChanged) {
    return (
      <article className="deck-name-edit-card" aria-label="Opponent Deck">
        <span className="deck-name-edit-card-label">Opponent Deck</span>
        <DeckNameEditor
          colors={colors ?? ''}
          type={opponent.deck_label_type ?? ''}
          types={types}
          usedTypes={usedTypes}
          saveLabel="Save"
          onSave={async (colors, type) => {
            await saveGameDeckName(gameId, colors, type);
            setEditing(false);
            onChanged();
          }}
          onCancel={() => setEditing(false)}
          onReset={
            opponent.deck_label_source === 'user'
              ? async () => {
                  await resetGameDeckName(gameId);
                  setEditing(false);
                  onChanged();
                }
              : undefined
          }
        />
      </article>
    );
  }

  // A game the matchup page counts links to it, by the exact name.
  const matchupName = opponent.matchup_name?.trim() ? opponent.matchup_name : null;
  const renamedFrom = opponent.deck_label_renamed_from?.trim() ? opponent.deck_label_renamed_from : null;
  const sourceLine =
    opponent.deck_label_source === 'renamed'
      ? renamedFrom
        ? `Renamed from ${renamedFrom}`
        : 'Renamed'
      : opponent.deck_label_source
        ? DECK_LABEL_SOURCE_LINES[opponent.deck_label_source]
        : undefined;
  const aiName = archetype && archetype !== label ? archetype : null;
  // Where the name came from is a hover note (and read out), not a line of
  // the card: the card stays as short as the ones beside it.
  const hint = [sourceLine, aiName ? `Deck AI: ${aiName}` : null].filter(Boolean).join(' · ');
  const name = matchupName ? (
    <a
      className="deck-link"
      href={matchupRouteHash(matchupName)}
      title={`${hint ? `${hint}. ` : ''}Your record against ${matchupName}`}
    >
      {label ?? matchupName}
    </a>
  ) : (
    label
  );
  const shown = colors ? (
    <span className="color-combo deck-type-name" title={[colorLabel, hint].filter(Boolean).join(' · ') || undefined}>
      <ColorPips colors={colors} size={20} />
      {name}
    </span>
  ) : (
    <span title={hint || undefined}>{name ?? 'Unknown'}</span>
  );
  const value = (
    <>
      {shown}
      {sourceLine ? <span className="visually-hidden">{sourceLine}</span> : null}
      {aiName ? <span className="visually-hidden">Deck AI: {aiName}</span> : null}
    </>
  );
  const change = editable ? (
    <button
      type="button"
      className="deck-name-change deck-name-change-icon"
      aria-label="Change the opponent deck name"
      title="Change the opponent deck name for this match"
      onClick={() => setEditing(true)}
    >
      <Pencil aria-hidden="true" />
    </button>
  ) : null;
  // No icon on the right: the pips are this card's picture, and the name gets
  // the width (most names then fit on one line).
  return <MetricCard label="Opponent Deck" labelAction={change} value={value} />;
}

// Loading mana costs, editing notes and opening Share leave the event list unchanged.
const GameTimeline = memo(TimelineList);

export function GameDetailPage({
  gameId,
  backHref = '#overview',
  focusId,
  focusTurn,
  openShare = false,
}: {
  gameId: string;
  backHref?: string;
  focusId?: GameFocus | null;
  focusTurn?: number;
  /** `?share=1`: open with the Share dialog showing. */
  openShare?: boolean;
}) {
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  // Bumped after the opponent deck name is changed: the game is fetched again.
  const [reloadToken, setReloadToken] = useState(0);
  // The note: saved on its own (blur, before asking the AI Coach, on leaving).
  const timelineReturnHash = gameRouteHash(gameId, backHref, 'game-timeline');
  const timelineReplayHref = useCallback(
    (row: GameTimelineRow) => typeof row.id === 'number'
      ? replayRouteHash(gameId, { row: row.id, returnHash: timelineReturnHash })
      : null,
    [gameId, timelineReturnHash],
  );
  const notes = useGameNote(gameId);
  const loadNotes = notes.load;
  // The note as last saved here: the payload catches up on its next refresh.
  const savedNote = notes.savedNote;
  // The share extras are asked for as the dialog opens (an event, or ?share=1), never while rendering it.
  const [shareExtras, setShareExtras] = useState<Promise<GameShare | null> | null>(() => (openShare ? shareExtrasOf(gameId) : null));
  const [shareOpener, setShareOpener] = useState<HTMLElement | null>(null);
  // Busy from the click until the dialog is on screen (its chunk and extras load first).
  const [shareReady, setShareReady] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const [shareAttempt, setShareAttempt] = useState(0);
  // The game's replay bookmarks (Review): read once, kept current by Remove.
  const bookmarks = useGameBookmarks(gameId);
  // Whether the AI Coach appears above Review determines the section title.
  const [secondOpinionShown, setSecondOpinionShown] = useState(false);
  const markShareReady = useCallback(() => setShareReady(true), []);
  const openShareDialog = (opener: HTMLElement | null) => {
    setShareOpener(opener);
    setShareFailed(false);
    setShareReady(false);
    setShareAttempt((n) => n + 1);
    setShareExtras(shareExtrasOf(gameId));
    dropShareParam();
  };
  // `?share=1` on arrival is consumed at once; arriving at it again from this page opens the dialog.
  useEffect(() => {
    if (openShare) dropShareParam();
    const onHash = () => {
      const route = parseGameRoute(window.location.hash);
      if (route?.share && route.id === gameId) openShareDialog(null);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // openShareDialog only sets state and reads gameId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);
  // Keyed by game so navigating to another game resets to the first page
  // without needing an effect.
  // The AI Coach's "Show in timeline": the Timeline scrolls to the turn and highlights it.
  const [timelineTurn, setTimelineTurn] = useState<{ turn: number; token: number } | null>(
    focusTurn ? { turn: focusTurn, token: 0 } : null,
  );
  const showTimelineTurn = useCallback(
    (turn: number) => setTimelineTurn((current) => ({ turn, token: (current?.token ?? 0) + 1 })),
    [],
  );
  const [drawTurnPageState, setDrawTurnPageState] = useState({ gameId, page: 0 });
  const drawTurnPage = drawTurnPageState.gameId === gameId ? drawTurnPageState.page : 0;
  const setDrawTurnPage = (page: number) => setDrawTurnPageState({ gameId, page });

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [gameId]);

  useEffect(() => {
    if (loadState.status === 'loaded') {
      document.title = pageTitle(`Game ${formatDateTime(loadState.detail.game.started_at)}`);
    }
  }, [loadState]);

  useEffect(() => {
    if (loadState.status === 'loaded' && focusId && !focusTurn) {
      document.getElementById(focusId)?.scrollIntoView?.({ block: 'start' });
    }
  }, [focusId, focusTurn, loadState.status]);

  useEffect(() => {
    let ignore = false;
    let activeController: AbortController | null = null;

    async function loadDetail() {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      try {
        const detail = await fetchGameDetail(gameId, controller.signal);
        if (!ignore) {
          setLoadState({ status: 'loaded', detail });
          // Only the first load fills the fields; later refreshes leave what is typed.
          loadNotes(detail.annotation?.note ?? '');
        }
      } catch (error: unknown) {
        if (!ignore && !isAbortError(error)) {
          const message = error instanceof Error ? error.message : 'Dashboard API failed';
          setLoadState((current) =>
            current.status === 'loaded'
              ? { ...current, refreshError: message }
              : { status: 'error', message },
          );
        }
      }
    }

    void loadDetail();
    const refreshId = window.setInterval(() => {
      if (!document.hidden) {
        void loadDetail();
      }
    }, DETAIL_REFRESH_MS);

    return () => {
      ignore = true;
      activeController?.abort();
      window.clearInterval(refreshId);
    };
  }, [gameId, reloadToken, loadNotes]);

  const manaCosts = useGameMana(loadState.status === 'loaded' ? loadState.detail : null);

  if (loadState.status === 'loading') {
    return (
      <p className="state-panel" role="status" aria-busy="true">
        Loading game details...
      </p>
    );
  }
  if (loadState.status === 'error') {
    return (
      <div className="state-panel error-state" role="alert">
        <p>{loadState.message}</p>
        <a className="back-link" href={backHref}>
          ← Back to dashboard
        </a>
      </div>
    );
  }

  const { detail, refreshError } = loadState;
  const draws = gameDraws(detail);
  const ending = timelineEnding(detail.game.outcome_reason, detail.game.outcome);
  // Enrich card-table rows with their cost for the Mana column.
  function withMana<T extends { display_name: string }>(rows: T[]): WithMana<T>[] {
    return rows.map((row) => {
      const mana = manaCosts.get(row.display_name) ?? null;
      return { ...row, mana, mana_cmc: mana ? mana.cmc : null };
    });
  }
  const mulliganHands = detail.mulligan_hands ?? [];

  const drawsByTurnMap = new Map<number, { lands: number; nonlands: number }>();
  for (const row of detail.drawn) {
    if (row.turn_number === null || row.turn_number === undefined) {
      continue;
    }
    const bucket = drawsByTurnMap.get(row.turn_number) ?? { lands: 0, nonlands: 0 };
    if ((row.type_category ?? '').toLowerCase() === 'land' || row.display_name.endsWith('(Land)')) {
      bucket.lands += 1;
    } else {
      bucket.nonlands += 1;
    }
    drawsByTurnMap.set(row.turn_number, bucket);
  }
  const drawsByTurn = Array.from(drawsByTurnMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([turn, counts]) => ({ turn, ...counts }));
  // Long games (hello, Brawl) page the draws-by-turn strip and table together,
  // ten turns at a time.
  const DRAW_TURNS_PER_PAGE = 10;
  const drawTurnPageCount = Math.max(1, Math.ceil(drawsByTurn.length / DRAW_TURNS_PER_PAGE));
  const activeDrawTurnPage = Math.min(drawTurnPage, drawTurnPageCount - 1);
  const drawTurnsPaged = drawTurnPageCount > 1;
  const visibleDrawTurnRows = drawTurnsPaged
    ? drawsByTurn.slice(
        activeDrawTurnPage * DRAW_TURNS_PER_PAGE,
        (activeDrawTurnPage + 1) * DRAW_TURNS_PER_PAGE,
      )
    : drawsByTurn;
  const visibleDrawTurns = new Set(visibleDrawTurnRows.map((row) => row.turn));
  const visibleDrawnRows = drawTurnsPaged
    ? detail.drawn.filter(
        (row) => row.turn_number === null || row.turn_number === undefined || visibleDrawTurns.has(row.turn_number),
      )
    : detail.drawn;
  const currentGameHash = gameRouteHash(gameId, backHref);
  const replayAvailable = replayState(detail.game.replay) !== 'unavailable';
  const matchGames = detail.match_games ?? [];
  const boarding = gameSideboarding(
    detail.game.game_number,
    matchGames.find((game) => game.game_id === detail.game.game_id)?.changes,
    detail.deck_changes,
  );
  return (
    <>
      {refreshError ? (
        <p className="refresh-status refresh-status-error" role="alert">
          Refresh failed: {refreshError} — showing the last loaded data.
        </p>
      ) : null}
      <GameSummary
        detail={detail}
        backHref={backHref}
        sharing={shareExtras !== null && !shareReady}
        onShare={openShareDialog}
        status={<GameDrawBadge draws={draws} />}
      />
      {shareFailed ? (
        <p className="game-share-error" role="alert">
          Couldn&apos;t open Share. Reload the page and try again.
        </p>
      ) : null}
      {shareExtras ? (
        <LazyShareDialog
          attempt={shareAttempt}
          onFailed={() => {
            setShareFailed(true);
            setShareExtras(null);
          }}
          onReady={markShareReady}
          share={shareExtras}
          detail={savedNote === null ? detail : { ...detail, annotation: { game_id: gameId, tags: [], ...detail.annotation, note: savedNote } }}
          returnHash={currentGameHash}
          returnFocus={shareOpener}
          onClose={() => setShareExtras(null)}
        />
      ) : null}

      {(detail.player.commanders?.length ?? 0) > 0 || (detail.opponent.commanders?.length ?? 0) > 0 ? (
        <CommanderVersus
          opponent={detail.opponent.commanders ?? []}
          player={detail.player.commanders ?? []}
          returnHash={gameRouteHash(detail.game.game_id, backHref)}
        />
      ) : null}

      <GameMetrics detail={detail}>
        <OpponentDeckTypeCard
          opponent={detail.opponent}
          gameId={detail.game.game_id}
          rawFormat={detail.game.raw_format}
          onChanged={() => setReloadToken((token) => token + 1)}
        />
      </GameMetrics>

      <GameInsights detail={detail} draws={draws} />

      <GameCombat detail={detail} mana={manaCosts} />

      <Section id="game-life" title="Life Totals">
        <LifeChart
          points={detail.life_curve}
          replayForTurn={(turn) => replayAvailable && (
            <ReplayLink
              gameId={gameId}
              turn={turn}
              variant="button"
              availability={detail.game.replay}
              returnHash={gameRouteHash(gameId, backHref, 'game-life')}
            />
          )}
        />
      </Section>

      <Section
        id="game-opening-hand"
        title="Opening Hand"
        description={
          mulliganHands.length > 0
            ? 'Every hand seen before keeping: mulliganed hands go back whole, and the final hand bottoms one card per mulligan.'
            : undefined
        }
      >
        {(detail.player.commanders?.length ?? 0) > 0 ? (
          // Brawl: the commander starts in the command zone, visible on top
          // of whatever was drawn — called out here instead of padding the
          // hand table with a card that is always "in hand".
          <p className="opening-hand-commander">
            <span className="opening-hand-commander-label">Commander:</span>{' '}
            {(detail.player.commanders ?? []).map((commander, index) => (
              <span key={commander.card_name}>
                {index > 0 ? ' · ' : ''}
                <CardLink cardName={commander.card_name} returnHash={gameRouteHash(detail.game.game_id, backHref)}>
                  {commander.card_name}
                </CardLink>
              </span>
            ))}{' '}
            <ColorPips
              colors={(detail.player.commanders ?? []).map((commander) => commander.colors).join('')}
            />
          </p>
        ) : null}
        {mulliganHands.length > 0 ? (
          <MulliganHistory hands={mulliganHands} />
        ) : (detail.player.mulligans ?? 0) > 0 ? (
          <p className="mulligan-history-missing">
            Mulligan history is not available for this game; only the kept hand below was saved.
          </p>
        ) : null}
        <OpeningHandCards
          cards={detail.opening_hand}
          images={detail.opening_hand_images ?? {}}
          label={mulliganHands.length > 0 ? 'Kept hand' : 'Opening hand'}
        />
      </Section>

      <Section
        id="game-deck"
        title="Your Deck"
        description={
          (detail.game.game_number ?? 1) > 1 && (detail.deck_cards?.length ?? 0) > 0
            ? `The deck after sideboarding for game ${detail.game.game_number}.`
            : undefined
        }
      >
        <GameDeckStacks
          cards={detail.deck_cards ?? []}
          boarding={boarding}
          images={detail.deck_card_images ?? {}}
          mana={manaCosts}
          returnHash={gameRouteHash(detail.game.game_id, backHref)}
        />
      </Section>

      <Section id="game-draws" title="Drawn Cards">
        {visibleDrawTurnRows.length > 0 ? (
          <div className="draws-by-turn" aria-label="Draws by turn">
            {visibleDrawTurnRows.map(({ turn, lands, nonlands }) => (
              <div key={turn} className="draws-by-turn-cell">
                <span className="draws-by-turn-turn">T{turn}</span>
                <span className="draws-by-turn-counts">
                  {lands > 0 ? <span className="draws-by-turn-lands">{lands}L</span> : null}
                  {nonlands > 0 ? <span className="draws-by-turn-spells">{nonlands}S</span> : null}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {drawTurnsPaged ? (
          <nav className="table-pagination" aria-label="Drawn cards turn pagination">
            <p>
              Turns {visibleDrawTurnRows[0]?.turn}–{visibleDrawTurnRows[visibleDrawTurnRows.length - 1]?.turn} of{' '}
              {drawsByTurn[drawsByTurn.length - 1]?.turn}
            </p>
            <div className="table-pagination-controls">
              <button
                type="button"
                aria-label="Previous turns"
                title="Previous turns"
                disabled={activeDrawTurnPage === 0}
                onClick={() => setDrawTurnPage(activeDrawTurnPage - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <span>
                Page {activeDrawTurnPage + 1} of {drawTurnPageCount}
              </span>
              <button
                type="button"
                aria-label="Next turns"
                title="Next turns"
                disabled={activeDrawTurnPage === drawTurnPageCount - 1}
                onClick={() => setDrawTurnPage(activeDrawTurnPage + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          </nav>
        ) : null}
        <SortableTable
          caption="Drawn cards"
          columns={drawnColumns}
          getRowKey={(row) => `${row.draw_position}-${row.display_name}`}
          rows={withMana(visibleDrawnRows)}
          footerCells={{ draw_position: detail.drawn.length, display_name: 'Total' }}
        />
      </Section>

      <Section id="game-played" title="Cards Played">
        <SortableTable
          caption="Cards played"
          columns={playedColumns}
          getRowKey={(row) => `${row.display_name}-${row.type_category}`}
          rows={withMana(detail.cards_played)}
          footerCells={{
            display_name: 'Total',
            played_count: detail.cards_played.reduce((sum, row) => sum + row.played_count, 0),
          }}
        />
      </Section>

      <GameOpponentCards
        cards={detail.opponent_cards}
        timeline={detail.timeline}
        opponent={detail.opponent}
        mana={manaCosts}
        returnHash={gameRouteHash(gameId, backHref)}
      />

      <Section
        id="game-notes"
        title={secondOpinionShown ? 'AI Coach and Review' : 'Notes & Reasons'}
        description={
          secondOpinionShown && detail.game.best_of === 3
            ? undefined
            : secondOpinionShown
            ? "The AI Coach's read of this game, then your own. Reasons, notes and bookmarks count on the Review page."
            : 'Reasons, notes and bookmarks count on the Review page.'
        }
      >
        <div className="coach-notes">
          {/* The AI's read first, then yours: one column, one width. */}
          <SecondOpinionSection
            key={detail.game.game_id}
            detail={detail}
            note={notes}
            returnHash={currentGameHash}
            onAvailable={setSecondOpinionShown}
            onShowTurn={showTimelineTurn}
          />
          <YourTake
            bookmarkReturnHash={gameRouteHash(gameId, backHref, 'game-notes')}
            bookmarks={bookmarks}
            bookmarksOpen={focusId === 'game-notes'}
            detail={detail}
            eyebrow={secondOpinionShown}
            notes={notes}
            replayAvailable={replayAvailable}
          />
        </div>
      </Section>

      <Section
        id="game-timeline"
        title="Timeline"
        description="Turn-by-turn play history captured from the tracker log."
      >
        <GameTimeline
          cardReturnHash={timelineReturnHash}
          highlightTurn={timelineTurn}
          rows={detail.timeline}
          details={detail.timeline_details}
          capture={detail.game.capture}
          timings={detail.turns}
          replayHref={replayAvailable ? timelineReplayHref : undefined}
        />
        <div className={`timeline-end timeline-end-${detail.game.outcome ?? 'unknown'}`}>
          <strong>
            Game ended —{' '}
            {detail.game.outcome === 'win'
              ? 'You won'
              : detail.game.outcome === 'loss'
                ? 'You lost'
                : detail.game.outcome === 'draw'
                  ? 'Draw'
                  : 'Result unknown'}
          </strong>
          {ending ? <span>{ending}</span> : null}
          <span>
            {formatDuration(detail.game.duration_seconds)} · {formatNumber(detail.game.total_turns)}{' '}
            turns
          </span>
          <ReplayLink
            availability={detail.game.replay}
            gameId={detail.game.game_id}
            returnHash={timelineReturnHash}
            variant="button"
          />
        </div>
      </Section>
    </>
  );
}
