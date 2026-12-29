/**
 * Video export UI: the options dialog (speed, pacing, range, size), the
 * progress panel with cancel, and the finished/failed states. The state
 * machine is hooks/useVideoExport; the rendering runs in the scene
 * (ExportDriver).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_TARGET_WIDTH, frameLayout } from '../export/frameComposer';
import { encoderCodec, estimateBytes, projectedBytes, qualityIgnored, sizeNote } from '../export/mp4Encoder';
import type { VideoFormat, VideoQuality } from '../export/mp4Encoder';
import { planForRange, type Clip } from '../export/videoRange';
import { ClipPicker } from './ClipPicker';
import { openingEndIndex } from '../scrub';
import type { ExportOptions, VideoExportController } from '../hooks/useVideoExport';
import { formatClock } from '../logText';
import { PLAYBACK_SPEEDS } from '../player';
import type { Pacing, PlaybackSpeed } from '../player';
import type { ReplayPrefs } from '../prefs';
import type { ReplayStream } from '../types';
import type { ExportProgress, ExportResult } from './ExportDriver';

// Focus progress once, leaving Cancel one Tab away without binding Space to it.
function focusProgress(node: HTMLProgressElement | null) {
  node?.focus({ preventScroll: true });
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

/** "H.264" or "VP9" from a WebCodecs codec string. */
function codecName(codec: string): string {
  if (codec.startsWith('avc1')) return 'H.264';
  if (codec.startsWith('vp09')) return 'VP9';
  return codec;
}

const SIZES: ReadonlyArray<{ width: number; label: string }> = [
  { width: 1920, label: 'Full HD (1920 wide)' },
  { width: 1280, label: 'HD (1280 wide)' },
];

const QUALITIES: ReadonlyArray<{ value: VideoQuality; label: string }> = [
  { value: 'small', label: 'Smaller file' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'best', label: 'Best quality' },
];

const FORMATS: ReadonlyArray<{ value: VideoFormat; label: string }> = [
  { value: 'h264', label: 'H.264' },
  { value: 'vp9', label: 'VP9' },
];

/**
 * True once the encoder Firefox would use for this size is known to ignore
 * the Quality choice. Other browsers skip the check.
 */
function useQualityLocked(width: number, height: number, fps: number, format: VideoFormat): boolean {
  const key = `${width}x${height}@${fps}/${format}`;
  const [locked, setLocked] = useState<{ key: string; value: boolean } | null>(null);
  useEffect(() => {
    if (!/firefox/i.test(navigator.userAgent)) return;
    let live = true;
    encoderCodec(width, height, fps, format).then(
      (codec) => {
        if (live) setLocked({ key, value: qualityIgnored(codec, navigator.userAgent) });
      },
      () => {
        // No usable encoder: the export itself reports that.
      },
    );
    return () => {
      live = false;
    };
  }, [key, width, height, fps, format]);
  return locked?.key === key && locked.value;
}

function OptionsForm({
  initialClip,
  onClipChange,
  stream,
  prefs,
  currentIndex,
  stageSize,
  initialSpeed,
  initialHideName = false,
  fileBase = null,
  onStart,
  onClose,
}: {
  stream: ReplayStream;
  prefs: ReplayPrefs;
  currentIndex: number;
  stageSize: { width: number; height: number } | null;
  initialSpeed?: PlaybackSpeed;
  initialHideName?: boolean;
  fileBase?: string | null;
  onStart: (options: ExportOptions) => void;
  initialClip?: Clip | null;
  onClipChange?: (clip: Clip) => void;
  onClose: () => void;
}) {
  const [speed, setSpeed] = useState<PlaybackSpeed>(initialSpeed ?? prefs.speed);
  const [pacing, setPacing] = useState<Pacing>(prefs.pacing);
  const [mode, setMode] = useState<'game' | 'here' | 'clip'>(initialClip ? 'clip' : 'game');
  // Allow temporarily reversed endpoints in the form without losing the last valid selection.
  const [clip, setDraft] = useState<Clip | null>(initialClip ?? null);
  const setClip = (next: Clip) => {
    setDraft(next);
    if (next.fromIndex <= next.toIndex) onClipChange?.(next);
  };
  const range = mode === 'clip' && clip ? clip : mode === 'here' ? 'here' : 'game';
  const changeRange = (value: string) => {
    if (value === 'clip' && !clip) {
      setClip({ fromIndex: Math.max(openingEndIndex(stream.events), currentIndex), toIndex: stream.events.length - 1 });
    }
    setMode(value === 'clip' || value === 'here' ? value : 'game');
  };
  const [targetWidth, setTargetWidth] = useState(DEFAULT_TARGET_WIDTH);
  const [variable, setVariable] = useState(false);
  const [includeLog, setIncludeLog] = useState(true);
  const [hideOpponentName, setHideOpponentName] = useState(initialHideName);
  const [quality, setQuality] = useState<VideoQuality>('balanced');
  const [format, setFormat] = useState<VideoFormat>('h264');
  const plan = useMemo(() => planForRange(stream, currentIndex, { speed, pacing, range }), [stream, speed, pacing, range, currentIndex]);
  const rangeError =
    mode === 'clip' && clip
      ? clip.toIndex < clip.fromIndex
        ? 'Choose an end at or after the start.'
        : plan.truncated
          ? 'This clip exceeds 20 minutes. Shorten it or raise the speed.'
          : null
      : null;
  const estimate = useMemo(() => {
    const size = stageSize ?? { width: 840, height: 659 };
    const layout = frameLayout(size.width, size.height, targetWidth, includeLog);
    return { layout, bytes: estimateBytes(layout.width, layout.height, plan.fps, quality, plan.seconds) };
  }, [stageSize, targetWidth, includeLog, quality, plan]);
  const qualityLocked = useQualityLocked(estimate.layout.width, estimate.layout.height, plan.fps, format);
  return (
    <>
      <p className="replay-export-lead">Save the replay as an MP4 on this computer. Nothing is uploaded.</p>
      <div className="replay-export-grid">
        <label>
          <span>Speed</span>
          <select value={speed} onChange={(event) => setSpeed(Number(event.target.value) as PlaybackSpeed)}>
            {PLAYBACK_SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Pacing</span>
          <select value={pacing} onChange={(event) => setPacing(event.target.value as Pacing)}>
            <option value="paced">Paced</option>
            <option value="realtime">Real time</option>
          </select>
        </label>
        <label>
          <span>Range</span>
          <select value={mode} onChange={(event) => changeRange(event.target.value)}>
            <option value="game">Whole game</option>
            <option value="here">From the current moment</option>
            <option value="clip">Custom clip</option>
          </select>
        </label>
        {mode === 'clip' && clip && <ClipPicker stream={stream} currentIndex={currentIndex} clip={clip} onChange={setClip} />}
        <label>
          <span>Size</span>
          <select value={targetWidth} onChange={(event) => setTargetWidth(Number(event.target.value))}>
            {SIZES.map((size) => (
              <option key={size.width} value={size.width}>
                {size.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Quality</span>
          <select
            value={quality}
            disabled={qualityLocked}
            title={qualityLocked ? "Firefox's VP9 encoder sets its own quality" : undefined}
            onChange={(event) => setQuality(event.target.value as VideoQuality)}
          >
            {QUALITIES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Format</span>
          <select value={format} onChange={(event) => setFormat(event.target.value as VideoFormat)}>
            {FORMATS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <div className="replay-export-checks">
          <label className="replay-export-check">
            <input type="checkbox" checked={includeLog} onChange={(event) => setIncludeLog(event.target.checked)} />
            <span>Include the Actions log</span>
          </label>
          <label className="replay-export-check">
            <input type="checkbox" checked={hideOpponentName} onChange={(event) => setHideOpponentName(event.target.checked)} />
            <span>Hide opponent&apos;s name</span>
          </label>
          <label className="replay-export-check">
            <input type="checkbox" checked={variable} onChange={(event) => setVariable(event.target.checked)} />
            <span>Faster export</span>
          </label>
        </div>
      </div>
      {rangeError ? (
        <p className="replay-export-error" role="alert">
          {rangeError}
        </p>
      ) : (
        <p className="replay-export-estimate" aria-live="polite">
          About {formatClock(plan.seconds)} of video at {variable ? 'up to 30 fps' : '30 fps'}, {estimate.layout.width}×{estimate.layout.height}
          {qualityLocked ? '' : `, estimated size ${formatBytes(estimate.bytes)}`}
          {plan.truncated ? ' (capped at 20 minutes; raise the speed for the whole game)' : ''}.
        </p>
      )}
      {variable && (
        <p className="replay-export-note">
          Variable frame rate saves fewer copies of still images. Motion stays at 30 fps and pauses keep their full length.
          Leave this off for editors that need constant 30 fps.
        </p>
      )}
      <div className="replay-export-footer">
        <details className="replay-export-help">
          <summary>Quality and file size</summary>
          {qualityLocked ? (
            <p className="replay-export-note">
              Firefox&apos;s VP9 encoder sets its own quality and file size, so Quality can&apos;t be changed here and the size shows as the
              export runs. Chrome and Edge follow the Quality setting.
            </p>
          ) : (
            <p className="replay-export-note">
              File size is an estimate. Videos with long pauses or little movement usually take less space.
            </p>
          )}
          <p className="replay-export-note">
            {format === 'vp9'
              ? "VP9 follows the Quality setting in Chrome and Edge. It plays in browsers, VLC, Discord and Windows' Media Player, but not in QuickTime or on iPhone."
              : 'If Best quality looks no sharper than Balanced in Chrome or Edge, the browser is using its software H.264 encoder, which ignores Quality. Choose VP9 instead.'}
          </p>
        </details>
        <div className="replay-export-actions">
          <button
            disabled={Boolean(rangeError) || !plan.frames.length}
            type="button"
            className="replay-btn replay-btn-primary"
            onClick={() => onStart({ speed, pacing, range, targetWidth, includeLog, quality, format, variable, stageSize, hideOpponentName, fileBase })}
          >
            Export
          </button>
          <button type="button" className="replay-btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}

/** "6.2 MB so far, about 24.0 MB in all" while frames are rendered. */
function sizeSoFar(progress: ExportProgress): string {
  if (!progress.bytes) return '';
  const projected = projectedBytes(progress.bytes, progress.done, progress.total);
  return ` · ${formatBytes(progress.bytes)} so far${projected ? `, about ${formatBytes(projected)} in all` : ''}`;
}

const PHASE_TEXT: Record<ExportProgress['phase'], string> = {
  art: 'Loading card art…',
  frames: 'Rendering video',
  encoding: 'Finishing the file…',
};

function DoneSizeNote({ result }: { result: ExportResult }) {
  const note = sizeNote(result.blob.size, result.estimateBytes, result.codec, navigator.userAgent);
  if (!note) return null;
  return <p className="replay-export-note">{note}</p>;
}

export function VideoExportPanel({
  initialClip,
  onClipChange,
  controller,
  stream,
  prefs,
  currentIndex,
  stageSize = null,
  initialSpeed,
  initialHideName,
  fileBase,
}: {
  controller: VideoExportController;
  initialClip?: Clip | null;
  onClipChange?: (clip: Clip) => void;
  stream: ReplayStream;
  prefs: ReplayPrefs;
  currentIndex: number;
  /** The live stage's CSS size, for the size and file estimate. */
  stageSize?: { width: number; height: number } | null;
  /** The dialog's starting speed when a link asked for one (else the viewer's speed). */
  initialSpeed?: PlaybackSpeed;
  /** Hide opponent's name starts ticked (the Share dialog's link, `anon=1`). */
  initialHideName?: boolean;
  /** The file's base name from the Share dialog's link. */
  fileBase?: string | null;
}) {
  const { state, supported, start, close, cancel } = controller;
  const downloaded = useRef<string | null>(null);
  // Save the file as soon as it is ready (once per result).
  useEffect(() => {
    if (state.status !== 'done' || downloaded.current === state.url) return;
    downloaded.current = state.url;
    const anchor = document.createElement('a');
    anchor.href = state.url;
    anchor.download = state.result.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }, [state]);
  if (state.status === 'idle') return null;
  return (
    <div className="replay-export" role="dialog" aria-label="Export video" aria-modal="false">
      <div className={state.status === 'dialog' && supported ? 'replay-export-card replay-export-options' : 'replay-export-card'}>
        <h3>Export video</h3>
        {state.status === 'dialog' ? (
          supported ? (
            <OptionsForm
              initialClip={initialClip}
              onClipChange={onClipChange}
              stream={stream}
              prefs={prefs}
              currentIndex={currentIndex}
              stageSize={stageSize}
              initialSpeed={initialSpeed}
              initialHideName={initialHideName}
              fileBase={fileBase}
              onStart={start}
              onClose={close}
            />
          ) : (
            <>
              <p className="replay-export-lead">
                This browser cannot encode video (it lacks WebCodecs). Chrome, Edge, Safari 16.4 or Firefox 130 and newer can.
              </p>
              <div className="replay-export-actions">
                <button type="button" className="replay-btn" onClick={close}>
                  Close
                </button>
              </div>
            </>
          )
        ) : null}
        {state.status === 'running' ? (
          <>
            <p className="replay-export-lead">
              {state.progress ? PHASE_TEXT[state.progress.phase] : 'Starting…'}
              {state.progress?.phase === 'frames'
                ? ` ${state.progress.done} / ${state.progress.total} · ${Math.round((100 * state.progress.done) / state.progress.total)}%${sizeSoFar(state.progress)}`
                : ''}
            </p>
            <progress
              tabIndex={-1}
              ref={focusProgress}
              className="replay-export-progress"
              max={state.progress?.total ?? 1}
              value={state.progress?.phase === 'art' ? undefined : (state.progress?.done ?? 0)}
              aria-label="Export progress"
            />
            <p className="replay-export-note">
              {state.job.retried && 'Your encoder changed the timing. Retrying at constant 30 fps. '}
              You’ll return to your replay position when the export finishes.
            </p>
            <div className="replay-export-actions">
              <button type="button" className="replay-btn" onClick={cancel}>
                Cancel
              </button>
            </div>
          </>
        ) : null}
        {state.status === 'done' ? (
          <>
            <p className="replay-export-lead">
              Saved <strong>{state.result.fileName}</strong> · {formatClock(state.result.seconds)} · {state.result.width}×
              {state.result.height} · {codecName(state.result.codec)} · {state.result.variable ? 'Variable fps' : '30 fps'} · {formatBytes(state.result.blob.size)}
            </p>
            <DoneSizeNote result={state.result} />
            <div className="replay-export-actions">
              <a className="replay-btn replay-btn-primary" href={state.url} download={state.result.fileName}>
                Download again
              </a>
              <button type="button" className="replay-btn" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : null}
        {state.status === 'error' ? (
          <>
            <p className="replay-export-lead replay-export-error">Export failed: {state.message}</p>
            <div className="replay-export-actions">
              <button type="button" className="replay-btn replay-btn-primary" onClick={controller.open}>
                Try again
              </button>
              <button type="button" className="replay-btn" onClick={close}>
                Close
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
