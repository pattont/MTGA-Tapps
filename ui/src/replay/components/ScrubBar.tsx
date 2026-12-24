/**
 * Turn-segmented scrub bar colored by the active seat, with turn ticks and a
 * draggable playhead. Dragging pauses playback and resumes it on release if
 * it was playing.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, PointerEvent } from 'react';
import { bookmarkWhenText } from '../../bookmarks';
import type { AiReviewMoment } from '../../api';
import { coachMarkers, MARKER_WIDTH } from '../coachMarkers';
import { CoachTick } from './CoachTick';
import type { PinPlacement } from '../bookmarks';
import type { PlaybackClock, PlaybackSnapshot } from '../player';
import { actionText } from '../replayActions';
import { formatClock } from '../logText';
import { fractionOfIndex, indexAtFraction, openingEndIndex, scrubSegments, visibleTurnLabels } from '../scrub';
import type { ReplayStream } from '../types';

interface ScrubBarProps {
  stream: ReplayStream;
  clock: PlaybackClock;
  snapshot: PlaybackSnapshot;
  /** The game's bookmarks as gold pins over the bar; a click jumps there. */
  pins?: readonly PinPlacement[];
  onPin?: (pin: PinPlacement) => void;
  moments?: AiReviewMoment[];
}

/** A bookmark ribbon, drawn in currentColor. */
function PinGlyph() {
  return (
    <svg aria-hidden="true" className="replay-pin-glyph" viewBox="0 0 12 15">
      <path d="M1.5 1h9v12.5L6 10.4 1.5 13.5z" />
    </svg>
  );
}

export function ScrubBar({ stream, clock, snapshot, pins = [], onPin, moments }: ScrubBarProps) {
  const segments = useMemo(() => scrubSegments(stream), [stream]);
  // The bar covers the navigable range: from the first turn header to the end.
  const first = useMemo(() => openingEndIndex(stream.events), [stream]);
  const total = stream.events.length - first;
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ resume: boolean; frame: number; fraction: number } | null>(null);
  const [width, setWidth] = useState(800);
  const [pointerFocus, setPointerFocus] = useState(false);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const preview = previewIndex === null ? undefined : stream.events[previewIndex];

  useEffect(() => {
    const node = track.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width || 800));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Leaving the page mid-drag must not run a queued seek against a disposed clock.
  useEffect(() => {
    const dragRef = drag;
    return () => {
      if (dragRef.current?.frame) cancelAnimationFrame(dragRef.current.frame);
      dragRef.current = null;
    };
  }, []);

  const seekFraction = (fraction: number) => {
    const event = stream.events[first + indexAtFraction(fraction, total)];
    if (event) clock.seek(event.seq);
  };
  const fractionAt = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // No text selection and no native drag-and-drop: either would let the
    // browser lift the bar off its track as a drag image and cancel this drag.
    event.preventDefault();
    // Explicit focus after preventDefault can match :focus-visible even on a mouse click.
    setPointerFocus(true);
    setPreviewIndex(null);
    event.currentTarget.focus({ preventScroll: true });
    drag.current = { resume: snapshot.playing, frame: 0, fraction: fractionAt(event.clientX) };
    clock.pause();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    seekFraction(drag.current.fraction);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) {
      if (event.pointerType !== 'touch') setPreviewIndex(first + indexAtFraction(fractionAt(event.clientX), total));
      return;
    }
    state.fraction = fractionAt(event.clientX);
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      seekFraction(state.fraction);
    });
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>, fraction: number | null) => {
    const state = drag.current;
    if (!state) return;
    if (state.frame) cancelAnimationFrame(state.frame);
    drag.current = null;
    seekFraction(fraction ?? state.fraction);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (state.resume && !clock.snapshot.atEnd) clock.play();
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => endDrag(event, fractionAt(event.clientX));
  // A cancelled drag (the browser took the pointer) stays where it was last
  // dragged to: a cancel event's coordinates are not a place on the bar.
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => endDrag(event, null);
  const onDragStart = (event: DragEvent<HTMLDivElement>) => event.preventDefault();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    setPreviewIndex(null);
    setPointerFocus(false);
    // Arrow keys are handled by the page-wide shortcuts; Page keys jump turns here.
    if (event.key === 'PageUp') {
      event.preventDefault();
      clock.nextTurn();
    } else if (event.key === 'PageDown') {
      event.preventDefault();
      clock.prevTurn();
    }
  };

  const turnSegments = segments.filter((segment) => segment.turn !== null);
  const labelled = useMemo(() => visibleTurnLabels(segments, width), [segments, width]);
  const markers = useMemo(() => moments?.length ? coachMarkers(segments, moments, width,stream.events) : [], [moments, segments, width,stream.events]);
  const seekMarker = (seq: number) => {
    clock.pause();
    clock.seek(seq);
  };
  const position = fractionOfIndex(snapshot.index - first, total) * 100;
  const previewPosition = previewIndex === null ? 0 : fractionOfIndex(previewIndex - first, total) * 100;
  const current = stream.events[snapshot.index];
  return (
    <div className={pins.length ? 'replay-scrub replay-scrub-has-pins' : 'replay-scrub'}>
      <div className={markers.length ? 'replay-scrub-labels replay-with-coach' : 'replay-scrub-labels'}>
        {turnSegments.map((segment) => {
          const x = segment.start * width;
          if (!labelled.has(segment.key) || markers.some(marker =>
            marker.turn === segment.turn || (x + 30 > marker.left && x < marker.left + MARKER_WIDTH)
          )) return null;
          return (
            <span aria-hidden="true" key={segment.key} style={{ left: `${segment.start * 100}%` }}>
              T{segment.turn}
            </span>
          );
        })}
        {markers.map(marker => <CoachTick key={marker.seq} marker={marker} width={width} onSeek={seekMarker} />)}
      </div>
      <div
        ref={track}
        className="replay-scrub-track"
        data-pointer-focus={pointerFocus || undefined}
        role="slider"
        tabIndex={0}
        aria-label="Replay position"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, total - 1)}
        aria-valuenow={Math.max(0, snapshot.index - first)}
        aria-valuetext={`Event ${snapshot.index - first + 1} of ${total}${snapshot.turn ? `, turn ${snapshot.turn}` : ''}`}
        onPointerDown={onPointerDown}
        onPointerEnter={onPointerMove}
        onPointerLeave={() => setPreviewIndex(null)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onDragStart={onDragStart}
        onKeyDown={onKeyDown}
        onBlur={() => setPointerFocus(false)}
      >
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={`replay-scrub-segment ${
              segment.seat === null ? 'replay-seg-pre' : segment.seat === stream.player_seat ? 'replay-seg-you' : 'replay-seg-opp'
            }${current && segment.turn !== null && segment.turn === snapshot.turn ? ' replay-seg-current' : ''}`}
            style={{ left: `${segment.start * 100}%`, width: `${(segment.end - segment.start) * 100}%` }}
          />
        ))}
        <span className="replay-scrub-head" style={{ left: `${position}%` }} />
        {preview && previewIndex !== null && (
          <span
            className="replay-scrub-preview"
            aria-hidden="true"
            style={{ left: `${previewPosition}%`, transform: `translateX(-${previewPosition}%)` }}
          >
            <span>
              <b>{preview.turn ? `Turn ${preview.turn}` : 'Pre-game'} · {formatClock(preview.t)}</b>
              {actionText(preview, stream)}
            </span>
          </span>
        )}
      </div>
      {pins.length ? (
        // Beside the slider, not in it: each pin is a button of its own.
        <div className="replay-scrub-pins replay-wide-only">
          {pins.map((pin) => {
            const when = bookmarkWhenText(pin.bookmark);
            const note = pin.bookmark.note;
            return (
              <button
                key={pin.bookmark.id}
                aria-label={`Bookmark, ${when}${note ? `: ${note}` : ''}`}
                className={`replay-pin replay-pin-${pin.align}${pin.index === snapshot.index ? ' replay-pin-current' : ''}`}
                style={{ left: `${pin.fraction * 100}%` }}
                type="button"
                onClick={() => onPin?.(pin)}
              >
                <PinGlyph />
                <span aria-hidden="true" className="replay-pin-tip">
                  <b>{when}</b>
                  {note ? <span>{note}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
