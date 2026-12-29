import { Share2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { GameDetail, MatchGameRow } from '../api';
import { normalizeColors } from '../colorCombos';
import { opponentDeckDisplay } from '../gameDeck';
import { derive } from '../cardImageStore';
import { scryfallNamedUrl } from '../cardImageBatch';
import { boFormatLabel, formatDateTime, formatDuration, formatNumber, formatTurnDuration, outcomeLabel, outcomeTone } from '../format';
import { MatchChanges } from '../review/MatchContext';
import { gameRouteHash } from '../routes';
import { matchResultText } from '../share/matchReport';
import { useBatchedCardImage } from '../useBatchedCardImage';
import { ArtLayer } from './ArtLayer';
import { Badge } from './Badge';
import { ColorPips } from './ColorPips';
import { DeckLink } from './DeckLink';
import { OpponentLink } from './OpponentLink';
import { ReplayLink } from './ReplayLink';
import { Section } from './Section';
import './gameSummary.css';

// Use this game's cards, even when the deck has changed since then.
// Break ties between equally frequent plays with the latest turn.
function useGameArt(detail: GameDetail) {
  let featured: GameDetail['cards_played'][number] | undefined;
  for (const card of detail.cards_played) {
    if (card.type_category === 'Land') continue;
    if (
      !featured ||
      card.played_count > featured.played_count ||
      (card.played_count === featured.played_count &&
        (card.turns_played?.at(-1) ?? 0) > (featured.turns_played?.at(-1) ?? 0))
    ) {
      featured = card;
    }
  }
  const name = detail.player.commanders?.[0]?.card_name
    ?? featured?.display_name
    ?? detail.opening_hand.find(card => card.type_category !== 'Land')?.display_name
    ?? detail.drawn.find(card => card.type_category !== 'Land')?.display_name
    ?? detail.opening_hand[0]?.display_name
    ?? detail.cards_played[0]?.display_name
    ?? detail.drawn[0]?.display_name
    ?? detail.deck_cards?.find(card => card.deck_zone === 'deck' && card.type_category !== 'Land')?.display_name;
  const image = name && (detail.deck_card_images?.[name] ?? detail.opening_hand_images?.[name]);
  const fallback = name ? scryfallNamedUrl(name, 'art_crop') : null;
  const primary = useBatchedCardImage(
    { name: name ?? null, size: 'art_crop', single: false },
    { local: image ? derive(image, 'art_crop') : null, fallback },
  );
  return { name, primary, fallback: primary && primary !== fallback ? fallback : null };
}

export function GamePlayDraw({ wentFirst, variant = 'metric' }: {
  wentFirst?: number | null;
  variant?: 'metric' | 'tab' | 'badge';
}) {
  if (wentFirst !== 1 && wentFirst !== 0) return variant === 'metric' ? 'Unknown' : null;
  const play = wentFirst === 1;
  const label = play ? 'Play' : 'Draw';
  const title = play ? 'On the play' : 'On the draw';
  if (variant === 'badge') {
    return <Badge tone={play ? 'play' : 'drawside'} title={title}>{label}</Badge>;
  }
  return <span className={play ? 'text-play' : 'text-drawside'} title={title}>{label}</span>;
}

type ReviewNavigation = {
  origin: string;
  select: (id: string) => void;
};

function MatchOverview({ games, game, selectedOrder, backHref, review }: {
  games: MatchGameRow[];
  selectedOrder?: number | null;
  game: GameDetail['game'];
  backHref: string;
  review?: ReviewNavigation;
}) {
  const match = matchResultText(games.map(row => row.outcome), game.match_result);
  const total = games.every(row => row.duration_seconds != null)
    ? games.reduce((sum, row) => sum + (row.duration_seconds ?? 0), 0)
    : null;
  return (
    <section className="game-match" aria-label="BO3 match overview">
      <div className="game-scoreboard">
        <div className="game-score">
          <strong data-tone={outcomeTone(match.result)}>
            {match.result ? `Match ${outcomeLabel(match.result)}` : 'Match pending'}
            {!match.note && ` · ${match.score}`}
          </strong>
          {match.note && <span>{match.note}</span>}
          {total != null && <span>{formatDuration(total)} total</span>}
          {review && review.origin !== game.game_id && (
            <button className="review-link-button" type="button" onClick={() => review.select(review.origin)}>
              Return to Game {games.find(row => row.game_id === review.origin)?.game_number} review
            </button>
          )}
        </div>
        <nav aria-label="Games in this match">
          {games.map(row => {
            const current = row.game_id === game.game_id;
            const wentFirst = row.went_first ?? (current ? selectedOrder : null);
            const number = <strong>Game {row.game_number ?? '?'}</strong>;
            const result = <span data-tone={outcomeTone(row.outcome)}>{outcomeLabel(row.outcome)}</span>;
            const timing = (
              <small>
                {formatNumber(row.total_turns)} turns<span className="game-tab-divider"> · </span>
                <span className="game-tab-time">{formatDuration(row.duration_seconds)}</span>
              </small>
            );
            if (review) return (
              <button
                key={row.game_id}
                type="button"
                aria-pressed={current}
                disabled={row.outcome !== 'win' && row.outcome !== 'loss'}
                onClick={() => review.select(row.game_id)}
              >
                {number}
                <span className="game-tab-result">
                  {result}
                  <GamePlayDraw wentFirst={wentFirst} variant="badge" />
                </span>
                {timing}
                <small className="game-tab-stats">
                  Life {formatNumber(row.player_life)} / {formatNumber(row.opponent_life)}
                  {row.mulligans != null && (
                    <>
                      <span className="game-tab-divider"> · </span>
                      <span>{row.mulligans} mulligan{row.mulligans === 1 ? '' : 's'}</span>
                    </>
                  )}
                </small>
              </button>
            );
            const content = (
              <>
                <span className="game-tab-title">{number} {result}</span>
                <span className="game-tab-details">
                  <GamePlayDraw wentFirst={wentFirst} variant="tab" />
                  {timing}
                </span>
              </>
            );
            return current ? (
              <span key={row.game_id} aria-current="page">{content}</span>
            ) : (
              <a key={row.game_id} href={gameRouteHash(row.game_id, backHref)}>{content}</a>
            );
          })}
        </nav>
      </div>
      <MatchChanges games={games} />
    </section>
  );
}

type SummaryProps = {
  detail: GameDetail;
  backHref: string;
  status: ReactNode;
} & (
  | { review?: never; sharing: boolean; onShare: (button: HTMLButtonElement) => void }
  | { review: ReviewNavigation & {
      deck: string;
      opponentDeck: string | null;
      colors: string;
      ending: string;
    } }
);

export function GameSummary(props: SummaryProps) {
  const { detail, backHref, status, review } = props;
  const { game, player, opponent, match_games: games } = detail;
  const { name: featuredCard, ...art } = useGameArt(detail);
  const playerColors = player.colors || normalizeColors(player.commanders?.map(card => card.colors).join(''));
  const opponentColors = opponentDeckDisplay(opponent).colors || review?.colors;
  // Review supplies its identity-free labels and keeps all outbound actions in the footer.
  const opponentTitle = review ? review.opponentDeck
    : opponent.display_name && <OpponentLink opponentName={opponent.display_name} />;
  const ending = review ? review.ending : game.outcome_reason;
  const format = boFormatLabel(game.format_label);
  return (
    <>
      {!review && <ArtLayer className="deck-art-backdrop" {...art} />}
      <div id={review ? undefined : "game-summary"} className={review ? "review-gd-summary" : "game-summary"}>
        {!review && <a className="back-link" href={backHref}>← Back to dashboard</a>}
        <div className="game-banner">
          <div className="game-header-row">
            <ArtLayer className="game-banner-art" previewCard={featuredCard} {...art} />
            <div className="deck-detail-title">
              <div className="game-result">
                <Badge tone={outcomeTone(game.outcome)}>
                  {game.best_of === 3 && game.game_number ? `Game ${game.game_number} · ` : ''}
                  {outcomeLabel(game.outcome)}
                </Badge>
                {status}
                {ending && <span>{ending}</span>}
              </div>
              <h2>
                <span className="game-pairing">
                  <span className="game-pairing-deck">
                    {review ? <span>{review.deck}</span> : player.deck_name ? <DeckLink deckName={player.deck_name} /> : 'Unknown deck'}{' '}
                    <ColorPips colors={playerColors} size={20} />
                  </span>{' '}
                  {opponentTitle && (
                    <span className="game-pairing-opponent">
                      <span>vs.</span>{' '}
                      {review ? <span>{opponentTitle}</span> : opponentTitle}{' '}
                      <ColorPips colors={opponentColors} size={20} />
                    </span>
                  )}
                </span>{' '}
                <span className="game-metadata">
                  Game {formatDateTime(game.started_at)} · {format}
                  {game.best_of && !format.includes(`BO${game.best_of}`) ? ` · BO${game.best_of}` : ''}
                  {!review && detail.multi_account && player.display_name && (
                    <span className="account-flag" title="This machine has games from more than one Arena account">
                      {' '}· playing as {player.display_name}
                    </span>
                  )}
                </span>
              </h2>
            </div>
            {!review && (
              <div className="game-detail-actions" role="group" aria-label="Game actions">
                <button
                  type="button"
                  className="deck-export-button game-share-button"
                  aria-haspopup="dialog"
                  aria-busy={props.sharing}
                  onClick={event => props.onShare(event.currentTarget)}
                >
                  {props.sharing ? <span className="game-share-spinner" aria-hidden="true" /> : <Share2 aria-hidden="true" />}
                  Share
                </button>
                <ReplayLink
                  availability={game.replay}
                  gameId={game.game_id}
                  returnHash={gameRouteHash(game.game_id, backHref)}
                  variant="button"
                />
              </div>
            )}
          </div>
          {games && games.length > 0 && (
            <MatchOverview games={games} game={game} selectedOrder={player.went_first} backHref={backHref} review={review} />
          )}
        </div>
      </div>
    </>
  );
}

export function TurnTiming({ timing }: { timing: GameDetail['turn_timing'] }) {
  const { player, opponent } = timing;
  const longest = Math.max(player.total_seconds ?? 0, opponent.total_seconds ?? 0);
  return (
    <Section id="game-turn-timing" title="Turn Timing">
      <section className="game-pace" aria-label="Turn timing summary">
        {[player, opponent].map((side, index) => (
          <div key={index}>
            <div className="game-pace-values">
              <span>{index === 0 ? 'Your Turn Time' : 'Opponent Turn Time'}</span>
              <strong>{formatTurnDuration(side.total_seconds)}</strong>
              <span>{formatTurnDuration(side.avg_seconds)} avg.</span>
            </div>
            <div className="game-pace-track" aria-hidden="true">
              {longest > 0 && side.total_seconds != null &&
                <div style={{ width: `${100 * side.total_seconds / longest}%` }} />}
            </div>
          </div>
        ))}
        <p>See each turn in the Timeline. Estimated times use recorded turn headers.</p>
      </section>
    </Section>
  );
}
