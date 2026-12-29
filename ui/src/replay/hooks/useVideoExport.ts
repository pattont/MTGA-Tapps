/**
 * Video export state machine (idle → dialog → running → done | error),
 * shared between the transport bar button, the dialog/progress panel and
 * the scene's ExportDriver through `handle`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supportsVideoExport } from '../export/mp4Encoder';
import type { VideoFormat, VideoQuality } from '../export/mp4Encoder';
import { planForRange, type VideoRange } from '../export/videoRange';
import { withoutOpponentName } from '../export/anonymize';
import { PlaybackClock, type Pacing, type PlaybackSpeed } from '../player';
import type { ReplayTimeline } from '../reducer';
import type { ExportHandle, ExportJob, ExportProgress, ExportResult } from '../components/ExportDriver';

export type ExportState =
  | { status: 'idle' }
  | { status: 'dialog' }
  | { status: 'running'; job: ExportJob; progress: ExportProgress | null }
  | { status: 'done'; result: ExportResult; url: string }
  | { status: 'error'; message: string };

export interface ExportOptions {
  speed: PlaybackSpeed;
  pacing: Pacing;
  range: VideoRange;
  targetWidth: number;
  includeLog: boolean;
  /** "Opponent" in place of the opponent's Arena name in the video. */
  hideOpponentName: boolean;
  /** The file's base name from the Share dialog's link (made safe on use); null for the stream's own. */
  fileBase: string | null;
  quality: VideoQuality;
  format: VideoFormat;
  variable?: boolean;
  stageSize?: { width: number; height: number } | null;
}

export interface VideoExportController {
  state: ExportState;
  supported: boolean;
  open: () => void;
  close: () => void;
  start: (options: ExportOptions) => void;
  cancel: () => void;
  /** Handed to the scene while a job runs. */
  handle: ExportHandle | null;
}

let nextJobId = 1;

export function useVideoExport(
  timeline: ReplayTimeline,
  clock: PlaybackClock,
  /** Start with the options dialog open (the Share dialog's Export video link). */
  openOnLoad = false,
): VideoExportController {
  const { stream } = timeline;
  const active = useRef<{ id: number; resume: boolean } | null>(null);
  const [state, setState] = useState<ExportState>(() => (openOnLoad ? { status: 'dialog' } : { status: 'idle' }));
  const supported = useMemo(() => supportsVideoExport(), []);

  // The finished file's object URL lives exactly as long as the done state.
  useEffect(() => {
    if (state.status !== 'done') return;
    const { url } = state;
    return () => URL.revokeObjectURL(url);
  }, [state]);

  // Resume only untouched playback. Seeking to set an endpoint or interrupting
  // a bounded preview must never start unrestricted playback on close.
  const pausedAt = useRef<number | null>(null);
  const open = useCallback(() => {
    if (active.current || state.status === 'dialog') return;
    pausedAt.current = clock.isPlaying && !clock.previewing ? clock.seq : null;
    clock.pause();
    setState({ status: 'dialog' });
  }, [clock, state.status]);
  // Late completions from a cancelled renderer must never finish a later job.
  const finish = useCallback(
    (id: number, next: () => ExportState) => {
      if (active.current?.id !== id) return;
      const { resume } = active.current;
      active.current = null;
      setState(next());
      if (resume) clock.play();
    },
    [clock],
  );
  const close = useCallback(() => {
    if (active.current) finish(active.current.id, () => ({ status: 'idle' }));
    else {
      setState({ status: 'idle' });
      if (pausedAt.current === clock.seq) clock.play();
      pausedAt.current = null;
    }
  }, [clock, finish]);

  const start = useCallback(
    (options: ExportOptions) => {
      if (active.current) return;
      const clip = typeof options.range === 'object' ? options.range : null;
      const plan = planForRange(stream, clock.snapshot.index, options);
      if (clip && (clip.fromIndex !== plan.fromIndex || clip.toIndex !== plan.toIndex || plan.truncated)) {
        setState({ status: 'error', message: 'Choose a valid clip of up to 20 minutes.' });
        return;
      }
      if (!plan.frames.length) {
        setState({ status: 'error', message: 'There is nothing to export.' });
        return;
      }
      const job: ExportJob = {
        id: nextJobId,
        plan,
        clip,
        targetWidth: options.targetWidth,
        includeLog: options.includeLog,
        hideOpponentName: options.hideOpponentName,
        fileBase: options.fileBase,
        quality: options.quality,
        format: options.format,
        variable: options.variable ?? false,
        stageSize: options.stageSize,
      };
      nextJobId += 1;
      active.current = { id: job.id, resume: clock.isPlaying || pausedAt.current === clock.seq };
      pausedAt.current = null;
      clock.pause();
      setState({ status: 'running', job, progress: null });
    },
    [stream, clock],
  );

  const job = state.status === 'running' ? state.job : null;
  const handle = useMemo<ExportHandle | null>(() => {
    if (!job) return null;
    return {
      job,
      // The video's own copy: the opponent's name taken out when asked (the table keeps the original).
      stream: job.hideOpponentName ? withoutOpponentName(stream) : stream,
      // Shares the immutable stream and keyframes, never the viewer's event index or timers.
      clock: new PlaybackClock(timeline, { seq: stream.events[job.plan.fromIndex].seq }),
      timeline,
      onTimingFallback: () => {
        if (active.current?.id !== job.id || !job.variable) return;
        const retry = { ...job, id: nextJobId++, variable: false, retried: true };
        active.current = { ...active.current, id: retry.id };
        setState({ status: 'running', job: retry, progress: null });
      },
      onProgress: (progress) => setState((s) => (s.status === 'running' && s.job.id === job.id ? { ...s, progress } : s)),
      onDone: (result) => finish(job.id, () => ({ status: 'done', result, url: URL.createObjectURL(result.blob) })),
      onError: (message) => finish(job.id, () => ({ status: 'error', message })),
    };
  }, [job, stream, timeline, finish]);

  return { state, supported, open, close, start, cancel: close, handle };
}
