import { matchScore, type MatchTally } from '../matchResult';

/**
 * A Bo3 rollup's flyout line (Recent Games, All Games): the game score, and a
 * note when the match ended early.
 */
export function MatchRecordDetail({ row }: { row: MatchTally }) {
  const { score, note } = matchScore(row);
  return (
    <div className="match-record-detail">
      {note ? 'Game score:' : 'Match record:'} <strong>{score}</strong>
      {note ? `. ${note}` : null}
    </div>
  );
}
