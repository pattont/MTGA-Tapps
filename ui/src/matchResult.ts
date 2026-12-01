/**
 * "This match's result" for the rows the browser rolls a Bo3 up from (Recent
 * Games, the opponent page). The tracker stores Arena's match result on the
 * match (`match_result`, sent with each game row when the database has it):
 * a player who concedes or leaves the match ends it early, so its games can
 * say 1–0 to a match that was lost. The stored result comes first; without one
 * the side with more game wins, as these rows always read, and a level match
 * keeps the row's own outcome. Keep in step with `match_results.stored_or_ahead`
 * (and its stored-first rule with `match_outcome`) in the tracker.
 */

export interface MatchTally {
  match_result?: string | null;
  match_wins?: number | null;
  match_losses?: number | null;
}

const RESULTS = new Set(['win', 'loss', 'draw']);

function stored(row: MatchTally): string | null {
  return row.match_result && RESULTS.has(row.match_result) ? row.match_result : null;
}

/** The match's result: stored first, else more game wins; level keeps `fallback`. */
export function matchOutcome(row: MatchTally, fallback: string | null): string | null {
  const result = stored(row);
  if (result) return result;
  const wins = row.match_wins ?? 0;
  const losses = row.match_losses ?? 0;
  if (wins === losses) return fallback;
  return wins > losses ? 'win' : 'loss';
}

const RESULT_WORDS: Record<string, string> = { win: 'won', loss: 'lost', draw: 'drawn' };

/**
 * The game score of a match, and a note when the stored result is not what
 * the score says (the match ended early): "Match lost: it ended early." beside
 * a 1–0 score, so the line never reads as a won 1–0.
 */
export function matchScore(row: MatchTally): { score: string; note: string | null } {
  const wins = row.match_wins ?? 0;
  const losses = row.match_losses ?? 0;
  const score = `${wins}–${losses}`;
  const result = stored(row);
  const byGames = wins === losses ? null : wins > losses ? 'win' : 'loss';
  if (!result || result === byGames) return { score, note: null };
  return { score, note: `Match ${RESULT_WORDS[result]}: it ended early.` };
}
