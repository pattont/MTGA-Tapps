import { memo, useMemo } from 'react';
import { actionText } from '../replayActions';
import { formatClock } from '../logText';
import { openingEndIndex } from '../scrub';
import type { ReplayStream } from '../types';
import type { Clip } from '../export/videoRange';

// A long game can have thousands of events. Keep both lists stable while scrubbing.
const EventOptions = memo(function EventOptions({ stream }: { stream: ReplayStream }) {
  const first = openingEndIndex(stream.events);
  return stream.events.slice(first).map((event, i) => {
    const action = actionText(event, stream);
    const turn = event.turn ? `T${event.turn}` : 'Pre-game';
    return (
      <option key={event.seq} value={first + i}>
        {turn} · {formatClock(event.t)} · #{i + 1} · {action.length > 64 ? `${action.slice(0, 63)}…` : action}
      </option>
    );
  });
});

interface ClipPickerProps {
  stream: ReplayStream;
  currentIndex: number;
  clip: Clip;
  onChange: (clip: Clip) => void;
}

export function ClipPicker({ stream, currentIndex, clip, onChange }: ClipPickerProps) {
  const first = useMemo(() => openingEndIndex(stream.events), [stream]);
  const row = (key: keyof Clip, label: string) => {
    const set = (index: number) => onChange({ ...clip, [key]: index });
    return (
      <div className="replay-clip-row">
        <label>
          <span>{label}</span>
          <select value={clip[key]} onChange={(event) => set(Number(event.target.value))}>
            <EventOptions stream={stream} />
          </select>
        </label>
        <button type="button" className="replay-btn" aria-label={`Set clip ${label.toLowerCase()} here`} onClick={() => set(currentIndex)}>
          Set here
        </button>
      </div>
    );
  };
  return (
    <div className="replay-clip-picker">
      <p>
        Choose events or move the playhead and click Set here.
        <strong>
          #{currentIndex - first + 1} · {formatClock(stream.events[currentIndex]?.t ?? 0)}
        </strong>
      </p>
      {row('fromIndex', 'Start')}
      {row('toIndex', 'End')}
    </div>
  );
}
