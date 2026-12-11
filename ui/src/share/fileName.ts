/**
 * The name a shared game's files are saved under, the exported video and the
 * PDF report alike: both decks and the date, never a player's name
 * ("gearwright-artifacts-vs-temur-battlecrier-2026-10-27").
 */
import { withoutTags } from './deckName';
import { deckWithoutName } from './names';

const PART_MAX = 40;

/** Lower case ASCII with accents dropped, every run of other characters one hyphen, no hyphen at either end, at most 40 characters. */
export function slugPart(text: string | null | undefined): string {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, PART_MAX)
    .replace(/-+$/g, '');
}

/**
 * `<your deck>-vs-<their deck>-<yyyy-mm-dd>`, without an extension. Every
 * trailing deck tag such as "(X)" is dropped; with no deck name the parts read
 * "my-deck" and "opponent", and a missing date is left out. The caller passes
 * the colours' name for an opponent deck without a name.
 */
export function shareFileBase(yourDeck: string | null | undefined, theirDeck: string | null | undefined, dateIso: string): string {
  const yours = slugPart(withoutTags(yourDeck)) || 'my-deck';
  const theirs = slugPart(withoutTags(theirDeck)) || 'opponent';
  const date = /^\d{4}-\d{2}-\d{2}/.exec(dateIso ?? '')?.[0];
  return [yours, 'vs', theirs, date].filter(Boolean).join('-');
}

/** What a shared game's file name is made from (the game page's payload, or a replay stream). */
export interface FileNameFacts {
  yourDeck: string | null | undefined;
  /** The opponent's deck name as shown, or null. */
  theirDeck: string | null | undefined;
  /** The opponent's colours' name, when their deck has no name (or hiding takes it away). */
  theirColors: string | null | undefined;
  opponentName: string | null | undefined;
  startedAt: string | null | undefined;
}

/**
 * The one base name for a game's video and report. With the opponent's name
 * hidden it is taken out of their deck name (falling back to the colours'
 * name); the player's own deck name is left as they named it.
 */
export function gameFileBase(facts: FileNameFacts, hideOpponentName: boolean): string {
  const deck = String(facts.theirDeck ?? '').trim() || null;
  const theirs = (hideOpponentName ? deckWithoutName(deck, facts.opponentName) : deck) ?? (String(facts.theirColors ?? '').trim() || null);
  return shareFileBase(facts.yourDeck, theirs, facts.startedAt ?? '');
}

/**
 * A base name that arrived from elsewhere (the Share dialog's link to the
 * replay's export) made safe for a file name: the same characters
 * shareFileBase writes, and no longer than three of its parts.
 */
export function safeFileBase(value: string | null | undefined): string | null {
  const out = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
    .replace(/-+$/g, '');
  return out || null;
}

/**
 * A deck report's name, without the extension: `<deck>-report-<yyyy-mm-dd>`,
 * the deck as it is named (its tags kept: "kanister-artifacts-x"),
 * "all-decks" for every deck, and the period's last day. The newest N games
 * (only when they leave games out) add `newest-<N>` before the day, as the
 * games report's name does: `<deck>-report-newest-25-<yyyy-mm-dd>`. Never a
 * player's name: the deck is the player's own.
 */
export function coachFileBase({
  deck,
  until,
  newest,
}: {
  deck: string | null | undefined;
  until: string | null | undefined;
  newest?: number | null;
}): string {
  const name = slugPart(deck) || 'all-decks';
  const cut = newest && newest > 0 ? `newest-${Math.floor(newest)}` : undefined;
  const date = /^\d{4}-\d{2}-\d{2}/.exec(until ?? '')?.[0];
  return safeFileBase([name, 'report', cut, date].filter(Boolean).join('-')) ?? 'deck-report';
}

/** What a games report's name is made from: the page's deck, the games chosen, and the newest game. */
export interface GamesFileFacts {
  /** The deck the page is filtered to; nothing for every deck. */
  deck?: string | null;
  /** The period: "last N days", a From–To range (either end may be missing), or all time with none. */
  days?: number | null;
  since?: string | null;
  until?: string | null;
  /** "Newest N" when the report is the newest N games of all time. */
  newest?: number | null;
  /** Wins or losses only; nothing for both. */
  result?: 'win' | 'loss' | null;
  /** The newest game's start in the report. */
  newestGame?: string | null;
  /** Games picked by hand: how many (`selected-4`), in place of the range; nothing otherwise. */
  picked?: number | null;
}

function isoDay(value: string | null | undefined): string | undefined {
  return /^\d{4}-\d{2}-\d{2}/.exec(value ?? '')?.[0];
}

/**
 * A games report's name, without the extension:
 * `games-<deck>-<range>-<result>-<yyyy-mm-dd>`. The deck only when the page
 * is filtered to one; the range `last-30-days`, `all-time`, `newest-25`, or a
 * From–To range's dates (`2026-03-01-to-2026-04-02`, `from-…`, `to-…`); the
 * result only for wins or losses alone; and the newest game's day, left out
 * after a From–To range, which already names its dates. Games picked by hand
 * read `games-<deck>-selected-4-<yyyy-mm-dd>` (the deck only when every picked
 * game used it). Made safe as the
 * other names are; never a player's name.
 */
export function gamesFileBase(facts: GamesFileFacts): string {
  const deck = slugPart(facts.deck) || null;
  const since = isoDay(facts.since);
  const until = isoDay(facts.until);
  let range: string;
  let dated = true;
  if (facts.picked && facts.picked > 0) range = `selected-${Math.floor(facts.picked)}`;
  else if (facts.newest && facts.newest > 0) range = `newest-${Math.floor(facts.newest)}`;
  else if (since || until) {
    range = since && until ? `${since}-to-${until}` : since ? `from-${since}` : `to-${until}`;
    dated = false;
  } else if (facts.days && facts.days > 0) range = facts.days === 1 ? 'today' : `last-${Math.floor(facts.days)}-days`;
  else range = 'all-time';
  const result = facts.picked ? null : facts.result === 'win' ? 'wins' : facts.result === 'loss' ? 'losses' : null;
  const date = dated ? isoDay(facts.newestGame) : undefined;
  return safeFileBase(['games', deck, range, result, date].filter(Boolean).join('-')) ?? 'games';
}

/**
 * A deck picture's name, without the extension: `<deck>-deck-<yyyy-mm-dd>`,
 * the deck as it is named (its tags kept, as `coachFileBase` keeps them;
 * accents removed) and the day of the list it shows. "my-deck" without a name,
 * and no day without a date. Never a player's name: the deck is the player's own.
 */
export function deckPictureFileBase({ deck, date }: { deck: string | null | undefined; date: string | null | undefined }): string {
  const name = slugPart(deck) || 'my-deck';
  const day = /^\d{4}-\d{2}-\d{2}/.exec(date ?? '')?.[0];
  return safeFileBase([name, 'deck', day].filter(Boolean).join('-')) ?? 'deck';
}
