import { ArrowDown, CircleCheck, CircleAlert } from 'lucide-react';
import type { AiReviewMoment } from '../api';
import { highlightLabel } from './secondOpinion';

export function DecisionHighlights({
  moments,
  onOpen,
}: {
  moments: AiReviewMoment[];
  onOpen: (moment: AiReviewMoment) => void;
}) {
  const picks = moments.filter((m) => highlightLabel(m));
  if (!picks.length) return null;
  return (
    <div className="coach-highlights" role="group" aria-label="Decision highlights">
      {picks.map((moment) => {
        const Icon = moment.assessment === 'good' ? CircleCheck : CircleAlert;
        return (
          <button
            type="button"
            key={moment.assessment}
            className={`so-tone-${moment.assessment}`}
            onClick={() => onOpen(moment)}
          >
            <span>
              <Icon size={15} aria-hidden="true" />
              {highlightLabel(moment)}
              <small>
                {moment.game != null && `Game ${moment.game} · `}
                {moment.opener ? 'Opening hand' : `Turn ${moment.turn}`}
              </small>
            </span>
            <strong>{moment.title}</strong>
            <ArrowDown size={16} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
