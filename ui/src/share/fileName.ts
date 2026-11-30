/**
 * The name a shared game's video is saved under: both decks and the date,
 * never a player's name ("kanister-artifacts-vs-temur-battlecrier-2026-10-27").
 */
import { cleanDeckName } from './deckName';

const PART_MAX = 40;

/** Lower case ASCII, every run of other characters one hyphen, no hyphen at either end. */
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
 * `<your deck>-vs-<their deck>-<yyyy-mm-dd>`, without an extension. Trailing
 * deck tags such as "(X)" are dropped; with no deck name the parts read
 * "my-deck" and "opponent", and a missing date is left out. The caller passes
 * the colours' name for an opponent deck without a name.
 */
export function shareFileBase(yourDeck: string | null, theirDeck: string | null, dateIso: string): string {
  const yours = slugPart(cleanDeckName(yourDeck)) || 'my-deck';
  const theirs = slugPart(cleanDeckName(theirDeck)) || 'opponent';
  const date = /^\d{4}-\d{2}-\d{2}/.exec(dateIso ?? '')?.[0];
  return [yours, 'vs', theirs, date].filter(Boolean).join('-');
}
