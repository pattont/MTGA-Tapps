import { useState } from 'react';
import type { Clip } from '../export/videoRange';
import type { PlaybackClock } from '../player';
import { indexAtSeq, turnAtSeq } from '../reducer';
import { openingEndIndex } from '../scrub';
import type { ReplayStream } from '../types';

/** Use the turn headers, including silent steps up to the next header. */
export function clipForTurn(stream: ReplayStream, seq: number): Clip | null {
  const turn = turnAtSeq(stream.turns, seq);
  if (!turn) return null;
  const next = stream.turns[stream.turns.indexOf(turn) + 1];
  const fromIndex = Math.max(openingEndIndex(stream.events), indexAtSeq(stream.events, turn.first_seq));
  const toIndex = (next ? indexAtSeq(stream.events, next.first_seq) : stream.events.length) - 1;
  return toIndex >= fromIndex ? { fromIndex, toIndex } : null;
}

/** A draft belongs to this loaded replay, independent of bookmarks and export jobs. */
export function useReplayClip(stream: ReplayStream, clock: PlaybackClock, startWithClip = false) {
  const [clip, setClip] = useState<Clip | null>(() =>
    startWithClip && stream.events.length
      ? { fromIndex: openingEndIndex(stream.events), toIndex: stream.events.length - 1 }
      : null,
  );
  const [editing, setEditing] = useState(false);
  const last = stream.events.length - 1;
  function select(range: Clip) {
    clock.pause();
    setClip(range);
    setEditing(true);
  }
  function exit() {
    if (clock.previewing) clock.pause();
    setEditing(false);
  }
  function thisTurn() {
    const range = clipForTurn(stream, clock.seq);
    if (range) select(range);
  }
  function toggle() {
    if (editing) exit();
    else select(clip ?? clipForTurn(stream, clock.seq) ?? { fromIndex: clock.snapshot.index, toIndex: last });
  }
  function mark(edge: keyof Clip) {
    const index = clock.snapshot.index;
    select(edge === 'fromIndex'
      ? { fromIndex: index, toIndex: Math.max(index, clip?.toIndex ?? last) }
      : { fromIndex: Math.min(index, clip?.fromIndex ?? clock.firstIndex), toIndex: index });
  }
  function clear() {
    exit();
    setClip(null);
  }
  return { clip, editing, toggle, select, mark, thisTurn, clear, exit, setClip };
}

export type ReplayClip = ReturnType<typeof useReplayClip>;
