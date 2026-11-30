/**
 * The game turn by turn, from the game payload's printed timeline.
 *
 * Structured fields come first: each row's event type, actor and turn, its
 * life columns (life changes are never read from text), the turn owner from
 * the recorded turn timings, and for recorded games the replay fields
 * `/api/game/share` sends by event id (`facts`: how a card moved, its name,
 * the players a spell targeted). Older games carry only the printed line, so
 * a few small patterns read it; a line they do not recognise adds nothing.
 */
import type { GameTimelineRow, GameTurnTimingRow } from '../../api';
import { cleanCardName } from './text';

export type Side = 'player' | 'opponent';

/** The replay fields of one printed event (`/api/game/share` `facts`). */
export interface EventFact {
  reason?: string;
  name?: string;
  target_roles?: Side[];
}

export interface Attacker {
  name: string;
  pt: string | null;
}

export type TurnItem =
  | { kind: 'land'; name: string }
  | {
      kind: 'cast';
      name: string;
      /** Printed power/toughness of a creature spell. */
      pt: string | null;
      /** "player", "opponent", or a card name. */
      targets: string[];
      countered: boolean;
    }
  | { kind: 'attack'; attackers: Attacker[] };

export interface TurnSide {
  items: TurnItem[];
  draws: number;
  discards: number;
  milled: string[];
  /** "Sleight of Hand found Winternight Stories". */
  found: string[];
  scries: number[];
}

export interface TurnRow {
  turn: number;
  /** Whose turn it was; null when nothing recorded says. */
  active: Side | null;
  player: TurnSide;
  opponent: TurnSide;
  /** Life at the end of the turn: [you, opponent]. */
  life: [number, number];
  /** Change over the turn: [you, opponent]. */
  change: [number, number];
}

function emptySide(): TurnSide {
  return { items: [], draws: 0, discards: 0, milled: [], found: [], scries: [] };
}

/** The bracketed parts of a printed line, without the "[0:20]" clock. */
export function bracketed(text: string): string[] {
  const parts: string[] = [];
  for (const match of text.matchAll(/\[([^[\]]+)\]/g)) {
    if (!/^\d+:\d{2}$/.test(match[1])) parts.push(match[1].trim());
  }
  return parts;
}

/** The card a row is about: the replay's name, a linked card, else the first bracket. */
function primaryCard(row: GameTimelineRow, fact: EventFact | undefined): string | null {
  if (fact?.name) return fact.name;
  const segment = row.text_segments?.find((part) => part.kind === 'card');
  if (segment && segment.kind === 'card') return segment.card_name;
  const first = bracketed(row.text)[0];
  return first ? cleanCardName(first) : null;
}

function sideOf(role: string | null | undefined): Side | null {
  return role === 'player' || role === 'opponent' ? role : null;
}

/** "Eluge, the Shoreless Sea (8/8)" → name and P/T. */
function attackerOf(text: string): Attacker | null {
  const match = /attacking \[[^\]]*\] with \[([^\]]+)\]/.exec(text);
  if (!match) return null;
  const pt = /\s*\((-?\d+\/-?\d+)\)$/.exec(match[1]);
  return { name: pt ? match[1].slice(0, pt.index).trim() : cleanCardName(match[1]), pt: pt ? pt[1] : null };
}

function castTargets(text: string, fact: EventFact | undefined): string[] {
  if (fact?.target_roles?.length) return [...fact.target_roles];
  const arrow = text.indexOf(' -> ');
  if (arrow < 0) return [];
  return bracketed(text.slice(arrow))
    // A bare object id ("ID: 204") names nothing a reader knows.
    .filter((part) => !/^ID:?\s*\d+$/i.test(part))
    .map((part) => {
      if (part === 'you') return 'player';
      if (part === 'opponent') return 'opponent';
      return cleanCardName(part.replace(/\s*\((-?\d+\/-?\d+)\)$/, ''));
    });
}

function creaturePt(text: string): string | null {
  return /\(Creature (-?\d+\/-?\d+)\)\]/.exec(text)?.[1] ?? null;
}

/**
 * Whose turn each turn number was: the turn timings measured live, then the
 * printed turn header ("Turn 5 - YOUR TURN"), then timings estimated from the
 * headers afterwards (those have been seen a turn out of step).
 */
function turnOwners(timeline: GameTimelineRow[], turns: GameTurnTimingRow[]): Map<number, Side> {
  const owners = new Map<number, Side>();
  const fromTimings = (estimated: boolean) => {
    for (const row of turns) {
      const side = sideOf(row.role);
      const isEstimate = /^estimated/.test(String(row.timing_source ?? ''));
      if (side && row.turn_number > 0 && isEstimate === estimated && !owners.has(row.turn_number)) {
        owners.set(row.turn_number, side);
      }
    }
  };
  fromTimings(false);
  for (const row of timeline) {
    if (row.event_type !== 'turn' || !row.turn_number || owners.has(row.turn_number)) continue;
    if (/\bYOUR TURN\b/.test(row.text)) owners.set(row.turn_number, 'player');
    else if (/\bOPPONENT'S TURN\b/.test(row.text)) owners.set(row.turn_number, 'opponent');
  }
  fromTimings(true);
  return owners;
}

export interface TurnInputs {
  timeline: GameTimelineRow[];
  turns?: GameTurnTimingRow[];
  facts?: Record<string, EventFact>;
  startingLife: [number, number];
}

export function buildTurns({ timeline, turns = [], facts = {}, startingLife }: TurnInputs): TurnRow[] {
  const owners = turnOwners(timeline, turns);
  const rows = new Map<number, TurnRow>();
  const rowFor = (turn: number): TurnRow => {
    let row = rows.get(turn);
    if (!row) {
      row = {
        turn,
        active: owners.get(turn) ?? null,
        player: emptySide(),
        opponent: emptySide(),
        life: [...startingLife],
        change: [0, 0],
      };
      rows.set(turn, row);
    }
    return row;
  };
  const lifeAtEnd = new Map<number, [number, number]>();
  for (const event of timeline) {
    const turn = event.turn_number;
    if (!turn || turn < 1) continue;
    const row = rowFor(turn);
    if (typeof event.player_life === 'number' && typeof event.opponent_life === 'number') {
      lifeAtEnd.set(turn, [event.player_life, event.opponent_life]);
    }
    const fact = event.id !== null && event.id !== undefined ? facts[String(event.id)] : undefined;
    const actor = sideOf(event.actor_role);
    const text = event.text ?? '';
    switch (event.event_type) {
      case 'land': {
        const name = actor && primaryCard(event, fact);
        if (actor && name) row[actor].items.push({ kind: 'land', name });
        break;
      }
      case 'cast': {
        const name = actor && primaryCard(event, fact);
        if (actor && name) {
          row[actor].items.push({
            kind: 'cast',
            name,
            pt: creaturePt(text),
            targets: castTargets(text, fact),
            countered: false,
          });
        }
        break;
      }
      case 'attack': {
        const attacker = attackerOf(text);
        // The line names the attacker's side; else it is the turn's owner.
        const named = /^\s*(?:\[\d+:\d{2}\]\s*)?(You|Opponent) attacking\b/.exec(text)?.[1];
        const side = named === 'You' ? 'player' : named === 'Opponent' ? 'opponent' : row.active;
        if (!attacker || !side) break;
        const items = row[side].items;
        const last = items[items.length - 1];
        if (last?.kind === 'attack') last.attackers.push(attacker);
        else items.push({ kind: 'attack', attackers: [attacker] });
        break;
      }
      case 'draw':
        if (actor) row[actor].draws += 1;
        break;
      case 'zone': {
        if (!actor) break;
        const reason = fact?.reason;
        if (reason === 'discard' || (!reason && /\] was discarded\b/.test(text))) {
          row[actor].discards += 1;
        } else if (reason === 'mill' || (!reason && /: milled \[/.test(text))) {
          const name = primaryCard(event, fact);
          if (name) row[actor].milled.push(name);
        } else {
          const found = /: \[([^\]]+)\] put \[([^\]]+)\] into (your|opponent's) hand/.exec(text);
          const handOwner = found ? (found[3] === 'your' ? 'player' : 'opponent') : null;
          if (found && handOwner === actor) {
            row[actor].found.push(`${cleanCardName(found[1])} found ${cleanCardName(found[2])}`);
          }
        }
        break;
      }
      case 'scry':
      case 'ability': {
        const scry = /: scried(?: (\d+))?/.exec(text);
        if (actor && scry && (event.event_type === 'scry' || /: scried\b/.test(text))) {
          row[actor].scries.push(scry[1] ? Number(scry[1]) : 0);
        }
        break;
      }
      case 'stack_fail':
      case 'counter': {
        const countered = event.event_type === 'counter' ? /\] was countered\b/.test(text) : /\[countered\]\s*$/.test(text);
        const name = countered ? primaryCard(event, fact) : null;
        if (!name) break;
        // The spell is the newest cast of that name this turn, on either side.
        for (const side of ['opponent', 'player'] as const) {
          const hit = [...row[side].items].reverse().find((item) => item.kind === 'cast' && item.name === name && !item.countered);
          if (hit && hit.kind === 'cast') {
            hit.countered = true;
            break;
          }
        }
        break;
      }
      default:
        break;
    }
  }
  const ordered = [...rows.values()].sort((a, b) => a.turn - b.turn);
  let previous: [number, number] = [...startingLife];
  for (const row of ordered) {
    const end = lifeAtEnd.get(row.turn) ?? previous;
    row.life = [end[0], end[1]];
    row.change = [end[0] - previous[0], end[1] - previous[1]];
    previous = row.life;
  }
  return ordered;
}

/** Life before the first turn, then at the end of each turn: the chart's points. */
export function lifeSeries(rows: TurnRow[], startingLife: [number, number]): [number, number][] {
  return [[...startingLife], ...rows.map((row) => row.life)];
}

/**
 * The opponent's biggest single life loss: the largest drop between two
 * printed rows, its turn, and the source the line names ("lost 8 life
 * [Eluge]"), if it names one. Null when the opponent never lost life.
 */
export function biggestHit(timeline: GameTimelineRow[], startingLife: number): { amount: number; turn: number; source: string | null } | null {
  let previous = startingLife;
  let best: { amount: number; turn: number; source: string | null } | null = null;
  for (const row of timeline) {
    if (typeof row.opponent_life !== 'number') continue;
    const drop = previous - row.opponent_life;
    if (drop > 0 && row.turn_number && (!best || drop > best.amount)) {
      const source = row.event_type === 'life_loss' ? /lost \d+ life \[([^\]]+)\]/.exec(row.text)?.[1] ?? null : null;
      best = { amount: drop, turn: row.turn_number, source: source ? cleanCardName(source) : null };
    }
    previous = row.opponent_life;
  }
  return best;
}
