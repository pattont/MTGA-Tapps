/**
 * Settings → Review reasons: the pure rules of the card (which reasons a side
 * lists, the filters, the words of its confirmations) and the link to it.
 */
import type { ReasonDetail, ReasonEntry, ReviewSide } from './reviewApi';
import { fold } from './reviewModel';

/** The card's element id: `#/settings?section=<id>` scrolls to it. */
export const REASONS_SECTION_ID = 'settings-review-reasons';

/** The address of Settings → Review reasons, opened on a side. */
export function reasonSettingsHash(side: ReviewSide = 'loss'): string {
  return `#/settings?section=${REASONS_SECTION_ID}${side === 'win' ? '&side=win' : ''}`;
}

/** The side a Settings address asks for (`&side=win`), losses otherwise. */
export function sideFromHash(hash: string): ReviewSide {
  return new URLSearchParams(hash.split('?')[1] ?? '').get('side') === 'win' ? 'win' : 'loss';
}

export type ReasonFilter = 'all' | 'hidden' | 'tags' | 'similar';

export function hiddenOn(reason: ReasonEntry, side: ReviewSide): boolean {
  return side === 'loss' ? reason.hidden_loss : reason.hidden_win;
}

export function gamesOn(reason: ReasonEntry, side: ReviewSide): number {
  return side === 'loss' ? reason.losses : reason.wins;
}

/** The reasons a side lists (deleted built-in ones aside), built-in first, each part alphabetical. */
export function listedOn(reasons: readonly ReasonEntry[], side: ReviewSide): ReasonEntry[] {
  return reasons.filter((reason) => !reason.deleted && reason.sides.includes(side));
}

/** The built-in reasons of a side the player deleted: offered back under the list. */
export function deletedOn(reasons: readonly ReasonEntry[], side: ReviewSide): ReasonEntry[] {
  return reasons.filter((reason) => reason.deleted && reason.sides.includes(side));
}

export function filteredReasons(reasons: readonly ReasonEntry[], side: ReviewSide, filter: ReasonFilter): ReasonEntry[] {
  const listed = listedOn(reasons, side);
  if (filter === 'hidden') return listed.filter((reason) => hiddenOn(reason, side));
  if (filter === 'tags') return listed.filter((reason) => reason.origin === 'tags');
  if (filter === 'similar') return listed.filter((reason) => similarTo(reason, reasons, side) !== null);
  return listed;
}

/** How many reasons each filter holds on a side. */
export function filterCounts(reasons: readonly ReasonEntry[], side: ReviewSide): Record<ReasonFilter, number> {
  return {
    all: filteredReasons(reasons, side, 'all').length,
    hidden: filteredReasons(reasons, side, 'hidden').length,
    tags: filteredReasons(reasons, side, 'tags').length,
    similar: filteredReasons(reasons, side, 'similar').length,
  };
}

export function gamesText(count: number, side: ReviewSide): string {
  if (side === 'loss') return `${count} ${count === 1 ? 'loss' : 'losses'}`;
  return `${count} ${count === 1 ? 'win' : 'wins'}`;
}

/** "4 losses and 1 win", "4 losses", "no games". */
export function bothSidesText(losses: number, wins: number): string {
  const parts = [losses ? gamesText(losses, 'loss') : '', wins ? gamesText(wins, 'win') : ''].filter(Boolean);
  return parts.length ? parts.join(' and ') : 'no games';
}

/** The delete confirmation's sentences, from what the tracker counted. */
export function deleteLines(detail: ReasonDetail): string[] {
  const games = detail.losses + detail.wins;
  const lines = [
    games
      ? `Removes ${detail.label} from ${bothSidesText(detail.losses, detail.wins)}.`
      : `${detail.label} is on no games.`,
  ];
  if (detail.back_to_review) {
    lines.push(
      detail.back_to_review === games
        ? games === 1
          ? 'That game goes back to To review.'
          : `All ${games} go back to To review.`
        : `${detail.back_to_review} of them ${detail.back_to_review === 1 ? 'goes' : 'go'} back to To review.`,
    );
  }
  if (detail.suggested) lines.push('The tracker will stop suggesting it.');
  return lines;
}

/** The merge confirmation, from the server's refusal: "Flood already exists. Move SUPERFLOOD's 2 losses to Flood?". */
export function mergeQuestion(source: string, target: string, losses: number, wins: number): string {
  const games = losses + wins;
  const moved = games ? `Move ${source}'s ${bothSidesText(losses, wins)} to ${target}?` : `Make ${source} part of ${target}?`;
  return `${target} already exists. ${moved}`;
}

/** localStorage: the "Your tags are now reasons" note was closed. */
export const TAGS_NOTE_STORAGE_KEY = 'tapps.review.tagsConverted';

/** "Your tags are now reasons: 6 shown, 18 hidden." (null with none). */
export function tagsConvertedText(converted: { shown: number; hidden: number } | undefined): string | null {
  if (!converted || converted.shown + converted.hidden === 0) return null;
  const parts = [converted.shown ? `${converted.shown} shown` : '', converted.hidden ? `${converted.hidden} hidden` : ''];
  return `Your tags are now reasons: ${parts.filter(Boolean).join(', ')}.`;
}

/** A list cut into `count` columns read downwards, the first the longer. */
export function inColumns<T>(items: readonly T[], count: number): T[][] {
  const size = Math.ceil(items.length / count);
  const columns: T[][] = [];
  for (let start = 0; start < items.length; start += size || 1) columns.push(items.slice(start, start + size));
  return columns;
}

// --- look-alikes ---------------------------------------------------------------

/** How many single-letter edits turn one text into the other (stopping past `limit`). */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The shortest name another may hold inside it ("flood" in "superflood"). */
const INSIDE_MIN = 4;
/** The shortest names compared letter by letter ("missplay" against "misplay"). */
const TYPO_MIN = 5;

/**
 * The reason of the side this one of yours looks like, or null: its name holds
 * the other's ("SUPERFLOOD" holds Flood, "ShufflerHosed" holds Shuffler), or
 * the two differ by a letter (two from nine letters up). Only a reason you
 * made is ever pointed at another, and of two look-alikes of yours the one on
 * fewer games is (the first by name on a tie), so a pair shows it once. A
 * built-in reason is offered before one of yours, then the one on more games.
 */
export function similarTo(reason: ReasonEntry, reasons: readonly ReasonEntry[], side: ReviewSide): ReasonEntry | null {
  if (!reason.own || reason.deleted) return null;
  const key = fold(reason.label);
  const games = (item: ReasonEntry) => item.losses + item.wins;
  let best: ReasonEntry | null = null;
  for (const other of listedOn(reasons, side)) {
    const otherKey = fold(other.label);
    if (other === reason || !otherKey || otherKey === key) continue;
    const inside = otherKey.length >= INSIDE_MIN && otherKey.length < key.length && key.includes(otherKey);
    const shorter = Math.min(key.length, otherKey.length);
    const limit = shorter >= 9 ? 2 : 1;
    const typo = shorter >= TYPO_MIN && editDistance(key, otherKey, limit) <= limit;
    if (!inside && !typo) continue;
    if (!inside && other.own) {
      // Two of yours a letter apart: only the lesser one is pointed at the other.
      const more = games(reason) - games(other);
      if (more > 0 || (more === 0 && reason.label.localeCompare(other.label) < 0)) continue;
    }
    if (
      best === null ||
      Number(best.own) - Number(other.own) > 0 ||
      (best.own === other.own && games(other) > games(best))
    ) {
      best = other;
    }
  }
  return best;
}

/** The reasons of the side another can be merged into: every other one listed there. */
export function mergeTargets(reason: ReasonEntry, reasons: readonly ReasonEntry[], side: ReviewSide): ReasonEntry[] {
  return listedOn(reasons, side).filter((other) => other !== reason);
}
