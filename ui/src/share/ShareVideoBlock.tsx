/**
 * X and YouTube preview full videos. Other tabs open the clip picker.
 * On X it also measures the video against X's 2:20 limit.
 */
import { Download, Video } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Destination } from './sharePrefs';
import { formatClock } from '../replay/logText';
import { SHARE_SPEEDS, suggestedSpeed, type ShareSpeed, type VideoLengths } from './videoLengths';
import { X_VIDEO_HELP_URL, X_VIDEO_LIMIT_SECONDS } from './xPost';

export type ShareVideo =
  | { status: 'loading' }
  | { status: 'ready'; lengths: VideoLengths }
  | { status: 'none'; reason: string | null }
  | { status: 'error'; message: string };

const LIMIT_TEXT = formatClock(X_VIDEO_LIMIT_SECONDS);

function LimitLink() {
  return (
    <a href={X_VIDEO_HELP_URL} target="_blank" rel="noopener noreferrer" title="X Help Center: videos up to 2 minutes 20 seconds without a subscription">
      {LIMIT_TEXT} limit
    </a>
  );
}

function XMeter({ lengths }: { lengths: VideoLengths }) {
  const best = suggestedSpeed(lengths);
  // The scale leaves room past the limit so its line never sits at the end.
  const scale = Math.max(lengths[1], X_VIDEO_LIMIT_SECONDS * 1.25);
  const pct = (seconds: number) => `${Math.min(100, (seconds / scale) * 100).toFixed(2)}%`;
  const limitAt = (X_VIDEO_LIMIT_SECONDS / scale).toFixed(4);
  let note: ReactNode;
  if (lengths[1] <= X_VIDEO_LIMIT_SECONDS) {
    note = (
      <>
        Fits X&apos;s <LimitLink /> at 1×.
      </>
    );
  } else if (best) {
    note = (
      <>
        Too long for X&apos;s <LimitLink /> at 1×. Export at {best}× or add a video link.
      </>
    );
  } else {
    note = (
      <>
        Too long for X&apos;s <LimitLink /> even at 4×. Add a video link instead.
      </>
    );
  }
  return (
    <>
      <div className="share-meter" style={{ ['--share-limit' as string]: limitAt }}>
        {SHARE_SPEEDS.map((speed) => {
          const seconds = lengths[speed];
          const over = seconds > X_VIDEO_LIMIT_SECONDS;
          const suggested = best === speed;
          const cut = `${((X_VIDEO_LIMIT_SECONDS / Math.max(seconds, 1)) * 100).toFixed(1)}%`;
          return (
            <div key={speed} className={['share-meter-row', over ? 'is-over' : '', suggested ? 'is-suggested' : ''].filter(Boolean).join(' ')}>
              <span className="share-meter-label">
                <b>{speed}×</b> {suggested ? <em>suggested</em> : speed === 1 ? 'default' : null}
              </span>
              <span className="share-meter-bar" aria-hidden="true">
                <span className="share-meter-fill" style={{ width: pct(seconds), ['--share-cut' as string]: cut }} />
              </span>
              <span className="share-meter-value">
                {formatClock(seconds)}
                <small>{lengths.truncated.includes(speed) ? 'cut at 20:00' : over ? 'too long' : 'fits'}</small>
              </span>
            </div>
          );
        })}
        <span className="share-meter-limit" aria-hidden="true">
          <span>X limit {LIMIT_TEXT}</span>
        </span>
      </div>
      <p className="share-video-note">{note}</p>
    </>
  );
}

export function ShareVideoBlock({
  mode,
  video,
  fileName,
  pacingLabel,
  exportHref,
  children,
}: {
  mode: Destination;
  video: ShareVideo;
  fileName: string;
  /** "paced" or "real time": the export dialog's pacing. */
  pacingLabel: string;
  exportHref: (speed: ShareSpeed, clip?: boolean) => string;
  /** Optional video link field or instructions for attaching the exported clip. */
  children?: ReactNode;
}) {
  if (video.status === 'none') {
    return (
      <div className="share-video share-video-none">
        <div className="share-video-top">
          <span className="share-video-icon" aria-hidden="true">
            <Video />
          </span>
          <div className="share-video-file">
            <strong>No video for this game</strong>
            <small>{video.reason ? `It has no replay to export: ${video.reason}.` : 'It has no replay to export.'}</small>
          </div>
        </div>
        {mode === 'x' && children}
      </div>
    );
  }
  const clip = mode !== 'x' && mode !== 'youtube';
  const lengths = video.status === 'ready' ? video.lengths : null;
  const speed: ShareSpeed = mode !== 'x' ? 1 : (lengths ? suggestedSpeed(lengths) : null) ?? 1;
  // The 20-minute cap can cut the video short at the speed it is exported at: say so there.
  const cut = lengths?.truncated.includes(speed) ?? false;
  const basics = `${cut ? `First 20 minutes from turn 1 at ${speed}×` : 'Whole game from turn 1'} · ${pacingLabel} · 30 fps`;
  const sub =
    mode === 'youtube'
      ? `${lengths ? formatClock(lengths[1]) : '…'} · ${basics} · 1× speed`
      : basics;
  return (
    <div className="share-video">
      <div className="share-video-top">
        <span className="share-video-icon" aria-hidden="true">
          <Video />
        </span>
        <div className="share-video-file">
          {clip ? (
            <>
              <strong>Replay clip</strong>
              <small>Choose the start and end in Export video, then save the MP4.</small>
            </>
          ) : (
            <>
              <code>{fileName}</code>
              <small>{sub}</small>
            </>
          )}
        </div>
        <a
          className="replay-link replay-link-button share-export replay-wide-only"
          href={exportHref(speed, clip)}
          target="_blank"
          rel="noopener"
          title={`Opens this game's replay in a new tab with Export video set to ${speed}×`}
        >
          <Download aria-hidden="true" />
          <span>{clip ? 'Export clip' : 'Export video'}</span>
        </a>
        <span className="replay-narrow-only share-export-narrow">Export needs a window 900 px wide</span>
      </div>
      {mode === 'x' ? (
        lengths ? (
          <XMeter lengths={lengths} />
        ) : (
          <p className="share-video-wait" role="status">
            {video.status === 'error' ? `Couldn't measure the video: ${video.message}` : 'Measuring the video…'}
          </p>
        )
      ) : !clip && video.status === 'error' ? (
        <p className="share-video-note">Couldn&apos;t measure the video: {video.message}</p>
      ) : null}
      {children}
    </div>
  );
}
