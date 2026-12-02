import type { AiCardImage, AiGameReviewReply, GameOpeningHandRow, GameTimelineRow, MulliganHand } from '../api';
import { replayRouteHash } from '../routes';
import { useCardImage } from './cardImages';
import { LifeRace } from './LifeRace';
import { ArtThumb, CardPicture, LogLine, TurnText } from './ReviewParts';
import {
  CONFIDENCE_WIDTH,
  OPINION_NOTE,
  confidenceText,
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
  reply,
  model,
  providerLabel,
  images,
}: {
  reply: AiGameReviewReply;
  model: string;
  providerLabel: string;
  images: Record<string, AiCardImage>;
}) {
  const card = verdictCard(reply);
  const art = useCardImage(card ? cleanName(card) : null, card ? images[cleanName(card)]?.art_url : null, 'art_crop');
  const confidence = confidenceText(reply.confidence);
  return (
    <div className="so-verdict">
      {art ? <div aria-hidden="true" className="so-verdict-art" style={{ backgroundImage: `url(${art})` }} /> : null}
      <div className="so-kicker">The short version</div>
      <p className="so-verdict-text">{reply.verdict || 'The model gave no one-line verdict.'}</p>
      <div className="so-verdict-meta">
        {confidence ? (
          <>
            <span className="so-confidence" style={{ ['--so-confidence' as string]: CONFIDENCE_WIDTH[reply.confidence ?? 'low'] }}>
              <i aria-hidden="true" />
              {confidence}
            </span>
            <span aria-hidden="true">·</span>
          </>
        ) : null}
        <span>
          An opinion from {model} ({providerLabel}), from the game log
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {reply.moments.length} {reply.moments.length === 1 ? 'moment' : 'moments'}
        </span>
      </div>
    </div>
  );
}

/** The Key moments view: the question's answer, the life race and one card per moment. */
export function KeyMoments({
  reply,
  question,
  timeline,
  images,
  hands,
  gameId,
  returnHash,
  replayAvailable,
  onShowTurn,
}: {
  reply: AiGameReviewReply;
  question: string | null;
  timeline: GameTimelineRow[];
  images: Record<string, AiCardImage>;
  hands: ReviewHands;
  gameId: string;
  returnHash: string;
  replayAvailable: boolean;
  onShowTurn: (turn: number) => void;
}) {
  const showHands = isOpenerQuestion(question) && (hands.kept.length > 0 || hands.sentBack.length > 0);
  return (
    <div className="so-moments-view">
      {question ? (
        <div className="so-qa">
          <div className="so-question">
            <span className="so-asked">You asked</span>
            {question}
          </div>
          <p className="so-answer">
            <TurnText text={reply.answer || 'The model did not answer the question directly; see the moments below.'} onShowTurn={onShowTurn} />
          </p>
          {showHands ? (
            <div className="so-hands">
              {hands.sentBack.map((hand) => (
                <div key={hand.hand_number}>
                  <div className="so-hand-label">Hand {hand.hand_number}, sent back</div>
                  <div className="so-hand">
                    {hand.cards.map((card, index) => (
                      <CardPicture key={index} image={images[cleanName(card.display_name)]} name={cleanName(card.display_name)} />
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
                    <CardPicture key={index} image={images[cleanName(card.display_name)]} name={cleanName(card.display_name)} />
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <LifeRace moments={reply.moments} points={lifeSeries(timeline)} />

      <div className="so-moments">
        {reply.moments.map((moment, index) => {
          const owner = turnOwnerLabel(timeline, moment.turn);
          const lines = momentLogLines(timeline, moment);
          const row = turnHeaderRowId(timeline, moment.turn);
          const card = moment.card ? cleanName(moment.card) : null;
          return (
            <article key={`${moment.turn}-${index}`} className={`so-moment so-tone-${moment.assessment}`}>
              <div className="so-turnchip">
                <b>T{moment.turn}</b>
                {owner ? <span>{owner}</span> : null}
              </div>
              <ArtThumb image={card ? images[card] : undefined} name={card} />
              <div className="so-moment-main">
                <h4>
                  <span className="so-moment-number">{index + 1}.</span> {moment.title || `Turn ${moment.turn}`}{' '}
                  <span className={`so-tag so-tag-${moment.assessment}`}>{moment.assessment}</span>
                </h4>
                <div className="so-moment-body">
                  <div>
                    <span className="so-label">From the log</span>
                    {lines.length ? (
                      <div className="so-log">
                        {lines.map((line, lineIndex) => (
                          <LogLine key={line.id ?? lineIndex} row={line} />
                        ))}
                      </div>
                    ) : (
                      <div className="so-log so-log-empty">No printed lines for this turn.</div>
                    )}
                  </div>
                  <div className="so-opinion">
                    <span className="so-label so-label-ai">Second opinion</span>
                    <TurnText text={moment.what_happened} onShowTurn={onShowTurn} />
                    {moment.advice ? (
                      <>
                        {' '}
                        <TurnText text={moment.advice} onShowTurn={onShowTurn} />
                      </>
                    ) : null}
                    <div className="so-moment-links">
                      <button className="so-link" type="button" onClick={() => onShowTurn(moment.turn)}>
                        Show in timeline ↓
                      </button>
                      {replayAvailable && row !== null ? (
                        <a
                          className="so-replay-link replay-wide-only"
                          href={replayRouteHash(gameId, { row, returnHash })}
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
        {reply.moments.length === 0 ? <p className="so-fine">The model named no turning moments.</p> : null}
        <p className="so-opinion-note">{OPINION_NOTE}</p>
      </div>
    </div>
  );
}
