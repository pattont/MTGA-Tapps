import type { AiGameReviewReply } from '../api';
import { TurnText } from './ReviewParts';
import { writtenParagraphs } from './secondOpinion';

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
    </div>
  );
}

/** A reply that was not in the asked format: the text as written, turns linked. */
export function PlainReview({ text, onShowTurn }: { text: string; onShowTurn: (turn: number) => void }) {
  return (
    <div className="so-plain">
      <div className="so-raw">
        <TurnText text={text} onShowTurn={onShowTurn} />
      </div>
    </div>
  );
}
