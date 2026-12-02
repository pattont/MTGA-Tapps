import type { AiGameReviewReply } from '../api';
import { TurnText } from './ReviewParts';
import { OPINION_NOTE, writtenParagraphs } from './secondOpinion';

/** The same answer as prose, turn mentions linked to the timeline. */
export function WrittenReview({
  reply,
  question,
  onShowTurn,
}: {
  reply: AiGameReviewReply;
  question: string | null;
  onShowTurn: (turn: number) => void;
}) {
  return (
    <div className="so-written">
      {writtenParagraphs(reply, question).map((paragraph, index) => (
        <p key={index}>
          <b>{paragraph.title}</b> <TurnText text={paragraph.text} onShowTurn={onShowTurn} />
        </p>
      ))}
      {reply.limits ? (
        <p>
          <b>What it could not see.</b> {reply.limits}
        </p>
      ) : null}
      <p className="so-opinion-note">{OPINION_NOTE}</p>
    </div>
  );
}

/** A reply that was not in the asked format: the text as written, turns linked. */
export function PlainReview({ text, onShowTurn }: { text: string; onShowTurn: (turn: number) => void }) {
  return (
    <div className="so-plain">
      <p className="so-fine">
        The model didn&apos;t answer in the format Tapps asked for, so here is what it wrote. Turn numbers it mentions are
        linked.
      </p>
      <div className="so-raw">
        <TurnText text={text} onShowTurn={onShowTurn} />
      </div>
      <p className="so-opinion-note">{OPINION_NOTE}</p>
    </div>
  );
}
