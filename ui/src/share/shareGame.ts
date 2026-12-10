/**
 * The facts a shared game's text is written from, read once from the game
 * page's payload. Everything here is what the tracker recorded; the text
 * templates (share/templates) never add anything the game did not show.
 */
import type { GameDetail } from '../api';
import { colorComboLabel } from '../colorCombos';
import { commanderText } from '../commanderNames';
import { ON_THE_DRAW, ON_THE_PLAY } from '../playDrawShare';
import { replayState } from '../replayAvailability';
import { cleanDeckName } from './deckName';
import type { FileNameFacts } from './fileName';
import { containsName, deckWithoutName } from './names';

export type ShareOutcome = 'win' | 'loss' | 'draw' | 'unknown';

export interface ShareGame {
  gameId: string;
  outcome: ShareOutcome;
  outcomeReason: string | null;
  formatLabel: string;
  /** The game's turns (`games.total_turns`), the number the game page shows. */
  turns: number | null;
  /**
   * Whether the event log agrees with `turns` (its last turn within one).
   * When it does not, no shared sentence names a turn (share/shareGame.turnFacts).
   */
  turnsAgree: boolean;
  durationSeconds: number | null;
  startedAt: string;
  wentFirst: boolean | null;
  mulligans: number | null;
  /** Your deck's name as recorded (tags included; the text drops them). */
  yourDeck: string | null;
  /** The opponent's deck as a shared game names it (`opponentDeckName`: in Brawl their commander), else its colours' name. */
  theirDeck: string | null;
  /** The opponent's colours' name ("Temur"), the fallback for a deck name hiding takes away. */
  theirColors: string | null;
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
 * The opponent's commander in a Brawl game, by its front face (partners
 * joined " / "); null when the game recorded none.
 */
export function opponentCommanderName(detail: Pick<GameDetail, 'opponent'>): string | null {
  return commanderText((detail.opponent.commanders ?? []).map((commander) => commander.card_name));
}

/**
 * The opponent's deck as a shared game names it: in Brawl their commander
 * (`opponentCommanderName`: the commander is the matchup), else the name the
 * game page shows (the shown name, else Deck AI's), else its colours' name;
 * null when nothing is known. The report, the posts and the file name all
 * name it this way.
 */
export function opponentDeckName(detail: Pick<GameDetail, 'opponent'>): string | null {
  const { opponent } = detail;
  const commander = opponentCommanderName(detail);
  if (commander) return commander;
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

/** The opponent's colours' name from the game page: its colour label, else the combination's name. */
export function opponentColorsName(detail: Pick<GameDetail, 'opponent'>): string | null {
  return text(detail.opponent.color_label) ?? colorComboLabel(detail.opponent.colors);
}

export interface TurnFacts {
  /** `games.total_turns`; null when not recorded. */
  turns: number | null;
  /** The last turn in the game's printed event log; null without one. */
  logTurn: number | null;
  /** The log's last turn is within one of `turns` (or either is unknown). */
  agree: boolean;
  /** The log stops more than a turn before the game's last turn. */
  logStopsEarly: boolean;
  /** The log runs more than a turn past the game's turns (events filed under the wrong game). */
  logRunsPast: boolean;
}

/**
 * One turn number per game, for the dialog and the report alike. When the
 * event log and `total_turns` disagree by more than one, no sentence says
 * "on turn N" and nothing counts turns; the report says the log stops early,
 * or leaves out a turn table that belongs to another game.
 */
export function turnFacts(detail: Pick<GameDetail, 'game' | 'timeline'>): TurnFacts {
  const turns = positive(detail.game.total_turns);
  const logged = (detail.timeline ?? []).map((row) => row.turn_number ?? 0).filter((turn) => turn > 0);
  const logTurn = logged.length ? Math.max(...logged) : null;
  const diff = turns !== null && logTurn !== null ? logTurn - turns : 0;
  return { turns, logTurn, agree: Math.abs(diff) <= 1, logStopsEarly: diff < -1, logRunsPast: diff > 1 };
}

/**
 * The opponent's deck as a shared game names it: with Hide opponent's name
 * on, their player name taken out of it ("Zed's Boros" → "Boros"), and the
 * colours' name when nothing is left. The player's own deck name is never
 * touched.
 */
export function shownOpponentDeck(
  deck: string | null | undefined,
  colors: string | null | undefined,
  opponentName: string | null | undefined,
  hideOpponentName: boolean,
): string | null {
  const named = String(deck ?? '').trim() || null;
  const shown = hideOpponentName ? deckWithoutName(named, opponentName) : named;
  return shown ?? (String(colors ?? '').trim() || null);
}

/** The game page payload's facts for the one file-name rule (share/fileName.gameFileBase). */
export function fileFactsOf(detail: Pick<GameDetail, 'game' | 'player' | 'opponent'>): FileNameFacts {
  return {
    yourDeck: text(detail.player.deck_name),
    theirDeck: opponentDeckName(detail),
    theirColors: opponentColorsName(detail),
    opponentName: text(detail.opponent.display_name),
    startedAt: detail.game.started_at ?? '',
  };
}

export function shareGameFromDetail(detail: GameDetail): ShareGame {
  const { game, player, opponent } = detail;
  const theirDeck = opponentDeckName(detail);
  const turnsOf = turnFacts(detail);
  const lives = (detail.life_curve ?? []).map((point) => point.player_life).filter((life) => Number.isFinite(life));
  const yourLife = player.ending_life ?? null;
  if (yourLife !== null) lives.push(yourLife);
  return {
    gameId: game.game_id,
    outcome: outcomeOf(game.outcome),
    outcomeReason: text(game.outcome_reason),
    formatLabel: game.format_label ?? '',
    turns: turnsOf.turns,
    turnsAgree: turnsOf.agree,
    durationSeconds: positive(game.duration_seconds),
    startedAt: game.started_at ?? '',
    wentFirst: player.went_first === 1 ? true : player.went_first === 0 ? false : null,
    mulligans: player.mulligans ?? null,
    yourDeck: text(player.deck_name),
    theirDeck,
    theirColors: opponentColorsName(detail),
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

/** Your deck as a name: "Gearwright Artifacts", "TRK Sealed" for a limited pool. */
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


/** Whether the name appears in the text, under the one name rule (share/names.containsName). */
export function mentionsName(value: string, name: string | null | undefined): boolean {
  return containsName(value, name);
}

/** The opening hand's cards, by kind, for the PDF tab's drawing: lands, creatures, other spells. */
export type HandCardKind = 'land' | 'creature' | 'spell';

export function handCardKind(typeCategory: string | null | undefined): HandCardKind {
  const value = String(typeCategory ?? '').toLowerCase();
  if (value.includes('land')) return 'land';
  if (value.includes('creature')) return 'creature';
  return 'spell';
}
