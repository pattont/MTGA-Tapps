import type { CaptureQuality } from '../api';

export function CaptureNotice({ counts }: { counts?: CaptureQuality | null }) {
  if (!counts) return null;
  const notices = [
    counts.disabled && 'Detailed Logs are off in Arena.',
    counts.mid_game && 'Tracking started mid-game. This game is live only.',
    counts.excluded && 'Saving is off for this game mode.',
    counts.incomplete && `Incomplete log entries (${counts.incomplete}).`,
    counts.dropped && `Unsaved events (${counts.dropped}).`,
    counts.fact_errors && `Missing replay details (${counts.fact_errors}).`,
    counts.write_errors && `Storage errors (${counts.write_errors}).`,
    counts.summarized &&
      `Arena omitted details in ${counts.summarized} ${counts.summarized === 1 ? 'message' : 'messages'}.`,
  ].filter(Boolean);
  return notices.length ? <p className="timeline-capture">{notices.join(' ')}</p> : null;
}
