/**
 * Brawl commanders on the rows that list reviewed games (the Review page, the
 * losses review's strip, the deck report): the words, as pure functions. A
 * row carries `commanders` (yours) and `opponent_commanders` (theirs) only
 * for a game with a commander on either seat; either may be empty (not seen).
 */

/** The two commander lists a row may carry (absent on every game without one). */
export interface CommanderFields {
  commanders?: readonly string[];
  opponent_commanders?: readonly string[];
}

/** Partners are joined this way, as the tracker joins them. */
export const COMMANDER_JOIN = ' / ';

/** What an unknown commander reads. */
export const COMMANDER_NOT_SEEN = 'Commander not seen';

/** The names, cleaned: no blanks, trimmed. */
export function commanderList(names: readonly string[] | null | undefined): string[] {
  return (names ?? []).map((name) => String(name ?? '').trim()).filter(Boolean);
}

/** A two-faced card's front face ("Etali, Primal Conqueror // Etali, Primal Sickness"). */
export function frontFace(name: string): string {
  return name.split(' // ')[0].trim() || name;
}

/** "Atraxa" / "Tymna / Thrasios" (front faces), or null when none is known. */
export function commanderText(names: readonly string[] | null | undefined): string | null {
  const list = commanderList(names);
  return list.length ? list.map(frontFace).join(COMMANDER_JOIN) : null;
}

/** The row is a commander game (it carries either list, even an empty one). */
export function hasCommanders(row: CommanderFields): boolean {
  return Array.isArray(row.commanders) || Array.isArray(row.opponent_commanders);
}

/** The opponent's commander when known, else null. */
export function opponentCommander(row: CommanderFields): string | null {
  return commanderText(row.opponent_commanders);
}

/**
 * Who the game was against, in one name: the opponent's commander when known,
 * else the opponent deck's name, else null.
 */
export function opponentName(row: CommanderFields & { opponent_deck?: string | null }): string | null {
  return opponentCommander(row) ?? row.opponent_deck ?? null;
}

export interface CommanderSide {
  /** The names, one link each (partners: two). Empty when not seen. */
  names: string[];
  /** The names in one line, or "Commander not seen". */
  text: string;
  /** The first commander's name, for its art; null when not seen. */
  art: string | null;
  known: boolean;
}

export interface CommanderMatchupWords {
  you: CommanderSide;
  opponent: CommanderSide;
  /** "Atraxa vs Tymna / Thrasios": the card's accessible title. */
  title: string;
}

function sideOf(names: readonly string[] | null | undefined): CommanderSide {
  const list = commanderList(names);
  return {
    names: list,
    text: list.length ? list.map(frontFace).join(COMMANDER_JOIN) : COMMANDER_NOT_SEEN,
    art: list[0] ?? null,
    known: list.length > 0,
  };
}

/** Both sides of a commander game, or null for a row without commanders. */
export function commanderMatchup(row: CommanderFields): CommanderMatchupWords | null {
  if (!hasCommanders(row)) return null;
  const you = sideOf(row.commanders);
  const opponent = sideOf(row.opponent_commanders);
  return { you, opponent, title: `${you.text} vs ${opponent.text}` };
}

function nameKeys(text: string): string {
  return text
    .split(COMMANDER_JOIN)
    .map((name) => frontFace(name.trim()).toLocaleLowerCase())
    .filter(Boolean)
    .sort()
    .join('\u0000');
}

/**
 * Is `name` (a commander's name, partners joined " / ") the row's opponent
 * commander? Partners in either order, case aside.
 */
export function isOpponentCommander(row: CommanderFields, name: string): boolean {
  const text = opponentCommander(row);
  if (!text || !name.trim()) return false;
  return nameKeys(text) === nameKeys(name);
}

/** Recent Games' rows carry each side's commanders in one string, partners joined " & ". */
export function commandersFromJoined(joined: string | null | undefined): string[] {
  return (joined ?? '')
    .split(' & ')
    .map((name) => name.trim())
    .filter(Boolean);
}
