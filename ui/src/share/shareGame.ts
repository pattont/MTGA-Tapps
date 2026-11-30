/**
 * The facts a shared game's text is written from, read once from the game
 * page's payload. Everything here is what the tracker recorded; the text
 * templates (share/templates) never add anything the game did not show.
 */
import type { GameDetail } from '../api';
import { colorComboLabel } from '../colorCombos';
import { ON_THE_DRAW, ON_THE_PLAY } from '../playDrawShare';
import { replayState } from '../replayAvailability';
import { cleanDeckName } from './deckName';

export type ShareOutcome = 'win' | 'loss' | 'draw' | 'unknown';

export interface ShareGame {
  gameId: string;
  outcome: ShareOutcome;
  outcomeReason: string | null;
  formatLabel: string;
  turns: number | null;
  durationSeconds: number | null;
  startedAt: string;
  wentFirst: boolean | null;
  mulligans: number | null;
  /** Your deck's name as recorded (tags included; the text drops them). */
  yourDeck: string | null;
  /** The opponent's deck as the game page names it, else its colours' name. */
  theirDeck: string | null;
  opponentName: string | null;
  /** Your own Arena name: only ever used to keep it out of shared text. */
  playerName: string | null;
  yourLife: number | null;
  theirLife: number | null;
  yourLowestLife: number | null;
  note: string;
  /** Whether the game has a replay, so a video of it can be posted. */
  hasReplay: boolean;
  /** A Bo3 game's place in its match: "Game 2 of 3", "Game 2"; null for Bo1. */
  matchGame: string | null;
}

function text(value: string | null | undefined): string | null {
  const trimmed = String(value ?? '').trim();
  return trimmed ? trimmed : null;
}

/** A count the game did not record reads as unknown: a game with no events has 0 turns. */
function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function outcomeOf(value: string | null | undefined): ShareOutcome {
  return value === 'win' || value === 'loss' || value === 'draw' ? value : 'unknown';
}

/**
 * The opponent's deck as the game page names it (the shown name, else Deck
 * AI's), else its colours' name; null when nothing is known. The report and
 * the posts both name it this way.
 */
export function opponentDeckName(detail: Pick<GameDetail, 'opponent'>): string | null {
  const { opponent } = detail;
  const shown = opponent.deck_label !== undefined ? text(opponent.deck_label) : text(opponent.deck_archetype);
  return shown ?? text(opponent.color_label) ?? colorComboLabel(opponent.colors);
}

/** A Bo3 game's place in its match, as the report and the dialog both say it: "Game 2 of 3", or "Game 2". */
export function matchGameText(detail: Pick<GameDetail, 'game' | 'match_games'>): string | null {
  const number = detail.game.game_number;
  if ((detail.game.best_of ?? 1) < 2 || !number) return null;
  const games = detail.match_games?.length ?? 0;
  return games >= number ? `Game ${number} of ${games}` : `Game ${number}`;
}

export function shareGameFromDetail(detail: GameDetail): ShareGame {
  const { game, player, opponent } = detail;
  const theirDeck =
    opponentDeckName(detail) ?? text(opponent.commanders?.map((commander) => commander.card_name).join(' & '));
  const lives = (detail.life_curve ?? []).map((point) => point.player_life).filter((life) => Number.isFinite(life));
  const yourLife = player.ending_life ?? null;
  if (yourLife !== null) lives.push(yourLife);
  return {
    gameId: game.game_id,
    outcome: outcomeOf(game.outcome),
    outcomeReason: text(game.outcome_reason),
    formatLabel: game.format_label ?? '',
    turns: positive(game.total_turns),
    durationSeconds: positive(game.duration_seconds),
    startedAt: game.started_at ?? '',
    wentFirst: player.went_first === 1 ? true : player.went_first === 0 ? false : null,
    mulligans: player.mulligans ?? null,
    yourDeck: text(player.deck_name),
    theirDeck,
    opponentName: text(opponent.display_name),
    playerName: text(player.display_name),
    yourLife,
    theirLife: opponent.ending_life ?? null,
    yourLowestLife: lives.length ? Math.min(...lives) : null,
    note: String(detail.annotation?.note ?? '').trim(),
    hasReplay: replayState(game.replay) !== 'unavailable',
    matchGame: matchGameText(detail),
  };
}

export interface FormatInfo {
  /** For the dialog's summary and the report's header: "Standard BO1 · Ranked", "Sealed · TRK". */
  short: string;
  /** Inside a sentence: "Ranked Standard", "Casual Standard BO3", "TRK Sealed". */
  phrase: string;
  /** In a video title: "Standard Ranked", "Standard Casual BO3". */
  title: string;
  /** Limited events ("Premier Draft - MSH"): the event and its set. */
  limited: { kind: string; set: string } | null;
}

/** "Unranked" queues read as "Casual", the way the deck records say it. */
function queueWord(value: string | undefined): 'Ranked' | 'Casual' | null {
  if (value === 'Ranked') return 'Ranked';
  if (value === 'Unranked') return 'Casual';
  return null;
}

export function formatInfo(label: string | null | undefined): FormatInfo {
  const raw = String(label ?? '').trim();
  const bestOf = /^(.*?)\s+Best-of-(\d)(?:\s*\((Ranked|Unranked)\))?$/.exec(raw);
  if (bestOf) {
    const [, base, games, queue] = bestOf;
    const word = queueWord(queue);
    // BO1 / BO3, the way the dashboard writes them (format.boFormatLabel).
    const bo3 = games === '3' ? ' BO3' : '';
    return {
      short: `${base} BO${games}${word ? ` · ${word}` : ''}`,
      phrase: `${word ? `${word} ` : ''}${base}${bo3}`,
      title: `${base}${word ? ` ${word}` : ''}${bo3}`,
      limited: null,
    };
  }
  const queued = /^(.*?)\s*\((Ranked|Unranked)\)$/.exec(raw);
  if (queued) {
    const [, base, queue] = queued;
    const word = queueWord(queue);
    return { short: `${base} · ${word}`, phrase: `${word} ${base}`, title: `${base} ${word}`, limited: null };
  }
  const limited = /^(.*?)\s+-\s+([A-Z0-9]{2,5})$/.exec(raw);
  if (limited) {
    const [, kind, set] = limited;
    return { short: `${kind} · ${set}`, phrase: `${set} ${kind}`, title: `${set} ${kind}`, limited: { kind, set } };
  }
  return { short: raw, phrase: raw, title: raw, limited: null };
}

/** Arena's placeholder name for a limited pool ("Sealed Deck", "Draft Deck"). */
export function isGenericLimitedDeck(game: ShareGame): boolean {
  return Boolean(formatInfo(game.formatLabel).limited) && /^(sealed|draft) deck$/i.test(game.yourDeck ?? '');
}

/** Your deck as a name: "Kanister Artifacts", "TRK Sealed" for a limited pool. */
export function yourDeckLabel(game: ShareGame): string {
  const limited = formatInfo(game.formatLabel).limited;
  if (limited && isGenericLimitedDeck(game)) return `${limited.set} ${limited.kind}`;
  return cleanDeckName(game.yourDeck) || 'My deck';
}

/** "On the play" / "On the draw" in a sentence, or null when unknown. */
export function sideText(game: ShareGame): string | null {
  if (game.wentFirst === null) return null;
  return (game.wentFirst ? ON_THE_PLAY : ON_THE_DRAW).toLowerCase();
}


/** True when `name` appears in `value`, ignoring case. */
export function mentionsName(value: string, name: string | null | undefined): boolean {
  const needle = String(name ?? '').trim().toLowerCase();
  return needle.length > 0 && value.toLowerCase().includes(needle);
}

/** The opening hand's cards, by kind, for the PDF tab's drawing: lands, creatures, other spells. */
export type HandCardKind = 'land' | 'creature' | 'spell';

export function handCardKind(typeCategory: string | null | undefined): HandCardKind {
  const value = String(typeCategory ?? '').toLowerCase();
  if (value.includes('land')) return 'land';
  if (value.includes('creature')) return 'creature';
  return 'spell';
}
