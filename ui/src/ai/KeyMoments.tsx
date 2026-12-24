import { CardLink } from '../components/CardLink';
import { useRef } from 'react';
import type { useDecisionFocus } from './useDecisionFocus';
import type {
  AiSavedReview,
  AiCardImage,
  AiGameReviewReply,
  GameOpeningHandRow,
  GameTimelineRow,
  MulliganHand,
} from '../api';
import { replayRouteHash } from '../routes';
import { useCardImage } from './cardImages';
import { LifeRace } from './LifeRace';
import { ArtThumb, CardPicture, LogLine, TurnText } from './ReviewParts';
import {
  isOpenerQuestion,
  lifeSeries,
  momentLogLines,
  turnHeaderRowId,
  turnOwnerLabel,
  verdictCard,
} from './secondOpinion';

function cleanName(name: string): string {
  return name.replace(/\s+\([^()]*\)$/u, '').trim();
}

export interface ReviewHands {
  sentBack: MulliganHand[];
  kept: GameOpeningHandRow[];
  bottomed: string[];
}

/** The verdict card: the model's one-sentence answer over the key card's art. */
export function Verdict({
  scope,
  reply,
  images,
}: {
  reply: AiGameReviewReply;
  scope: AiSavedReview['scope'];
  images: Record<string, AiCardImage>;
}) {
  const card = verdictCard(reply);
  const art = useCardImage(card ? cleanName(card) : null, card ? images[cleanName(card)]?.art_url : null, 'art_crop');
  const coverage = scope?.coverage;
  const counts = (['good', 'mistake', 'unclear', 'unlucky'] as const).map((label) => ({
    label,
    count: reply.moments.filter((m) => m.assessment === label).length,
  }));
  if (!reply.verdict && !coverage && !reply.moments.length && !scope?.cut_text) return null;
  return (
    <div className="so-verdict">
      {art ? <div aria-hidden="true" className="so-verdict-art" style={{ backgroundImage: `url(${art})` }} /> : null}
      {reply.verdict && (
        <>
          <div className="so-kicker">The short version</div>
          <p className="so-verdict-text">{reply.verdict}</p>
        </>
      )}
      <div className="so-verdict-meta">
        {counts
          .filter((c) => c.count)
          .map(({ label, count }) => (
            <span className={'so-tag so-tag-' + label} key={label}>
              {count}{' '}
              {label === 'unclear'
                ? 'worth reviewing'
                : label === 'good'
                  ? count === 1
                    ? 'good play'
                    : 'good plays'
                  : label === 'mistake' && count > 1
                    ? 'mistakes'
                    : label}
            </span>
          ))}
        {coverage && (
          <span>
            {coverage.turns} turns · {coverage.replay ? 'Replay + log' : 'Log only'} ·{' '}
            {coverage.kept_lands != null
              ? 'Kept ' + coverage.kept_lands + (coverage.kept_lands === 1 ? ' land' : ' lands')
              : coverage.opener
                ? 'Opener recorded'
                : 'Opener missing'}{' '}
            · {coverage.rules} card texts
          </span>
        )}
        {scope?.cut_text && <span>Shortened input · {scope.cut_text}</span>}
      </div>
    </div>
  );
}

/**
 * The answer to what the player wrote (the note as it stood when asking),
 * with the hands as cards when it asked about the opener. Shown with the
 * short version, outside the folded full answer.
 */
export function QuestionAnswer({
  reply,
  question,
  images,
  hands,
  onShowTurn,
}: {
  reply: AiGameReviewReply | null;
  question: string;
  images: Record<string, AiCardImage>;
  hands: ReviewHands;
  onShowTurn: (turn: number) => void;
}) {
  const showHands =
    reply !== null && isOpenerQuestion(question) && (hands.kept.length > 0 || hands.sentBack.length > 0);
  return (
    <div className="so-qa">
      <div className="so-question">
        <span className="so-asked">You wrote</span>
        <span className="so-question-text">{question}</span>
      </div>
      {reply ? (
        <p className="so-answer">
          <TurnText
            text={reply.answer || 'The review didn’t address this question directly.'}
            onShowTurn={onShowTurn}
          />
        </p>
      ) : null}
      {showHands ? (
        <div className="so-hands">
          {hands.sentBack.map((hand) => (
            <div key={hand.hand_number}>
              <div className="so-hand-label">Hand {hand.hand_number}, sent back</div>
              <div className="so-hand">
                {hand.cards.map((card, index) => (
                  <CardPicture
                    key={index}
                    image={images[cleanName(card.display_name)]}
                    name={cleanName(card.display_name)}
                  />
                ))}
              </div>
            </div>
          ))}
          <div className="so-hand-kept">
            <div className="so-hand-label">
              Kept {hands.kept.length}
              {hands.bottomed.length ? ` (${hands.bottomed.join(', ')} to the bottom)` : ''}
            </div>
            <div className="so-hand">
              {hands.kept.map((card, index) => (
                <CardPicture
                  key={index}
                  image={images[cleanName(card.display_name)]}
                  name={cleanName(card.display_name)}
                />
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The Key moments view: the life race and one card per moment. */
export function KeyMoments({
  focus,
  reply,
  showLifeRace = true,
  timelineHref,
  timeline,
  images,
  gameId,
  returnHash,
  replayAvailable,
  replayInNewTab = false,
  onShowTurn,
}: {
  focus?: ReturnType<typeof useDecisionFocus>;
  reply: Pick<AiGameReviewReply, 'moments'>;
  showLifeRace?: boolean;
  /** Another game of the match has its own timeline. */
  timelineHref?: (turn: number) => string;
  timeline: GameTimelineRow[];
  images: Record<string, AiCardImage>;
  gameId: string;
  returnHash: string;
  replayAvailable: boolean;
  /** The replay opens a new tab (the Review page's Game details). */
  replayInNewTab?: boolean;
  onShowTurn: (turn: number) => void;
}) {
  const articles = useRef<(HTMLElement | null)[]>([]);
  const newTab = replayInNewTab ? { target: '_blank', rel: 'noreferrer' } : {};
  return (
    <div className="so-moments-view">
      {showLifeRace && (
        <LifeRace
          onPin={(index) => {
            articles.current[index]?.focus();
            articles.current[index]?.scrollIntoView({ block: 'center' });
          }}
          moments={reply.moments}
          points={lifeSeries(timeline)}
        />
      )}

      <div className="so-moments">
        {reply.moments.map((moment, index) => {
          const owner = turnOwnerLabel(timeline, moment.turn);
          const prior = moment.prior_row_id == null ? undefined : timeline.find(
            (event) => event.id === moment.prior_row_id && event.turn_number === moment.prior_turn,
          );
          const lines = moment.opener ? [] : momentLogLines(timeline, moment).filter((line) => !prior || line.id !== prior.id);
          const row = moment.row_id ?? turnHeaderRowId(timeline, moment.turn);
          const card = moment.card ? cleanName(moment.card) : null;
          const cardIsTitle = card && moment.title?.trim().toLowerCase() === card.toLowerCase();
          const eventCount = lines.length + (moment.observations?.length ?? 0) + (prior ? 1 : 0);
          return (
            <article
              tabIndex={-1}
              ref={(node) => {
                articles.current[index] = node;
                if (focus?.target === moment) focus.article.current = node;
              }}
              key={`${moment.turn}-${index}`}
              className={`so-moment so-tone-${moment.assessment}`}
            >
              <div className="so-turnchip">
                <b>T{moment.turn}</b>
                {moment.opener ? <span>Opening hand</span> : owner ? <span>{owner}</span> : null}
              </div>
              {card && <ArtThumb image={images[card]} name={card} />}
              <div className="so-moment-main">
                <h4>
                  <span>
                    <span className="so-moment-number">{index + 1}.&nbsp;</span>
                    {cardIsTitle ? <CardLink cardName={card} previewOnly /> : moment.title || `Turn ${moment.turn}`}
                  </span>
                  <span className={`so-tag so-tag-${moment.assessment}`}>{moment.assessment}</span>
                </h4>
                <div className="so-moment-body">
                  <div className="so-opinion">
                    {card && !cardIsTitle && (
                      <div className="so-label so-label-ai">
                        <CardLink cardName={card} previewOnly />
                      </div>
                    )}
                    <TurnText text={moment.what_happened} onShowTurn={onShowTurn} />
                    {moment.advice ? (
                      <p className="coach-advice">
                        <b>Next time</b> <TurnText text={moment.advice} onShowTurn={onShowTurn} />
                      </p>
                    ) : null}
                    {moment.alternative && (
                      <p>
                        <b>Alternative</b> {moment.alternative}
                      </p>
                    )}
                    {moment.tradeoff && (
                      <p>
                        <b>Tradeoff</b> {moment.tradeoff}
                      </p>
                    )}
                    {eventCount > 0 && (
                      <details className="coach-proof">
                        <summary>
                          View evidence · {eventCount} {eventCount === 1 ? 'event' : 'events'}
                        </summary>
                        {prior && (
                          <div className="so-log">
                            <div className="so-label">Before the decision · Turn {prior.turn_number}</div>
                            <LogLine row={prior} />
                          </div>
                        )}
                        {moment.observations?.length ? (
                          <div className="so-log">
                            <div className="so-label">From the replay</div>
                            <ol className="coach-observations">
                              {moment.observations.map((line, i) => (
                                <li key={i}>
                                  {line
                                    .replace(/\[([^\]]+)\]/gu, '$1')
                                    .replace(/^sick (.+)$/u, '$1 has summoning sickness.')
                                    .replace(/^unsick (.+)$/u, '$1 no longer has summoning sickness.')
                                    .replaceAll('→', ' → ')}
                                </li>
                              ))}
                            </ol>
                          </div>
                        ) : null}
                        {lines.length ? (
                          <div className="so-log">
                            {lines.map((line, lineIndex) => (
                              <LogLine key={line.id ?? lineIndex} row={line} />
                            ))}
                          </div>
                        ) : null}
                      </details>
                    )}
                    <div className="so-moment-links">
                      {timelineHref ? (
                        <a className="so-link" href={timelineHref(moment.turn)} target="_blank" rel="noreferrer">
                          Show in Game {moment.game} timeline ↗
                        </a>
                      ) : (
                        <button className="so-link" type="button" onClick={() => onShowTurn(moment.turn)}>
                          Show in timeline ↓
                        </button>
                      )}
                      {replayAvailable && (row != null || moment.game != null) ? (
                        <a
                          className="so-replay-link replay-wide-only"
                          href={replayRouteHash(gameId, { row, turn: moment.turn, returnHash })}
                          {...newTab}
                        >
                          ▶ Replay turn {moment.turn}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
