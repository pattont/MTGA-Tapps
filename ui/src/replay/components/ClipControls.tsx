import { useMemo } from 'react';
import { planForRange, type Clip } from '../export/videoRange';
import type { ReplayClip } from '../hooks/useReplayClip';
import { formatClock } from '../logText';
import type { PlaybackClock, PlaybackSnapshot } from '../player';
import { actionText } from '../replayActions';
import type { ReplayStream } from '../types';

export function ClipControls({ stream, clock, snapshot, editor, clip, onExport }: {
  stream: ReplayStream;
  clock: PlaybackClock;
  snapshot: PlaybackSnapshot;
  editor: ReplayClip;
  clip: Clip;
  onExport: () => void;
}) {
  const { speed, pacing } = snapshot;
  const plan = useMemo(() => planForRange(stream, clip.fromIndex, { speed, pacing, range: clip }), [stream, clip, speed, pacing]);
  const edge = (key: keyof Clip, label: string, shortcut: string) => {
    const index = clip[key];
    const event = stream.events[index];
    return (
      <button type="button" className="replay-btn" aria-keyshortcuts={shortcut}
        title={`Set ${label.toLowerCase()} here (${shortcut}). Event ${index - clock.firstIndex + 1} · ${actionText(event, stream)}`}
        onClick={() => editor.mark(key)}>
        Set {label} <span>{formatClock(event.t)}</span>
      </button>
    );
  };
  return (
    <div className="replay-clip-controls" role="group" aria-label="Timeline clip">
      {edge('fromIndex', 'start', 'I')}
      {edge('toIndex', 'end', 'O')}
      {snapshot.turn !== null && <button type="button" className="replay-btn" onClick={editor.thisTurn}>Clip this turn</button>}
      <span className="replay-clip-hint">Drag to select · I / O set start / end · Esc exits</span>
      <button type="button" className="replay-btn" onClick={editor.clear}>Clear</button>
      <button type="button" className="replay-btn"
        onClick={() => clock.previewing ? clock.pause() : clock.preview(clip.fromIndex, clip.toIndex)}>
        {clock.previewing ? 'Stop preview' : 'Preview'}
      </button>
      <button type="button" className="replay-btn replay-btn-primary" onClick={onExport}>
        Export clip <span>{plan.truncated ? '>20:00' : formatClock(plan.seconds)}</span>
      </button>
    </div>
  );
}
