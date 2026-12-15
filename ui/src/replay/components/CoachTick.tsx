import { useId } from 'react';
import { Sparkles } from 'lucide-react';
import type { CoachMarker } from '../coachMarkers';

export function CoachTick({ marker, width, onSeek }: { marker: CoachMarker; width: number; onSeek: (seq: number) => void }) {
  const tipId = useId();
  const { left, turn, moments, seq } = marker;
  const titles = moments.map((moment) => moment.title || moment.card || moment.what_happened).join(' · ');
  const align = left < 150 ? 'start' : width - left < 180 ? 'end' : 'center';
  return (
    <button
      type="button"
      className={`replay-coach-tick replay-wide-only replay-pin-${align}`}
      style={{ left }}
      aria-label={`AI Coach, turn ${turn}, ${titles}`}
      aria-describedby={tipId}
      onClick={() => onSeek(seq)}
    >
      <Sparkles size={12} aria-hidden="true" />T{turn}
      <span id={tipId} className="replay-pin-tip" role="tooltip">
        <b>AI Coach · Turn {turn}</b>
        {moments.map((moment, index) => (
          <span key={index} className="replay-coach-summary">
            <strong>{moment.title || moment.card}</strong>
            {moment.advice || moment.what_happened}
          </span>
        ))}
      </span>
    </button>
  );
}
