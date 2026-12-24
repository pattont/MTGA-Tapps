import { useEffect, useId, useState, type ReactNode } from 'react';
import { fetchGameDetail, type AiGameReviewReply, type GameDetail, type MatchGameRow } from '../api';
import { derive } from '../cardImageStore';
import { replayState } from '../replayAvailability';
import { timelineWithoutNames } from '../review/recapModel';
import { gameRouteHash } from '../routes';
import { matchGameWord } from '../share/matchReport';
import { DecisionHighlights } from './DecisionHighlights';
import { useDecisionFocus } from './useDecisionFocus';
import { KeyMoments } from './KeyMoments';

function gameEvidence(detail: GameDetail) {
  return {
    timeline: timelineWithoutNames(detail.timeline ?? [], detail.player.display_name, detail.opponent.display_name),
    images: gameEvidenceImages(detail),
  };
}

function gameEvidenceImages(detail: GameDetail) {
  return Object.fromEntries(
    Object.entries(detail.deck_card_images ?? {}).map(([name, url]) => [
      name,
      { image_url: url, art_url: derive(url, 'art_crop') },
    ]),
  );
}

export function MatchDecisions({
  detail,
  reply,
  returnHash,
  onShowTurn,
  boarding,
}: {
  detail: GameDetail;
  reply: AiGameReviewReply;
  returnHash: string;
  onShowTurn: (turn: number) => void;
  boarding: (game: MatchGameRow) => ReactNode;
}) {
  const id = useId();
  const focus = useDecisionFocus();
  const games = detail.match_games ?? [];
  const [selected, setSelected] = useState(detail.game.game_id);
  const [loaded, setLoaded] = useState<Record<string, ReturnType<typeof gameEvidence>>>({});
  const game = games.find((g) => g.game_id === selected) ?? games[0];
  const moments = reply.moments.filter((m) => m.game === game.game_number).sort((a, b) => a.turn - b.turn);
  const sibling = game.game_id !== detail.game.game_id;
  const evidence = sibling ? loaded[game.game_id] : { timeline: detail.timeline, images: gameEvidenceImages(detail) };
  const needed = sibling && moments.length && !evidence ? game.game_id : null;
  // Only fetch printed evidence on demand. The checked observations and replay
  // anchors in the saved review work even when the game cannot be read.
  useEffect(() => {
    if (!needed) return;
    const controller = new AbortController();
    fetchGameDetail(needed, controller.signal)
      .then((next) => {
        if (controller.signal.aborted || next.game.game_id !== needed) return;
        const data = gameEvidence(next);
        setLoaded((prev) => ({ ...prev, [needed]: data }));
      })
      .catch(() => {
        /* The saved evidence is still available. */
      });
    return () => controller.abort();
  }, [needed]);

  const href = (turn: number) => gameRouteHash(game.game_id, returnHash, 'game-timeline', { turn });
  const board = boarding(game);
  return (
    <section className="bo3-decisions">
      <DecisionHighlights
        moments={reply.moments.filter((m) => games.some((g) => g.game_number === m.game))}
        onOpen={(moment) => {
          const target = games.find((g) => g.game_number === moment.game);
          if (target) {
            setSelected(target.game_id);
            focus.jump({ moment });
          }
        }}
      />
      <div className="bo3-title">
        <h5>Key decisions</h5>
        <div role="tablist" aria-label="Key decisions by game" className="bo3-tabs">
          {games.map((g, i) => (
            <button
              type="button"
              role="tab"
              key={g.game_id}
              id={id + '-tab-' + i}
              aria-selected={game === g}
              aria-controls={id + '-panel-' + i}
              tabIndex={game === g ? 0 : -1}
              onClick={() => setSelected(g.game_id)}
              onKeyDown={(event) => {
                const next = (
                  {
                    ArrowLeft: (i + games.length - 1) % games.length,
                    ArrowRight: (i + 1) % games.length,
                    Home: 0,
                    End: games.length - 1,
                  } as Record<string, number>
                )[event.key];
                if (next == null || event.altKey || event.ctrlKey || event.metaKey) return;
                event.preventDefault();
                event.stopPropagation();
                setSelected(games[next].game_id);
                document.getElementById(id + '-tab-' + next)?.focus();
              }}
            >
              Game {g.game_number}
              <span className="bo3-mark" data-result={g.outcome} aria-label={matchGameWord(g.outcome)}>
                {matchGameWord(g.outcome)[0]}
              </span>
            </button>
          ))}
        </div>
        <div className="bo3-meta">
          {game.went_first != null && <span>{game.went_first ? 'On the play' : 'On the draw'}</span>}
          {game.total_turns != null && (
            <span>
              {game.total_turns} {game.total_turns === 1 ? 'turn' : 'turns'}
            </span>
          )}
          {moments.length > 0 && (
            <span>
              {moments.length} {moments.length === 1 ? 'decision' : 'decisions'}
            </span>
          )}
        </div>
      </div>
      {games.map((g, i) => (
        <div
          role="tabpanel"
          id={id + '-panel-' + i}
          aria-labelledby={id + '-tab-' + i}
          hidden={g !== game}
          key={g.game_id}
          tabIndex={0}
        >
          {g === game && (
            <>
              {moments.length > 0 && (
                <KeyMoments
                  focus={focus}
                  reply={{ moments }}
                  timeline={evidence?.timeline ?? []}
                  images={evidence?.images ?? {}}
                  gameId={game.game_id}
                  returnHash={returnHash}
                  showLifeRace={false}
                  replayInNewTab
                  replayAvailable={replayState(game.replay) !== 'unavailable'}
                  timelineHref={sibling ? href : undefined}
                  onShowTurn={sibling ? (turn) => window.open(href(turn), '_blank', 'noopener,noreferrer') : onShowTurn}
                />
              )}
              {!moments.length && !board && (
                <p className="bo3-empty">No key decisions highlighted for Game {game.game_number}.</p>
              )}
              {board}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
