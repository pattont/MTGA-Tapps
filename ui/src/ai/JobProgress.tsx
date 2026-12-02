import type { AiReviewJob } from '../api';

/** A running request: what has happened, the wait so far, and Cancel. */
export function JobProgress({
  job,
  cancelling,
  onCancel,
  subject = 'the game',
  leaveNote = 'You can leave this page. The answer is saved with the game when it arrives.',
}: {
  job: AiReviewJob;
  cancelling: boolean;
  onCancel: () => void;
  /** What the model reads: "the game", "the matchup". */
  subject?: string;
  leaveNote?: string;
}) {
  const where = job.provider_label ?? 'the provider';
  const reading = job.step === 'reading' || job.step === 'sending';
  const writing = job.step === 'writing' || job.step === 'saving';
  return (
    <div className="so-progress" aria-live="polite">
      <div className="so-bar" aria-hidden="true">
        <i />
      </div>
      <ol className="so-steps">
        <li className={job.step === 'sending' ? 'so-now' : 'so-done'}>
          {job.step === 'sending' ? 'Sending' : 'Sent'} {job.tokens_sent.toLocaleString()} tokens to {where}
        </li>
        <li className={reading ? 'so-now' : 'so-done'}>
          Model is reading {subject}.
          {reading && job.local ? ' On a slow computer this can take several minutes.' : ''}
        </li>
        <li className={writing ? 'so-now' : 'so-todo'}>
          {job.step === 'saving' ? 'Saving the answer' : 'Writing the answer'}
          {job.step === 'writing' && job.chars_received ? ` (${job.chars_received.toLocaleString()} characters)` : ''}
        </li>
      </ol>
      <div className="so-row">
        <button className="so-button so-button-small" disabled={cancelling} type="button" onClick={onCancel}>
          {cancelling ? 'Cancelling…' : 'Cancel'}
        </button>
        <span className="so-fine">{leaveNote}</span>
      </div>
    </div>
  );
}
