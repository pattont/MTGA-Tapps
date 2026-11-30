/**
 * The words a shared game is posted with: three suggested posts for X, a
 * YouTube title and a description. Every line is true to the recorded game
 * and never makes fun of the opponent. With the opponent's name hidden it
 * appears nowhere, and your own Arena name never does.
 */
import { PRODUCT_NAME, PRODUCT_URL } from '../branding';
import { cleanDeckName } from './deckName';
import {
  endingKind,
  formatInfo,
  isGenericLimitedDeck,
  sideText,
  yourDeckLabel,
  type EndingKind,
  type ShareGame,
  type ShareOutcome,
} from './shareGame';

export const HASHTAG = '#MTGArena';
export const YOUTUBE_TITLE_LIMIT = 100;
export const YOUTUBE_DESCRIPTION_LIMIT = 5000;

export interface Suggestion {
  tag: string;
  text: string;
}

interface Facts {
  outcome: ShareOutcome;
  win: boolean;
  loss: boolean;
  /** Your deck in a sentence: "Kanister Artifacts", "my TRK Sealed deck". */
  deck: string;
  /** Your deck as a name, for titles. */
  label: string;
  /** The opponent in a sentence: their deck, their name and deck, or "my opponent". */
  opp: string;
  oppDeck: string | null;
  name: string | null;
  fmtTitle: string;
  /** " in Ranked Standard", or "" when the deck words already name the event. */
  inFmt: string;
  generic: boolean;
  turns: number | null;
  pl: number | null;
  ol: number | null;
  low: number | null;
  side: string | null;
  mull: string;
  length: string | null;
  minutes: number | null;
  seconds: number | null;
  ending: EndingKind;
  note: string;
  hasReplay: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Every use of `name`, ignoring case, replaced by `by`: inside a longer word
 * too, so no form of the name gets through.
 */
function replaceName(value: string, name: string | null, by: string): string {
  const needle = name?.trim();
  if (!needle) return value;
  const pattern = new RegExp(escapeRegExp(needle), 'gi');
  // The product's own name is never someone's name, whatever a player calls themselves.
  return value
    .split(PRODUCT_NAME)
    .map((part) => part.replace(pattern, by))
    .join(PRODUCT_NAME);
}

/**
 * Your note as it may be shared: your own name never, the opponent's only
 * when it is not hidden.
 */
export function shareableNote(game: ShareGame, hideName: boolean): string {
  let note = game.note.trim();
  if (hideName) note = replaceName(note, game.opponentName, 'my opponent');
  return replaceName(note, game.playerName, 'me').trim();
}

function facts(game: ShareGame, hideName: boolean): Facts {
  const fmt = formatInfo(game.formatLabel);
  const generic = isGenericLimitedDeck(game);
  const oppDeck = game.theirDeck ? cleanDeckName(game.theirDeck) : null;
  const name = !hideName && game.opponentName ? game.opponentName : null;
  const opp = name && oppDeck ? `${name} (${oppDeck})` : (name ?? oppDeck ?? 'my opponent');
  const mulligans = game.mulligans ?? 0;
  const seconds = game.durationSeconds;
  const minutes = seconds === null ? null : Math.max(1, Math.round(seconds / 60));
  return {
    outcome: game.outcome,
    win: game.outcome === 'win',
    loss: game.outcome === 'loss',
    deck: generic && fmt.limited ? `my ${fmt.limited.set} ${fmt.limited.kind} deck` : cleanDeckName(game.yourDeck) || 'my deck',
    label: yourDeckLabel(game),
    opp,
    oppDeck,
    name,
    fmtTitle: fmt.title,
    inFmt: generic || !fmt.phrase ? '' : ` in ${fmt.phrase}`,
    generic,
    turns: game.turns,
    pl: game.yourLife,
    ol: game.theirLife,
    low: game.yourLowestLife,
    side: sideText(game),
    mull:
      mulligans <= 0
        ? ''
        : mulligans === 1
          ? ', after a mulligan'
          : mulligans < 7
            ? `, after mulliganing to ${7 - mulligans}`
            : `, after ${mulligans} mulligans`,
    length: seconds === null ? null : seconds < 90 ? 'about a minute' : `${minutes} minutes`,
    minutes,
    seconds,
    ending: endingKind(game.outcomeReason),
    note: shareableNote(game, hideName),
    hasReplay: game.hasReplay,
  };
}

const end = (s: string) => (/[.!?…)]$/.test(s) ? s : `${s}.`);
/** "my" opening a sentence reads "My". */
const caps = (t: string) => t.replace(/(^|[.!?]\s+|\n)my\b/g, '$1My');
const turnsText = (n: number) => `${n} ${n === 1 ? 'turn' : 'turns'}`;
const known = (n: number | null): n is number => n !== null && Number.isFinite(n);

function played(f: Facts): string {
  if (f.win) return `Won with ${f.deck}`;
  if (f.loss) return `Lost with ${f.deck}`;
  if (f.outcome === 'draw') return `Drew with ${f.deck}`;
  return `Played ${f.deck}`;
}

const tail = (f: Facts) => `${f.side ? `, ${f.side}` : ''}${f.mull}`;

function finalLife(f: Facts): string {
  return known(f.pl) && known(f.ol) ? `Final life: ${f.pl} to ${f.ol}.` : '';
}

/** The last sentence of a recap: how the game ended. */
function how(f: Facts): string {
  const both = known(f.pl) && known(f.ol);
  if (f.win) {
    if (f.ending === 'conceded') return both ? `They conceded at ${f.ol} life; I was on ${f.pl}.` : 'They conceded.';
    if (f.ending === 'left') return both ? `They left the game at ${f.ol} life; I was on ${f.pl}.` : 'They left the game.';
    if (f.ending === 'timeout') return both ? `They timed out at ${f.ol} life; I was on ${f.pl}.` : 'They timed out.';
    if (f.ending === 'poison') return 'Won by poison counters.';
    if (f.ending === 'decked') return 'They drew from an empty library.';
  }
  if (f.loss) {
    if (f.ending === 'conceded') return both ? `I conceded at ${f.pl} life; they were on ${f.ol}.` : 'I conceded.';
    if (f.ending === 'left') return both ? `I left the game at ${f.pl} life; they were on ${f.ol}.` : 'I left the game.';
    if (f.ending === 'timeout') return both ? `I ran out of time at ${f.pl} life; they were on ${f.ol}.` : 'I ran out of time.';
    if (f.ending === 'poison') return 'Lost to poison counters.';
    if (f.ending === 'decked') return 'Lost to an empty library.';
  }
  return finalLife(f);
}

type Template = [tag: string, applies: (f: Facts) => boolean, build: (f: Facts) => string];

const TEMPLATES: Template[] = [
  ['Your note', (f) => f.note.length > 0, (f) => `${end(f.note)}\n\n${played(f)} vs ${f.opp}${known(f.turns) ? `, turn ${f.turns}` : ''}.`],
  [
    'At 1 life',
    (f) => f.win && f.pl === 1,
    (f) => `Won at 1 life. It doesn't get closer than that: ${f.deck} vs ${f.opp}${known(f.turns) ? `, ${turnsText(f.turns)}` : ''}${tail(f)}.`,
  ],
  [
    'Close call',
    (f) => f.win && known(f.pl) && f.pl > 1 && f.pl <= 5,
    (f) => `Won with just ${f.pl} life left. ${f.deck} vs ${f.opp}${known(f.turns) ? `, ${turnsText(f.turns)}` : ''}${tail(f)}.`,
  ],
  [
    'Comeback',
    (f) => f.win && known(f.low) && known(f.pl) && f.low >= 1 && f.low <= 5 && f.low < f.pl,
    (f) => `Down to ${f.low} life and still won. ${f.deck} vs ${f.opp}${known(f.turns) ? `, ${turnsText(f.turns)}` : ''}.`,
  ],
  [
    'Overkill',
    (f) => f.win && known(f.ol) && f.ol <= -5,
    (f) => `Took them all the way to ${f.ol} life. ${f.deck} vs ${f.opp}${known(f.turns) ? `, turn ${f.turns}` : ''}.`,
  ],
  [
    'On time',
    (f) => f.win && f.ending === 'timeout',
    (f) =>
      `${known(f.turns) ? `Win on turn ${f.turns}` : 'Win'}: the opponent's clock ran out${known(f.ol) ? ` with them at ${f.ol} life` : ''}. ${f.deck} vs ${f.opp}.`,
  ],
  [
    'Poisoned',
    (f) => f.loss && f.ending === 'poison',
    (f) =>
      `Poisoned out${known(f.turns) ? ` on turn ${f.turns}` : ''}: ten counters from ${f.opp}. Lost with ${f.deck}${known(f.pl) ? `, still at ${f.pl} life` : ''}.`,
  ],
  [
    'So close',
    (f) => f.loss && known(f.ol) && known(f.pl) && known(f.turns) && f.ol >= 1 && f.ol <= 5,
    (f) => `So close. Lost at ${f.pl} life with them on ${f.ol}, after ${turnsText(f.turns ?? 0)} of ${f.deck} vs ${f.opp}.`,
  ],
  [
    'Fast',
    (f) => f.win && known(f.turns) && f.turns <= 7,
    (f) => {
      const clause = {
        conceded: ', and they conceded',
        left: ', and they left the game',
        timeout: ', and their clock ran out',
        poison: ', by poison counters',
        decked: ', and they decked out',
        life: ', and they hit 0 life',
        other: '',
      }[f.ending];
      return `Over on turn ${f.turns}${f.length ? `, in ${f.length}` : ''}: ${f.deck} vs ${f.opp}${clause}.`;
    },
  ],
  [
    'Long game',
    (f) => (f.win || f.loss) && known(f.turns) && known(f.minutes) && (f.turns >= 16 || (f.seconds ?? 0) >= 600),
    (f) => {
      const grind = `A ${f.turns}-turn, ${f.minutes}-minute grind`;
      if (f.win) return `${grind}: ${f.deck} vs ${f.opp}, and I won it${known(f.pl) ? ` at ${f.pl} life` : ''}.`;
      const at = known(f.pl) ? ` at ${f.pl} life` : '';
      const lost =
        f.ending === 'conceded'
          ? `I conceded${at}`
          : f.ending === 'left'
            ? `I left the game${at}`
            : f.ending === 'poison'
              ? 'Poisoned out'
              : f.ending === 'decked'
                ? 'Decked out'
                : `Lost it${at}`;
      return `${grind} against ${f.opp}. ${lost} with ${f.deck}.`;
    },
  ],
  [
    'Recap',
    () => true,
    (f) => {
      const turns = known(f.turns) ? `: ${turnsText(f.turns)}` : '';
      const lead = `${played(f)} vs ${f.opp}${f.inFmt}${turns}${tail(f)}.`;
      const ending = how(f);
      return ending ? `${lead} ${ending}` : lead;
    },
  ],
  [
    // Offers the video: only for a game that has one.
    'Watch it',
    (f) => f.hasReplay,
    (f) => {
      if (f.loss) {
        return `Lost to ${f.opp}${known(f.turns) ? ` in ${turnsText(f.turns)}` : ''} with ${f.deck}. Here's the whole game: what would you have done differently?`;
      }
      const side = f.side ? `, ${f.side}` : '';
      return known(f.turns)
        ? `${turnsText(f.turns)} of ${f.deck} vs ${f.opp}${side}. Here's the whole game.`
        : `${f.deck} vs ${f.opp}${side}. Here's the whole game.`;
    },
  ],
];

/** Every suggestion that fits the game, in order (the note first). */
export function applicableSuggestions(game: ShareGame, hideName: boolean): Suggestion[] {
  const f = facts(game, hideName);
  return TEMPLATES.filter(([, applies]) => applies(f)).map(([tag, , build]) => ({ tag, text: caps(build(f)) }));
}

/** Three suggested posts: the two that fit best, then the recap. */
export function suggestions(game: ShareGame, hideName: boolean): Suggestion[] {
  const all = applicableSuggestions(game, hideName);
  const recap = all.find((s) => s.tag === 'Recap');
  const chosen = all.filter((s) => s.tag !== 'Recap').slice(0, 2);
  return recap ? [...chosen, recap] : chosen;
}

/** Every suggestion's tag, for tests. */
export const SUGGESTION_TAGS: readonly string[] = TEMPLATES.map(([tag]) => tag);

const noAngles = (s: string) => s.replace(/[<>]/g, '');

function headline(f: Facts): string {
  if (f.win && f.pl === 1) return 'won at 1 life';
  if (f.win && known(f.pl) && f.pl > 1 && f.pl <= 5) return `won at ${f.pl} life`;
  if (f.win && known(f.ol) && f.ol <= -5) return `took them to ${f.ol}`;
  if (f.win && f.ending === 'timeout') return 'won on time';
  if (f.loss && f.ending === 'poison') return 'poisoned out';
  if (f.loss && known(f.ol) && f.ol >= 1 && f.ol <= 5) return `lost with them on ${f.ol}`;
  if (!known(f.turns)) return f.win ? 'win' : f.loss ? 'loss' : f.outcome === 'draw' ? 'draw' : 'full game';
  if (f.win && f.turns <= 7) return `over on turn ${f.turns}`;
  const word = f.win ? 'win' : f.loss ? 'loss' : f.outcome === 'draw' ? 'draw' : null;
  if (!word) return turnsText(f.turns);
  if (f.turns >= 16 || (f.seconds ?? 0) >= 600) return `${f.turns}-turn ${word}`;
  return `${word} in ${turnsText(f.turns)}`;
}

/** "Kanister Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked", at most 100 characters. */
export function youtubeTitle(game: ShareGame, hideName: boolean): string {
  const f = facts(game, hideName);
  const vs = f.name ? `${f.name}'s ${f.oppDeck ?? 'deck'}` : (f.oppDeck ?? 'opponent');
  const head = `${f.label} vs ${vs}: ${headline(f)}`;
  let title = f.generic || !f.fmtTitle ? `${head} | MTG Arena` : `${head} | MTG Arena ${f.fmtTitle}`;
  if (Array.from(title).length > YOUTUBE_TITLE_LIMIT) title = `${head} | MTG Arena`;
  if (Array.from(title).length > YOUTUBE_TITLE_LIMIT) title = `${Array.from(title).slice(0, YOUTUBE_TITLE_LIMIT - 1).join('')}…`;
  return noAngles(title);
}

export const YOUTUBE_BRAND_LINE = `Tracked with ${PRODUCT_NAME} · ${PRODUCT_URL}`;

/** The YouTube description: what happened, your note, then the product line and the hashtag. */
export function youtubeDescription(game: ShareGame, hideName: boolean): string {
  const f = facts(game, hideName);
  const ending = f.win
    ? { conceded: ' They conceded.', left: ' They left the game.', timeout: ' They ran out of time.', poison: ' Won by poison counters.', decked: ' They drew from an empty library.', life: '', other: '' }[f.ending]
    : f.loss
      ? { conceded: ' I conceded.', left: ' I left the game.', timeout: ' I ran out of time.', poison: ' Ended by poison counters.', decked: ' Lost to an empty library.', life: '', other: '' }[f.ending]
      : '';
  const length = known(f.turns) ? (f.length ? `${turnsText(f.turns)} in ${f.length}.` : `${turnsText(f.turns)}.`) : f.length ? `${f.length[0].toUpperCase()}${f.length.slice(1)}.` : '';
  const second = [length, finalLife(f)].filter(Boolean).join(' ') + ending;
  const lines = [caps(`${played(f)} vs ${f.opp}${f.inFmt}${tail(f)}.`)];
  if (second.trim()) lines.push(second.trim());
  if (f.note) lines.push(`My note: ${end(f.note)}`);
  return noAngles(`${lines.join('\n')}\n\n${YOUTUBE_BRAND_LINE}\n${HASHTAG}`);
}

/** The dialog's one-line summary, in parts: result, decks, format, turns. */
export function shareSummary(game: ShareGame): { result: string; decks: string; format: string; turns: string | null } {
  const result = { win: 'Win', loss: 'Loss', draw: 'Draw', unknown: 'Result unknown' }[game.outcome];
  const yours = cleanDeckName(game.yourDeck) || 'Unknown deck';
  const theirs = game.theirDeck ? cleanDeckName(game.theirDeck) : 'Unknown deck';
  return {
    result,
    decks: `${yours} vs ${theirs}`,
    format: formatInfo(game.formatLabel).short,
    turns: known(game.turns) ? turnsText(game.turns) : null,
  };
}
