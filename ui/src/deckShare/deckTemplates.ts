/**
 * The words a shared deck is posted with: up to three suggested posts for X,
 * the default first, in the game posts' voice (first person, plain, no emoji,
 * no exclamation marks). Every number comes from the deck page's facts
 * (`deckFacts.ts`); a win rate is printed only over five or more decided
 * games, and draws and unfinished games are in no rate. Each post fits X's
 * 280 with the product line and the hashtag on: a long deck name is cut at a
 * word with "…". No player's name is anywhere in the facts, so none can be in
 * a post.
 */
import { X_POST_LIMIT, composePost, xLength } from '../share/xPost';
import {
  RATE_MIN_DECIDED,
  RECORD_MIN_DECIDED,
  decided,
  recordText,
  winRate,
  type DeckShareFacts,
  type WinLossFact,
} from './deckFacts';

export interface DeckSuggestion {
  tag: string;
  text: string;
}

const inFormat = (f: DeckShareFacts) => (f.format ? ` in ${f.format}` : '');
const inPeriod = (f: DeckShareFacts) => (f.period ? ` ${f.period}` : '');
const gamesText = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`;
const total = (f: DeckShareFacts): WinLossFact => ({ wins: f.wins, losses: f.losses });

type Template = [tag: string, applies: (f: DeckShareFacts) => boolean, build: (f: DeckShareFacts, deck: string) => string];

const TEMPLATES: Template[] = [
  [
    'Record',
    (f) => decided(total(f)) >= RECORD_MIN_DECIDED,
    (f, deck) => {
      const lead = `I'm ${recordText(f)} with ${deck}${inFormat(f)}${inPeriod(f)}.`;
      const rate = winRate(total(f));
      return rate === null ? `${lead} ${gamesText(f.games)} so far.` : `${lead} That's a ${rate}% win rate over ${gamesText(f.games)}.`;
    },
  ],
  [
    'Matchups',
    (f) => decided(total(f)) >= RECORD_MIN_DECIDED && f.best !== null,
    (f, deck) => {
      const best = f.best!;
      const tough = f.toughest ? ` and my toughest is ${f.toughest.name} at ${recordText(f.toughest)}` : '';
      return `With ${deck}${inPeriod(f)}, my best matchup is ${best.name} at ${recordText(best)}${tough}.`;
    },
  ],
  [
    'Play and draw',
    (f) =>
      decided(total(f)) >= RECORD_MIN_DECIDED &&
      f.play !== null &&
      f.draw !== null &&
      decided(f.play) >= RATE_MIN_DECIDED &&
      decided(f.draw) >= RATE_MIN_DECIDED,
    (f, deck) => {
      const play = f.play!;
      const draw = f.draw!;
      return `With ${deck}${inPeriod(f)}, I win ${winRate(play)}% on the play (${recordText(play)}) and ${winRate(draw)}% on the draw (${recordText(draw)}).`;
    },
  ],
];

/** Under `RECORD_MIN_DECIDED` decided games: the deck's name and nothing to measure it by. */
const PLAIN: Template = ['Deck', () => true, (f, deck) => `I've been playing ${deck}${inFormat(f)}.`];

const fits = (text: string) => xLength(composePost(text, { link: '', brandLine: true, hashtag: true })) <= X_POST_LIMIT;

/**
 * The post with the whole deck name, else the name cut at a word with "…"
 * until it fits; null when even "my deck" does not (the post is not offered).
 */
function fitted(build: Template[2], f: DeckShareFacts): string | null {
  const whole = build(f, f.deck);
  if (fits(whole)) return whole;
  const words = f.deck.split(/(\s+)/);
  for (let keep = words.length - 1; keep > 0; keep -= 1) {
    const cut = words.slice(0, keep).join('').replace(/[\s.,;:!?…-]+$/u, '');
    if (cut && fits(build(f, `${cut}…`))) return build(f, `${cut}…`);
  }
  // A single word too long for a post: cut it by characters.
  const chars = Array.from(f.deck);
  for (let keep = chars.length - 1; keep > 0; keep -= 1) {
    const text = build(f, `${chars.slice(0, keep).join('').trimEnd()}…`);
    if (fits(text)) return text;
  }
  const plain = build(f, 'my deck');
  return fits(plain) ? plain : null;
}

/** The suggested posts, the default first: Record, then Matchups and Play and draw when the facts hold them. */
export function deckSuggestions(f: DeckShareFacts): DeckSuggestion[] {
  const list = TEMPLATES.filter(([, applies]) => applies(f));
  return (list.length ? list : [PLAIN])
    .map(([tag, , build]) => ({ tag, text: fitted(build, f) }))
    .filter((item): item is DeckSuggestion => item.text !== null);
}

/** Every suggestion's tag, for tests. */
export const DECK_SUGGESTION_TAGS: readonly string[] = [...TEMPLATES.map(([tag]) => tag), PLAIN[0]];

/** The dialog's line under its title and the picture's: "Standard · 112–80 · 58%". */
export function deckSummaryParts(f: DeckShareFacts): string[] {
  const parts: string[] = [];
  if (f.formatTitle) parts.push(f.formatTitle);
  if (f.games > 0) parts.push(recordText(f));
  const rate = winRate(total(f));
  if (rate !== null) parts.push(`${rate}%`);
  if (f.periodLabel) parts.push(f.periodLabel);
  return parts;
}
