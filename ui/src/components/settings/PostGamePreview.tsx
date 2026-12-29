import { useState } from 'react';
import { Expand } from 'lucide-react';
import { hiddenOn, listedOn } from '../../review/reasonSettings';
import type { ReasonEntry, ReviewSide } from '../../review/reviewApi';
import { DeckModal } from '../DeckModal';
import './postGamePreview.css';

// scripts/post_game_pictures.py captures the desktop dialog above and below the chips.
const pictures = {
  win: {
    height: 246,
    alt: 'Game 2 victory, match tied 1–1. Flood detected by tracker.',
    note: 'Held a threat back for the turn after the board wipe.',
  },
  loss: {
    height: 200,
    alt: 'Best-of-1 defeat. Mana screw detected by tracker.',
    note: 'Kept two lands and missed my third land drop.',
  },
};

type PreviewProps = { reasons: readonly ReasonEntry[] | null | undefined };

function ExampleReasons({ reasons, side }: PreviewProps & { side: ReviewSide }) {
  if (!reasons) {
    return <div className="post-game-reasons">{reasons === null ? 'Review reasons unavailable.' : 'Reading your reasons…'}</div>;
  }
  const win = side === 'win';
  const shown = listedOn(reasons, side).filter(reason => !hiddenOn(reason, side) && (win || !reason.bo3_only));
  if (!shown.length) return null;
  // Like the desktop prompt, suggest only the matching loss reason, under its current name.
  const suggested = !win && shown.find(reason => reason.builtin === 'Mana screw');
  const ordered = suggested ? [suggested, ...shown.filter(reason => reason !== suggested)] : shown;
  return (
    <ul className="post-game-reasons" aria-label={win ? 'Win reasons' : 'Loss reasons'} tabIndex={0}>
      {ordered.map(reason => {
        const picked = win && reason.builtin === 'Play sequencing';
        const detected = reason === suggested;
        const label = detected && reason.label === 'Mana screw' ? 'Mana Screw' : reason.label;
        return (
          <li key={reason.label} className={picked ? 'picked' : detected ? 'detected' : undefined}>
            {label}{detected && ' Detected by Tracker'}
            {picked && <span className="visually-hidden"> (selected)</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function PostGamePreview({ reasons }: PreviewProps) {
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  const [result, setResult] = useState<ReviewSide>('win');
  return (
    <>
      <button
        type="button"
        className="post-game-preview"
        data-setting="Preview post-game review"
        data-keywords="sample example popup"
        aria-haspopup="dialog"
        onClick={(event) => {
          setResult('win');
          setOpener(event.currentTarget);
        }}
      >
        <img src="/review/post-game-thumbnail.png" width="562" height="210" alt="" loading="lazy" />
        <span><Expand size={16} aria-hidden="true" /> Preview post-game review</span>
      </button>
      {opener && (
        <DeckModal
          title="Post-game review"
          subtitle={<span className="section-description">Sample games · View only</span>}
          className="post-game-example"
          busy={false}
          returnFocus={opener}
          onClose={() => setOpener(null)}
          headerActions={
            <div className="opponents-section-switch review-period-switch review-result-switch" role="group" aria-label="Example game">
              <button type="button" className="review-result-wins" aria-pressed={result === 'win'} onClick={() => setResult('win')}>
                Bo3 win
              </button>
              <button type="button" className="review-result-losses" aria-pressed={result === 'loss'} onClick={() => setResult('loss')}>
                Bo1 loss
              </button>
            </div>
          }
        >
          <div className="post-game-picture" aria-live="polite">
            {(['win', 'loss'] as const).map(side => (
              <div key={side} className="post-game-sample" aria-hidden={side !== result}>
                <img src={`/review/post-game-${side}.png`} width="562" height={pictures[side].height} alt={pictures[side].alt} />
                <ExampleReasons reasons={reasons} side={side} />
                <img src={`/review/post-game-${side}-footer.png`} width="562" height="202" alt={`Your note: ${pictures[side].note}`} />
              </div>
            ))}
          </div>
        </DeckModal>
      )}
    </>
  );
}
