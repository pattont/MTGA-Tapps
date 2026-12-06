// Edit mode's selection on All Games and All Decks (pure, tested). A game of
// a match is never picked alone: the tracker deletes a Best-of-3 whole, so
// ticking any of its games ticks them all, and unticking one unticks them all.
// All Games shows a Best-of-3 as one row (the match's checkbox stands for
// every game of it; its nested game rows have none).
import type { DeleteResult } from './deleteApi';

export interface MatchGame {
  game_id: string;
  match_id?: string | null;
}

/** Game id -> every game id of its match among `rows` (itself when it has no match). */
export function matchGroups(rows: MatchGame[]): Map<string, string[]> {
  const byMatch = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.match_id) continue;
    const games = byMatch.get(row.match_id) ?? [];
    games.push(row.game_id);
    byMatch.set(row.match_id, games);
  }
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    groups.set(row.game_id, row.match_id ? (byMatch.get(row.match_id) ?? [row.game_id]) : [row.game_id]);
  }
  return groups;
}

/** The games ticked: every game of each picked game's match. */
export function expandPicked(picked: ReadonlySet<string>, groups: Map<string, string[]>): Set<string> {
  const selected = new Set<string>();
  for (const id of picked) {
    for (const member of groups.get(id) ?? [id]) selected.add(member);
  }
  return selected;
}

/** Tick or untick one game: its whole match goes in or out. */
export function toggleGame(
  picked: ReadonlySet<string>,
  gameId: string,
  groups: Map<string, string[]>,
): Set<string> {
  const members = groups.get(gameId) ?? [gameId];
  const next = new Set(picked);
  const isSelected = members.some((id) => expandPicked(picked, groups).has(id));
  if (isSelected) {
    for (const id of members) next.delete(id);
  } else {
    next.add(gameId);
  }
  return next;
}

/** Add every id (Select all on this page). */
export function pickAll(picked: ReadonlySet<string>, ids: Iterable<string>): Set<string> {
  const next = new Set(picked);
  for (const id of ids) next.add(id);
  return next;
}

/** Keep only ids still listed (after a reload or a filter change). */
export function keepListed(picked: ReadonlySet<string>, listed: Iterable<string>): Set<string> {
  const known = new Set(listed);
  return new Set([...picked].filter((id) => known.has(id)));
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/** A game row as All Games' selection counts it. */
export interface SelectableGame extends MatchGame {
  best_of?: number | null;
}

/**
 * What is ticked on All Games, where a Best-of-3 is one row: the games, the
 * Best-of-3 matches among them, and how many of those games the page's
 * filters hide (a match goes whole, its hidden games too).
 */
export function selectionTally(
  rows: SelectableGame[],
  selected: ReadonlySet<string>,
  shown: Iterable<string>,
): { games: number; matches: number; hidden: number } {
  const listed = new Set(shown);
  const matches = new Set<string>();
  let hidden = 0;
  for (const row of rows) {
    if (!selected.has(row.game_id)) continue;
    if (row.match_id && (row.best_of ?? 1) > 1) matches.add(row.match_id);
    if (!listed.has(row.game_id)) hidden += 1;
  }
  return { games: selected.size, matches: matches.size, hidden };
}

/** "5 games selected", and the Best-of-3 matches among them ("Includes 2 Best-of-3 matches"). */
export function gameSelectionText(tally: { games: number; matches: number; hidden: number }): {
  count: string;
  added: string | null;
} {
  const { games, matches, hidden } = tally;
  let added: string | null = null;
  if (matches) {
    added = `Includes ${plural(matches, 'Best-of-3 match', 'Best-of-3 matches')}`;
    if (hidden) added += `, and ${plural(hidden, 'game')} of ${matches === 1 ? 'it' : 'them'} the filters hide`;
  } else if (hidden) {
    added = `Includes ${plural(hidden, 'game')} the filters hide`;
  }
  return { count: `${plural(games, 'game')} selected`, added };
}

/** What goes with deleted games, in words; null when nothing does. */
export function attachedText(counts: { notes: number; bookmarks: number; ai_answers: number; reasons?: number; sideboard_plans?: number }): string | null {
  const parts: string[] = [];
  if (counts.notes) parts.push(`your notes and tags on ${plural(counts.notes, 'game')}`);
  if (counts.reasons) parts.push(`the review reasons on ${plural(counts.reasons, 'game')}`);
  if (counts.bookmarks) parts.push(plural(counts.bookmarks, 'replay bookmark'));
  if (counts.sideboard_plans) parts.push(plural(counts.sideboard_plans, 'sideboard plan'));
  if (counts.ai_answers) parts.push(plural(counts.ai_answers, 'saved AI Coach answer'));
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The line shown after a delete. */
export function deleteResultText(result: DeleteResult, what: 'games' | 'decks'): string {
  const { deleted } = result;
  const games = plural(deleted.games, 'game');
  const head =
    what === 'decks' && deleted.decks
      ? `Deleted ${plural(deleted.decks, 'deck')} and ${deleted.decks === 1 ? 'its' : 'their'} ${games}`
      : `Deleted ${games}`;
  return `${head}. A backup was saved first: ${result.backup.name}.`;
}
