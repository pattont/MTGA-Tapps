/**
 * Runs a video export from inside the R3F canvas. For every planned frame it
 * steps the playback clock (synchronously, so React commits the new board
 * before the frame), drives one fixed-step animation frame through R3F's
 * `advance`, renders the table, redraws the DOM overlays with Canvas 2D on
 * top of it (frameComposer) and hands the frame to the MP4 encoder. Runs as
 * fast as the machine allows, never in real time, on the export's own clock.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { composeFrame, createLogLayer, frameLayout } from '../export/frameComposer';
import type { FrameLayout } from '../export/frameComposer';
import { buildFrameInput } from '../export/frameInput';
import type { FrameSource } from '../export/frameInput';
import { exportFaces } from '../export/exportArt';
import { frameDuration, VariableTimingError } from '../export/frameTiming';
import { createMp4Encoder, estimateBytes, KEYFRAME_SECONDS } from '../export/mp4Encoder';
import type { VideoFormat, VideoQuality } from '../export/mp4Encoder';
import { exportFileName } from '../export/videoPlan';
import type { VideoPlan } from '../export/videoPlan';
import { clipLog, type Clip } from '../export/videoRange';
import { buildLogItems } from '../logText';
import type { LogItem } from '../logText';
import type { PlaybackClock } from '../player';
import type { ReplayStream } from '../types';
import type { ReplayTimeline } from '../reducer';
import type { ScreenPoint } from '../scene/projection';

export interface ExportJob {
  id: number;
  plan: VideoPlan;
  clip: Clip | null;
  /** Video width to aim for (the stage, plus the log column, is scaled up to it, at most 3×). */
  targetWidth: number;
  /** Draw the actions log beside the table (else the current action is a caption). */
  includeLog: boolean;
  /** Draw "Opponent" wherever the opponent's Arena name would appear (HUD, ending card, captions, log). */
  hideOpponentName: boolean;
  /** The file's base name, handed over by the Share dialog; else the stream's own. */
  fileBase: string | null;
  quality: VideoQuality;
  format: VideoFormat;
  variable: boolean;
  stageSize?: { width: number; height: number } | null;
  retried?: boolean;
}

export interface ExportProgress {
  phase: 'art' | 'frames' | 'encoding';
  done: number;
  total: number;
  /** Bytes encoded so far. */
  bytes?: number;
}

export interface ExportResult {
  blob: Blob;
  fileName: string;
  seconds: number;
  codec: string;
  variable?: boolean;
  width: number;
  height: number;
  /** The size the dialog estimated (the bitrate ceiling), to explain a smaller file. */
  estimateBytes: number;
}

/** What the viewer hands the scene to run an export. */
export interface ExportHandle {
  job: ExportJob;
  stream: ReplayStream;
  clock: PlaybackClock;
  timeline: ReplayTimeline;
  onTimingFallback: () => void;
  onProgress: (progress: ExportProgress) => void;
  onDone: (result: ExportResult) => void;
  onError: (message: string) => void;
}

export interface ExportDriverProps extends ExportHandle, Omit<FrameSource, 'stream' | 'clock' | 'logItems'> {}

const PROGRESS_MS = 100;
const YIELD_MS = 32;
/** Longest wait for the canvas to commit a new board before the export stops. */
const COMMIT_TIMEOUT_MS = 2_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function ExportDriver(props: ExportDriverProps) {
  const { job } = props;
  const size = useThree((s) => s.size);
  const advance = useThree((s) => s.advance);
  const invalidate = useThree((s) => s.invalidate);
  // The frame hook and the export loop read the latest props (the board
  // changes under them every step); the layout effect runs inside flushSync.
  const committed = useRef<(() => void) | null>(null);
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
    if (props.state.seq === props.clock.snapshot.seq) committed.current?.();
  });
  const logItems = useRef<readonly LogItem[] | null>(null);
  const capture = useRef<{ ctx: CanvasRenderingContext2D; layout: FrameLayout; logLayer: ReturnType<typeof createLogLayer> } | null>(null);
  const pending = useRef(false);
  const point = useRef<ScreenPoint>({ x: 0, y: 0, visible: false });

  // Priority above 0 takes the render over from R3F while the driver is mounted.
  useFrame((root) => {
    const cap = capture.current;
    if (!cap || !pending.current) return;
    pending.current = false;
    root.gl.render(root.scene, root.camera);
    const source = { ...latest.current, logItems: logItems.current };
    composeFrame(cap.ctx, cap.layout, buildFrameInput(source, root.camera, root.gl.domElement, cap.layout, point.current), cap.logLayer);
  }, 1);

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    const { stream, store, registry, clock, timeline, onProgress, onDone, onError, onTimingFallback } = latest.current;
    const plan = job.plan;
    const total = plan.frames.length;

    const run = async () => {
      if (!total) throw new Error('Nothing to export.');
      await document.fonts?.load('12px Mana');
      if (signal.aborted) return;
      const layout = frameLayout(size.width, size.height, job.targetWidth, job.includeLog);
      logItems.current = job.includeLog ? (job.clip ? clipLog(stream, job.clip) : buildLogItems(stream)) : null;
      const canvas = document.createElement('canvas');
      canvas.width = layout.width;
      canvas.height = layout.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('This browser cannot draw video frames.');
      capture.current = { ctx, layout, logLayer: createLogLayer(layout) };

      onProgress({ phase: 'art', done: 0, total });
      const faces = exportFaces(timeline, plan, latest.current.prefs, latest.current.layout.table);
      await store.prepareExport(faces, signal);
      if (signal.aborted) return;

      // R3F has its own React root. Resolve only after the layout effects for
      // this board have run, including the closing event and its overlay.
      const boardCommitted = () => {
        if (latest.current.state.seq === clock.snapshot.seq) return;
        return new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            committed.current = null;
            reject(new Error('The table took too long to draw a frame. Try exporting again.'));
          }, COMMIT_TIMEOUT_MS);
          committed.current = () => {
            clearTimeout(timer);
            committed.current = null;
            resolve();
          };
        });
      };

      const encoder = await createMp4Encoder({
        width: layout.width, height: layout.height, fps: plan.fps, quality: job.quality,
        format: job.format, variable: job.variable, signal,
      });
      if (signal.aborted) return;
      registry.fixedStep = 1 / plan.fps;
      try {
        await boardCommitted();
        let renderedIndex = -1;
        let lastReport = -Infinity;
        let lastYield = performance.now();
        const keyEvery = Math.max(1, Math.round(plan.fps * KEYFRAME_SECONDS));
        for (let f = 0; f < total;) {
          signal.throwIfAborted();
          const target = plan.frames[f];
          if (clock.snapshot.index < target) {
            while (clock.snapshot.index < target) flushSync(() => clock.step(1));
            await boardCommitted();
            signal.throwIfAborted();
          }
          if (renderedIndex !== target || registry.busy) {
            registry.tick();
            pending.current = true;
            advance(performance.now(), true);
            if (pending.current) throw new Error('The table did not render a frame.');
            renderedIndex = target;
          }
          // Only extend the exact canvas the constant-rate path would reuse.
          const duration = job.variable && !registry.busy ? frameDuration(plan.frames, f, keyEvery) : 1;
          await encoder.addFrame(canvas, f, duration);
          f += duration;
          const now = performance.now();
          if (now - lastReport >= PROGRESS_MS || f === total) {
            onProgress({ phase: 'frames', done: f, total, bytes: encoder.bytes });
            lastReport = now;
          }
          if (now - lastYield >= YIELD_MS) {
            await sleep(0);
            lastYield = performance.now();
          }
        }
        signal.throwIfAborted();
        onProgress({ phase: 'encoding', done: total, total, bytes: encoder.bytes });
        const blob = await encoder.finish();
        if (signal.aborted) return;
        onDone({
          blob,
          fileName: exportFileName(stream, { hideOpponentName: job.hideOpponentName, fileBase: job.fileBase, clip: job.clip }),
          seconds: plan.seconds,
          codec: encoder.codec,
          variable: job.variable,
          width: layout.width,
          height: layout.height,
          estimateBytes: estimateBytes(layout.width, layout.height, plan.fps, job.quality, plan.seconds),
        });
      } catch (error) {
        encoder.cancel();
        throw error;
      } finally {
        if (!signal.aborted) {
          registry.fixedStep = null;
          capture.current = null;
          invalidate();
        }
      }
    };

    run().catch((error: unknown) => {
      if (signal.aborted) return;
      if (job.variable && error instanceof VariableTimingError) {
        onTimingFallback();
        return;
      }
      onError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      abort.abort();
      committed.current?.();
      registry.fixedStep = null;
      capture.current = null;
      invalidate();
    };
    // The job id is the whole identity of a run; everything else is read live through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.id]);

  return null;
}
