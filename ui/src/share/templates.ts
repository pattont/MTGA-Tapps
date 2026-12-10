/**
 * The words a shared game is posted with: three suggested posts for X, a
 * YouTube title and a description. Every line is true to the recorded game
 * and never makes fun of the opponent. With the opponent's name hidden it
 * appears nowhere, and your own Arena name never does.
 */
import { PRODUCT_NAME, PRODUCT_URL } from '../branding';
import { cleanDeckName } from './deckName';
import { endReason, firstPerson, type EndKind, type EndReason } from './endReason';
import { scrubNames } from './names';
import { formatInfo, isGenericLimitedDeck, shownOpponentDeck, sideText, yourDeckLabel, type ShareGame, type ShareOutcome } from './shareGame';
import { HASHTAG, X_POST_LIMIT, composePost, xLength } from './xPost';

export { HASHTAG };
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
  /** Your deck in a sentence: "Gearwright Artifacts", "my TRK Sealed deck". */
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
  /** How it ended, as stored and worded for everything shared (share/endReason). */
  reason: EndReason | null;
  kind: EndKind | null;
  /** The reason in your words when it fits the result: "They conceded", "I timed out". */
  mine: string | null;
  note: string;
  hasReplay: boolean;
}

/**
 * Your note as it may be shared: your own name never, the opponent's only
 * when it is not hidden (share/names, the PDF report's rule too).
 */
export function shareableNote(game: ShareGame, hideName: boolean): string {
  return scrubNames(game.note.trim(), {
    opponentName: game.opponentName,
    playerName: game.playerName,
    hideOpponentName: hideName,
  }).trim();
}

function facts(game: ShareGame, hideName: boolean): Facts {
  const fmt = formatInfo(game.formatLabel);
  const generic = isGenericLimitedDeck(game);
  const shownDeck = shownOpponentDeck(game.theirDeck, game.theirColors, game.opponentName, hideName);
  const oppDeck = shownDeck ? cleanDeckName(shownDeck) : null;
  const name = !hideName && game.opponentName ? game.opponentName : null;
  const opp = name && oppDeck ? `${name} (${oppDeck})` : (name ?? oppDeck ?? 'my opponent');
  const mulligans = game.mulligans ?? 0;
  const seconds = game.durationSeconds;
  const minutes = seconds === null ? null : Math.max(1, Math.round(seconds / 60));
  const reason = endReason(game.outcomeReason, game.outcome);
  const match = game.matchGame ? `, ${game.matchGame.toLowerCase()}` : '';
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
    inFmt: `${generic || !fmt.phrase ? '' : ` in ${fmt.phrase}`}${match}`,
    generic,
    // One turn number per game: none at all when the event log disagrees with it.
    turns: game.turnsAgree ? game.turns : null,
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
    reason,
    kind: reason?.kind ?? null,
    mine: firstPerson(reason, game.outcome),
    note: shareableNote(game, hideName),
    hasReplay: game.hasReplay,
  };
}

const end = (s: string) => (/[.!?…)]$/.test(s) ? s : `${s}.`);

/**
 * Your note, then `after`, shortened at a word boundary with "…" so the post,
 * with the product line and the hashtag on, fits X's 280. The whole note is
 * one edit away in the box.
 */
function fitNote(note: string, after: string): string {
  const fits = (text: string) => xLength(composePost(text, { link: '', brandLine: true, hashtag: true })) <= X_POST_LIMIT;
  const whole = `${end(note)}${after}`;
  if (fits(whole)) return whole;
  const words = note.split(/(\s+)/);
  for (let keep = words.length - 1; keep > 0; keep -= 1) {
    const cut = words.slice(0, keep).join('').replace(/[\s.,;:!?…-]+$/u, '');
    if (cut && fits(`${cut}…${after}`)) return `${cut}…${after}`;
  }
  return after.trimStart();
}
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
  if (f.mine && (f.win || f.loss)) {
    if (f.kind === 'conceded' || f.kind === 'left' || f.kind === 'timeout') {
      if (!known(f.pl) || !known(f.ol)) return `${f.mine}.`;
      return f.win ? `${f.mine} at ${f.ol} life; I was on ${f.pl}.` : `${f.mine} at ${f.pl} life; they were on ${f.ol}.`;
    }
    if (f.kind !== 'life') return `${f.mine}.`;
  }
  if (f.outcome === 'draw' && /forced/.test(f.reason?.text ?? '')) return `${f.reason?.text}.`;
  if (f.outcome === 'unknown') return 'The result was not recorded.';
  return finalLife(f);
}

/** "they conceded" inside a sentence ("I" stays "I"). */
const lower = (s: string) => (s.startsWith('I ') ? s : s[0].toLowerCase() + s.slice(1));

type Template = [tag: string, applies: (f: Facts) => boolean, build: (f: Facts) => string];

const TEMPLATES: Template[] = [
  ['Your note', (f) => f.note.length > 0, (f) => fitNote(f.note, `\n\n${played(f)} vs ${f.opp}${known(f.turns) ? `, turn ${f.turns}` : ''}.`)],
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
    (f) => f.win && f.kind === 'timeout' && f.mine !== null,
    (f) =>
      `${known(f.turns) ? `Win on turn ${f.turns}` : 'Win'}: ${lower(f.mine ?? '')}${known(f.ol) ? ` at ${f.ol} life` : ''}. ${f.deck} vs ${f.opp}.`,
  ],
  [
    'Poisoned',
    (f) => f.loss && f.kind === 'poison' && f.mine !== null,
    (f) =>
      `Poisoned out${known(f.turns) ? ` on turn ${f.turns}` : ''}: ${lower(f.mine ?? '')} from ${f.opp}. Lost with ${f.deck}${known(f.pl) ? `, still at ${f.pl} life` : ''}.`,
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
      const clause = f.mine && f.kind !== 'other' ? `, and ${lower(f.mine)}` : '';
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
        f.mine && (f.kind === 'conceded' || f.kind === 'left' || f.kind === 'timeout')
          ? `${f.mine}${at}`
          : f.mine && (f.kind === 'poison' || f.kind === 'decked')
            ? f.mine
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
    // Offers the video: only for a game that has one and a turn count the log agrees with.
    // It never claims the whole game (an export can be cut at 20 minutes) and is never the default.
    'Watch it',
    (f) => f.hasReplay && known(f.turns),
    (f) => {
      if (f.loss) {
        return `Lost to ${f.opp} in ${turnsText(f.turns ?? 0)} with ${f.deck}. Here's the replay: what would you have done differently?`;
      }
      const side = f.side ? `, ${f.side}` : '';
      return `${turnsText(f.turns ?? 0)} of ${f.deck} vs ${f.opp}${side}. Here's the replay.`;
    },
  ],
];

const postFits = (text: string) => xLength(composePost(text, { link: '', brandLine: true, hashtag: true })) <= X_POST_LIMIT;

/** The facts with the opponent's deck named `oppDeck` (the name beside it kept). */
function withOppDeck(f: Facts, oppDeck: string): Facts {
  return { ...f, oppDeck, opp: f.name ? `${f.name} (${oppDeck})` : oppDeck };
}

/** A name cut a word at a time with "…", longest first ("Tymna the Weaver / Thrasios…"). */
function shorterNames(name: string): string[] {
  const words = name.split(/(\s+)/);
  const out: string[] = [];
  for (let keep = words.length - 1; keep > 0; keep -= 1) {
    const cut = words.slice(0, keep).join('').replace(/[\s.,;:!?…\-/&]+$/u, '');
    if (cut && !out.includes(`${cut}…`)) out.push(`${cut}…`);
  }
  return out;
}

/**
 * A template's post as it fits X's 280 with the product line and the hashtag
 * on: whole, else with the opponent's deck (a Brawl partner pair) cut at a
 * word with "…"; null when even that is too long (the post is left out). The
 * recap is always offered, so the dialog has a post.
 */
function fittedPost(f: Facts, tag: string, build: (f: Facts) => string): string | null {
  const whole = caps(build(f));
  if (postFits(whole)) return whole;
  for (const cut of f.oppDeck ? shorterNames(f.oppDeck) : []) {
    const text = caps(build(withOppDeck(f, cut)));
    if (postFits(text)) return text;
  }
  return tag === 'Recap' ? whole : null;
}

/** Every suggestion that fits the game, in order (the note first). */
export function applicableSuggestions(game: ShareGame, hideName: boolean): Suggestion[] {
  const f = facts(game, hideName);
  return TEMPLATES.filter(([, applies]) => applies(f)).flatMap(([tag, , build]) => {
    const text = fittedPost(f, tag, build);
    return text === null ? [] : [{ tag, text }];
  });
}

/**
 * Up to three suggested posts, the first the default: the two that stand out
 * (your note first), then the recap; "Watch it" fills a free place after the
 * recap and is never the default. With nothing standing out the recap leads.
 */
export function suggestions(game: ShareGame, hideName: boolean): Suggestion[] {
  const all = applicableSuggestions(game, hideName);
  const recap = all.find((s) => s.tag === 'Recap');
  const watch = all.find((s) => s.tag === 'Watch it');
  const standouts = all.filter((s) => s !== recap && s !== watch).slice(0, 2);
  const list = [...standouts, ...(recap ? [recap] : [])];
  if (watch && list.length < 3) list.push(watch);
  return list;
}

/** Every suggestion's tag, for tests. */
export const SUGGESTION_TAGS: readonly string[] = TEMPLATES.map(([tag]) => tag);

const noAngles = (s: string) => s.replace(/[<>]/g, '');

function headline(f: Facts): string {
  if (f.win && f.pl === 1) return 'won at 1 life';
  if (f.win && known(f.pl) && f.pl > 1 && f.pl <= 5) return `won at ${f.pl} life`;
  if (f.win && known(f.ol) && f.ol <= -5) return `took them to ${f.ol}`;
  if (f.win && f.kind === 'timeout') return 'won on time';
  if (f.loss && f.kind === 'poison') return 'poisoned out';
  if (f.loss && known(f.ol) && f.ol >= 1 && f.ol <= 5) return `lost with them on ${f.ol}`;
  if (!known(f.turns)) return f.win ? 'win' : f.loss ? 'loss' : f.outcome === 'draw' ? 'draw' : 'full game';
  if (f.win && f.turns <= 7) return `over on turn ${f.turns}`;
  const word = f.win ? 'win' : f.loss ? 'loss' : f.outcome === 'draw' ? 'draw' : null;
  if (!word) return turnsText(f.turns);
  if (f.turns >= 16 || (f.seconds ?? 0) >= 600) return `${f.turns}-turn ${word}`;
  return `${word} in ${turnsText(f.turns)}`;
}

/** "Gearwright Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked", at most 100 characters. */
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
  const ending =
    f.mine && (f.win || f.loss) && f.kind !== 'life'
      ? ` ${f.mine}.`
      : f.outcome === 'draw' && /forced/.test(f.reason?.text ?? '')
        ? ` ${f.reason?.text}.`
        : f.outcome === 'unknown'
          ? ' The result was not recorded.'
          : '';
  const length = known(f.turns) ? (f.length ? `${turnsText(f.turns)} in ${f.length}.` : `${turnsText(f.turns)}.`) : f.length ? `${f.length[0].toUpperCase()}${f.length.slice(1)}.` : '';
  const second = [length, finalLife(f)].filter(Boolean).join(' ') + ending;
  const lines = [caps(`${played(f)} vs ${f.opp}${f.inFmt}${tail(f)}.`)];
  if (second.trim()) lines.push(second.trim());
  if (f.note) lines.push(`My note: ${end(f.note)}`);
  return noAngles(`${lines.join('\n')}\n\n${YOUTUBE_BRAND_LINE}\n${HASHTAG}`);
}

/** The dialog's one-line summary, in parts: result, decks, format, turns. */
export function shareSummary(game: ShareGame, hideName = true): { result: string; decks: string; format: string; turns: string | null } {
  // The report's result tile says the same: WIN, LOSS, DRAW, or "Result not recorded".
  const result = { win: 'Win', loss: 'Loss', draw: 'Draw', unknown: 'Result not recorded' }[game.outcome];
  const yours = cleanDeckName(game.yourDeck) || 'Unknown deck';
  const shown = shownOpponentDeck(game.theirDeck, game.theirColors, game.opponentName, hideName);
  const theirs = shown ? cleanDeckName(shown) : 'Unknown deck';
  return {
    result,
    decks: `${yours} vs ${theirs}`,
    format: [formatInfo(game.formatLabel).short, game.matchGame].filter(Boolean).join(' · '),
    turns: known(game.turns) ? turnsText(game.turns) : null,
  };
}
