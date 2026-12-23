import { useId, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AiReviewEstimate } from '../api';
import { QUESTION_MAX } from './coachNote';

const prompts = [
  [
    'Opening hand',
    'Should I have kept this hand or taken a mulligan? Use only what I could see when I had to decide. If I needed to put cards on the bottom, which ones?',
  ],
  [
    'Missed lethal',
    'Did I miss lethal? Show the turn and check blockers, mana and timing using only the cards I had seen by that point.',
  ],
  [
    'Sequencing',
    'On which turn could I have played my cards in a better order? Use only the board and cards I had seen before each play.',
  ],
  [
    'Avoidability',
    'Could I have changed the outcome? Point to a turn where I had another option, using only the cards I had seen up to that point.',
  ],
  [
    'Removal',
    'Did I use removal at the right time and on the right target? Consider only the threats and answers I had seen by that point in the turn.',
  ],
  [
    'Biggest mistake',
    'What was my biggest mistake, if any? Name the turn and suggest a better play based only on the board and the cards I had seen up to that point. Ignore later draws and reveals.',
  ],
];

const matchPrompts = [
  ['Sideboarding', 'What would you bring in and cut before each game, and why? Use only evidence available then.'],
  ['What should I cut?', 'Rank my weakest cards against the threats I saw. Which cuts preserve my win condition?'],
  ['Play vs. draw', 'How should my swaps and strategy change on the play versus on the draw?'],
  ['Over-sideboarding', 'Did I dilute my strategy, mana curve or threat density by changing too many cards?'],
  ['Adaptation', 'How well did I adapt to new information between games?'],
  ['Opponent strategy', 'What changes did their public plays suggest? Separate evidence from speculation.'],
  ['Biggest mistake', 'Which decision across this match mattered most? Show a better line.'],
  ['Next time', 'Give me a sideboard plan for this matchup and teach me the reasoning behind each swap.'],
];

export type BookmarkChoice = 'off' | 'turns' | 'notes';

function ReviewOption<T extends string>({
  label,
  description,
  choices,
  value,
  onChange,
}: {
  label: string;
  description: ReactNode;
  choices: [T, string][];
  value: T;
  onChange: (choice: T) => void;
}) {
  const hint = useId();
  return (
    <div className="coach-option">
      <div>
        <strong>{label}</strong>
        <span id={hint}>{description}</span>
      </div>
      <div className="so-seg" role="group" aria-label={label} aria-describedby={hint}>
        {choices.map(([key, text]) => (
          <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

export function CoachQuestion({
  match = false,
  examples,
  history,
  setHistory,
  matchup,
  question,
  setQuestion,
  notes,
  setNotes,
  bookmarks,
  setBookmarks,
  marked,
}: {
  match?: boolean;
  examples: boolean;
  history?: boolean;
  setHistory: (value: boolean) => void;
  matchup?: AiReviewEstimate['match'];
  question: string;
  setQuestion: (s: string) => void;
  notes: boolean;
  setNotes: (b: boolean) => void;
  bookmarks: BookmarkChoice;
  setBookmarks: (choice: BookmarkChoice) => void;
  marked?: number[] | string[];
}) {
  const showHistory = history !== undefined && (!matchup || !!matchup.plan_group);
  const summary = [
    showHistory && (history ? 'Matchup history on' : 'Matchup history off'),
    notes ? 'Sharing notes and reasons' : 'Notes private',
    bookmarks === 'off'
      ? 'Bookmarks off'
      : bookmarks === 'turns'
        ? 'Bookmarked turns only'
        : 'Sharing turns and bookmark notes',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="coach-query">
      {examples && (
        <div className="coach-options coach-examples" role="group" aria-label="Example questions">
          {(match ? matchPrompts : prompts).map(([label, text]) => (
            <button
              className="so-button so-button-small"
              key={label}
              type="button"
              aria-pressed={question === text}
              onClick={() => setQuestion(question === text ? '' : text)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <textarea
        className="annotation-note coach-question"
        rows={2}
        aria-label="Question for AI Coach"
        placeholder={
          match
            ? 'Ask about a play or sideboarding, or leave blank for a general review'
            : 'Ask about a decision, or leave blank for a general review'
        }
        maxLength={QUESTION_MAX}
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <details className="coach-review-options">
        <summary>
          <ChevronDown size={15} aria-hidden="true" />
          <strong>Review options</strong>
          <span>{summary}</span>
          {question.length > 0 && (
            <span className="coach-count">
              {question.length} / {QUESTION_MAX}
            </span>
          )}
        </summary>
        <div className="coach-option-list">
          {showHistory && (
            <ReviewOption
              label="Matchup history"
              description={
                <>
                  Use past results, opposing cards and swaps with this deck to suggest a sideboard plan for next time.
                  {matchup?.history && history && matchup.bo3_matches != null && (
                    <>
                      {' '}
                      {matchup.plan_group} · {matchup.bo3_matches} completed{' '}
                      {matchup.bo3_matches === 1 ? 'match' : 'matches'} including this one.
                    </>
                  )}
                  {!history && <> Your latest list and saved swaps still inform the plan.</>}
                </>
              }
              choices={[
                ['off', 'Off'],
                ['on', 'On'],
              ]}
              value={history ? 'on' : 'off'}
              onChange={(v) => setHistory(v === 'on')}
            />
          )}
          <ReviewOption
            label="Notes and reasons"
            description={
              match
                ? 'Share your written notes and selected win or loss reasons from every game in this match.'
                : 'Share your written note and selected win or loss reasons from this game.'
            }
            choices={[
              ['private', 'Private'],
              ['share', 'Share'],
            ]}
            value={notes ? 'share' : 'private'}
            onChange={(v) => setNotes(v === 'share')}
          />
          <ReviewOption<BookmarkChoice>
            label="Replay bookmarks"
            description={
              <>
                Focus on turns you marked. Only Turns + notes shares what you wrote on bookmarks.
                {bookmarks !== 'off' &&
                  marked &&
                  (marked.length ? ' Marked turns · ' + marked.join(', ') : ' No bookmarks found.')}
              </>
            }
            choices={[
              ['off', 'Off'],
              ['turns', 'Turns only'],
              ['notes', 'Turns + notes'],
            ]}
            value={bookmarks}
            onChange={setBookmarks}
          />
        </div>
      </details>
    </div>
  );
}
