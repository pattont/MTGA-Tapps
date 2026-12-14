/**
 * Settings → Review reasons: the pure rules of the card (which reasons a side
 * lists, the filters, the words of its confirmations) and the link to it.
 */
import type { ReasonDetail, ReasonEntry, ReviewSide } from './reviewApi';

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

export type ReasonFilter = 'all' | 'hidden' | 'tags';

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
  return listed;
}

/** How many reasons each filter holds on a side. */
export function filterCounts(reasons: readonly ReasonEntry[], side: ReviewSide): Record<ReasonFilter, number> {
  return {
    all: filteredReasons(reasons, side, 'all').length,
    hidden: filteredReasons(reasons, side, 'hidden').length,
    tags: filteredReasons(reasons, side, 'tags').length,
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
