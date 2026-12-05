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
 * "all-decks" for every deck, and the period's last day. Never a player's
 * name: the deck is the player's own.
 */
export function coachFileBase({ deck, until }: { deck: string | null | undefined; until: string | null | undefined }): string {
  const name = slugPart(deck) || 'all-decks';
  const date = /^\d{4}-\d{2}-\d{2}/.exec(until ?? '')?.[0];
  return safeFileBase([name, 'report', date].filter(Boolean).join('-')) ?? 'deck-report';
}

/**
 * A games report's name, without the extension: `<deck>-games-<yyyy-mm-dd>`,
 * the deck as it is named or "all-decks", and the newest game's day. Made
 * safe as the other names are; never a player's name.
 */
export function gamesFileBase({ deck, newest }: { deck: string | null | undefined; newest: string | null | undefined }): string {
  const name = slugPart(deck) || 'all-decks';
  const date = /^\d{4}-\d{2}-\d{2}/.exec(newest ?? '')?.[0];
  return safeFileBase([name, 'games', date].filter(Boolean).join('-')) ?? 'games-report';
}
