/**
 * The deck report's deck pages, worked out before anything is drawn: the
 * deck list (its type tiles, mana curve and cards in columns, cut into pages)
 * and Combat & Resources. Pure: no React. Every line has a fixed height here
 * and the same height when drawn (`CoachDeckPages.tsx`), so a page is cut
 * exactly where it ends and a test can count the pages: a row never splits,
 * a type heading is never the last line of a column, and a group running on
 * into the next column or page says so at its top.
 *
 * The cards' order is the dashboard's (`gameDeck.deckStacks` over
 * `deckCardGroups.TYPE_GROUPS`: the commander first, lands last, each type by
 * mana value then name), and the combat groups, labels and values are the
 * deck page's (`combatResources.ts`).
 */
import type { DeckInteractionProfile, GameDeckCardRow } from '../../api';
import { interactionText, oldDamageText, profileGroups, type InteractionGroup, type InteractionText } from '../../combatResources';
import { damageBasisOf } from '../../damageCount';
import { TYPE_GROUPS } from '../../deckCardGroups';
import { deckStacks, stackType } from '../../gameDeck';
import { averageText, manaCurve, unknownText, type ManaColor } from '../../manaCurve';
import { CONTENT_W } from '../../share/pdf/layout';
import { printable, printableName } from '../../share/pdf/text';
import type { CoachDeckCard } from '../coachApi';
import { labelLines } from './textWidth';

/** Letter (792 pt) less the running header and the footer, with a few points kept spare. */
export const PAGE_CONTENT_H = 792 - 62 - 48 - 6;
/** The deck list's title: "Deck list" with the deck; on a page it runs on to, a short one. */
export const DECK_TITLE_H = 44;
export const DECK_TITLE_RUN_ON_H = 26;
/** The type tiles beside the mana curve, and the space under them. */
export const DECK_TOP_H = 92;
export const DECK_TOP_GAP = 14;
/** A card's row, a type heading (with the space above it) and the sideboard's full-width heading. */
export const CARD_LINE_H = 12.5;
export const GROUP_HEAD_H = 19;
export const SECTION_HEAD_H = 22;
/** Between two sections of a page (the main deck, the sideboard, Combat & Resources). */
export const SECTION_GAP = 12;
export const COLUMN_GAP = 16;

/** Combat & Resources: the block's title and sub line, a group's head, a text line, the old-count note. */
export const COMBAT_TITLE_H = 35;
export const COMBAT_HEAD_H = 15;
export const COMBAT_LINE_H = 9;
export const COMBAT_ROW_PAD = 3.6;
export const COMBAT_GROUP_GAP = 7;
export const COMBAT_NOTE_H = 16;
export const COMBAT_COLUMN_GAP = 10;
/** A group table's border and side padding; the label and value sizes. */
export const COMBAT_BORDER = 0.75;
export const COMBAT_PAD_X = 5;
export const COMBAT_LABEL_SIZE = 7.2;
export const COMBAT_EXTRA_SIZE = 6.2;
/** The value columns: wide enough for "12.35", or for "(2.31 drawn)" under it. */
const VALUE_W = 26;
const VALUE_DRAWN_W = 38;
const VALUE_SHARE_W = 30;
const LABEL_GAP = 4;
/** Three columns of groups (the deck page has four on a wider screen). */
const COMBAT_COLUMNS = [
  ['Attack', 'Block', 'Life'],
  ['Cards', 'Scry', 'Removal'],
  ['Bounce', 'Land Destruction', 'Counter Magic', 'Tokens'],
];

/** One card's row: copies, name, printed cost ("{1}{U}{U}", null when not known or a land). */
export interface DeckListCard {
  quantity: number;
  name: string;
  cost: string | null;
}

/** A column's line: a type heading ("Creatures", 18; `continued` at the top of a column it runs on to) or a card. */
export type DeckListLine =
  | { kind: 'heading'; label: string; count: number; continued: boolean }
  | { kind: 'card'; card: DeckListCard };

/** One section on one page: the main deck (no heading) or the sideboard, in columns. */
export interface DeckListSection {
  /** "Sideboard" (with `count` cards), "Sideboard (continued)"; null for the main deck. */
  heading: string | null;
  count: number | null;
  columns: DeckListLine[][];
  /** The section's height on its page, heading included. */
  height: number;
}

export interface DeckListPage {
  /** The first page carries the title, the tiles and the curve; a later one a short title. */
  first: boolean;
  sections: DeckListSection[];
  /** Height used, title and top blocks included. */
  used: number;
}

export interface DeckListModel {
  deck: string;
  /** "60 cards · 24 lands · 15 in the sideboard". */
  countLine: string;
  /** Copies by type, in the order the report shows them; only types with cards. */
  tiles: Array<{ label: string; count: number }>;
  curve: {
    /** 0 to 6, then 7+; nonland cards of the deck (commander in), copies counted. */
    bars: Array<{ label: string; count: number }>;
    max: number;
    /** "Average cost 2.43"; null with no nonland card of known cost. */
    average: string | null;
    /** "2 cards with no known cost are left out." */
    note: string | null;
    /** The colored symbols the spells' costs ask for, most first: shares adding up to 100. */
    colors: Array<{ color: ManaColor; share: number }>;
  };
  /** Two columns, or three for a long list (a 100-card Brawl deck). */
  columns: 2 | 3;
  pages: DeckListPage[];
}

/** The tiles' types, in this order. */
const TILE_TYPES = ['Creature', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Planeswalker', 'Land'];
const LABELS = new Map<string, string>(TYPE_GROUPS.map((group) => [group.type, group.label]));

const copies = (cards: Array<{ quantity: number }>) => cards.reduce((sum, card) => sum + card.quantity, 0);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

interface Group {
  /** Null: no heading of its own (the sideboard under its section heading). */
  label: string | null;
  count: number;
  cards: DeckListCard[];
}

/** A section's lines, each card knowing its group, so a column can say a group runs on. */
type Flat = { line: DeckListLine; group: Group };

function flatten(groups: Group[]): Flat[] {
  const out: Flat[] = [];
  for (const group of groups) {
    if (group.label) out.push({ line: { kind: 'heading', label: group.label, count: group.count, continued: false }, group });
    for (const card of group.cards) out.push({ line: { kind: 'card', card }, group });
  }
  return out;
}

const heightOf = (line: DeckListLine) => (line.kind === 'heading' ? GROUP_HEAD_H : CARD_LINE_H);

/**
 * Lines into at most `count` columns of at most `height` each: a heading
 * never ends a column (it moves to the next one with its first card), and a
 * column that starts inside a group opens with that group's heading, marked
 * continued. Returns the columns, the lines left over and the tallest column.
 */
function fillColumns(lines: Flat[], height: number, count: number): { columns: DeckListLine[][]; rest: Flat[]; tallest: number } {
  const columns: DeckListLine[][] = [];
  let index = 0;
  let tallest = 0;
  while (index < lines.length && columns.length < count) {
    const column: DeckListLine[] = [];
    let used = 0;
    const first = lines[index];
    if (first.line.kind === 'card' && first.group.label) {
      column.push({ kind: 'heading', label: first.group.label, count: first.group.count, continued: true });
      used += GROUP_HEAD_H;
    }
    while (index < lines.length) {
      const item = lines[index];
      const next = lines[index + 1];
      // A heading goes only with the card under it.
      const need = item.line.kind === 'heading' && next ? heightOf(item.line) + heightOf(next.line) : heightOf(item.line);
      if (used + need > height && column.some((line) => line.kind === 'card')) break;
      if (used + need > height && column.length) break;
      column.push(item.line);
      used += heightOf(item.line);
      index += 1;
    }
    if (!column.some((line) => line.kind === 'card')) break;
    columns.push(column);
    tallest = Math.max(tallest, used);
  }
  return { columns, rest: lines.slice(index), tallest };
}

/**
 * The lines that fit `height` in `count` columns: when they all fit, the
 * columns are evened out (the shortest height that still holds them all).
 */
function placeColumns(lines: Flat[], height: number, count: number): { columns: DeckListLine[][]; rest: Flat[]; tallest: number } {
  const full = fillColumns(lines, height, count);
  if (full.rest.length) return full;
  const total = lines.reduce((sum, item) => sum + heightOf(item.line), 0);
  for (let target = Math.ceil(total / count); target < height; target += CARD_LINE_H / 2) {
    const even = fillColumns(lines, target, count);
    if (!even.rest.length) return even;
  }
  return full;
}

/** The space a page has for sections, after its title (and, on the first, the tiles and curve). */
function pageRoom(first: boolean): number {
  return PAGE_CONTENT_H - (first ? DECK_TITLE_H + DECK_TOP_H + DECK_TOP_GAP : DECK_TITLE_RUN_ON_H);
}

/** The sections cut into pages, `count` columns each. */
export function layoutDeckList(sections: Array<{ heading: string | null; groups: Group[] }>, count: number): DeckListPage[] {
  const pages: DeckListPage[] = [];
  let page: DeckListPage = { first: true, sections: [], used: PAGE_CONTENT_H - pageRoom(true) };
  for (const section of sections) {
    let lines = flatten(section.groups);
    let started = false;
    while (lines.length) {
      const gap = page.sections.length ? SECTION_GAP : 0;
      const head = section.heading ? SECTION_HEAD_H : 0;
      const firstNeed = lines[0].line.kind === 'heading' ? GROUP_HEAD_H + CARD_LINE_H : CARD_LINE_H + (lines[0].group.label ? GROUP_HEAD_H : 0);
      const room = PAGE_CONTENT_H - page.used - gap - head;
      if (room < firstNeed && page.sections.length) {
        pages.push(page);
        page = { first: false, sections: [], used: PAGE_CONTENT_H - pageRoom(false) };
        continue;
      }
      const placed = placeColumns(lines, room, count);
      const sectionHeight = head + placed.tallest;
      page.sections.push({
        heading: section.heading ? (started ? `${section.heading} (continued)` : section.heading) : null,
        count: section.heading && !started ? copies(section.groups.flatMap((group) => group.cards)) : null,
        columns: placed.columns,
        height: sectionHeight,
      });
      page.used += gap + sectionHeight;
      started = true;
      lines = placed.rest;
      if (lines.length) {
        pages.push(page);
        page = { first: false, sections: [], used: PAGE_CONTENT_H - pageRoom(false) };
      }
    }
  }
  if (page.sections.length || !pages.length) pages.push(page);
  return pages;
}

/** "{2}{G}" as given; an empty cost (a land) is none. */
function costOf(card: CoachDeckCard): string | null {
  return card.mana_cost && card.mana_cost.trim() ? card.mana_cost : null;
}

/** The deck list's model, or null without cards. */
export function deckListModel(deck: string, cards: CoachDeckCard[]): DeckListModel | null {
  const usable = cards.filter((card) => card.quantity > 0 && card.display_name);
  if (!usable.some((card) => card.deck_zone !== 'sideboard')) return null;
  const manaValue = new Map(usable.map((card) => [card.display_name, card.mana_value]));
  // deckStacks groups and orders the cards it is given (the same objects, so each keeps its cost).
  const stacks = deckStacks(usable as GameDeckCardRow[], (name) => manaValue.get(name) ?? null);
  const groupOf = (label: string | null, rows: GameDeckCardRow[]): Group => {
    const list = rows as CoachDeckCard[];
    return {
      label,
      count: copies(list),
      cards: list.map((card) => ({ quantity: card.quantity, name: printableName(card.display_name, 'Unknown card'), cost: costOf(card) })),
    };
  };
  const main = stacks.main.map((stack) => groupOf(stack.label, stack.columns.flat()));
  const side = stacks.sideboard ? groupOf(null, stacks.sideboard.columns.flat()) : null;

  const inDeck = usable.filter((card) => card.deck_zone !== 'sideboard');
  const lands = copies(inDeck.filter((card) => stackType(card.type_category) === 'Land'));
  const sideCount = copies(usable.filter((card) => card.deck_zone === 'sideboard'));
  const countLine = [plural(copies(inDeck), 'card'), plural(lands, 'land'), sideCount ? `${sideCount} in the sideboard` : ''].filter(Boolean).join(' · ');

  const tiles = TILE_TYPES.map((type) => ({
    label: LABELS.get(type) ?? type,
    count: copies(inDeck.filter((card) => stackType(card.type_category) === type)),
  })).filter((tile) => tile.count > 0);

  // The curve is the deck page's own rule (`manaCurve.ts`), over each card's cost as the report carries it.
  const costs = new Map(usable.map((card) => [card.display_name, { mana_cost: card.mana_cost, mana_value: card.mana_value }]));
  const curve = manaCurve(inDeck, (name) => costs.get(name));

  const sections: Array<{ heading: string | null; groups: Group[] }> = [{ heading: null, groups: main }];
  if (side) sections.push({ heading: 'Sideboard', groups: [side] });
  const flatHeight = sections.reduce(
    (sum, section) => sum + (section.heading ? SECTION_HEAD_H : 0) + flatten(section.groups).reduce((h, item) => h + heightOf(item.line), 0),
    0,
  );
  // Two columns while the list fits page 1 in two; a longer list (a Brawl deck) takes three.
  const columns: 2 | 3 = flatHeight / 2 <= pageRoom(true) - SECTION_GAP - GROUP_HEAD_H ? 2 : 3;

  return {
    deck: printableName(deck, 'Unknown deck'),
    countLine,
    tiles,
    curve: {
      bars: curve.buckets.map((bucket) => ({ label: bucket.label, count: bucket.count })),
      max: curve.max,
      average: curve.average === null ? null : `Average cost ${averageText(curve)}`,
      note: curve.unknown ? `${unknownText(curve)}.` : null,
      colors: curve.colors.map((color) => ({ color: color.color, share: color.share })),
    },
    columns,
    pages: layoutDeckList(sections, columns),
  };
}

/** One row of a combat group: its label on one or two lines, then You and Opp. */
export interface CombatRow {
  label: string[];
  you: InteractionText | null;
  opp: InteractionText | null;
  height: number;
}

export interface CombatGroupBox {
  title: string;
  /** The You and Opp columns' widths: wider where a value has "(N drawn)" or a share under it. */
  youW: number;
  oppW: number;
  labelW: number;
  rows: CombatRow[];
  height: number;
}

export interface CombatModel {
  /** "Per-game averages over 46 games · You / Opponent". */
  subLine: string;
  columns: CombatGroupBox[][];
  /** The deck page's one line under figures counted the old way; null for the new count. */
  note: string | null;
  /** The whole block, title and note included. */
  height: number;
}

/** The width of one of the three columns. */
export const COMBAT_COLUMN_W = (CONTENT_W - COMBAT_COLUMN_GAP * 2) / 3;

function combatGroup(group: InteractionGroup, profile: DeckInteractionProfile): CombatGroupBox {
  const drawn = group.rows.some((row) => row.drawnKey);
  const share = group.rows.some((row) => row.key === 'scry_top' || row.key === 'scry_bottom');
  const youW = drawn ? VALUE_DRAWN_W : share ? VALUE_SHARE_W : VALUE_W;
  const oppW = share ? VALUE_SHARE_W : VALUE_W;
  const labelW = COMBAT_COLUMN_W - COMBAT_BORDER * 2 - COMBAT_PAD_X * 2 - youW - oppW - LABEL_GAP;
  const rows = group.rows.map((row): CombatRow => {
    const you = interactionText(profile.player, row);
    // The opponent's draws are hidden information: no drawn average.
    const opp = interactionText(profile.opponent, row, false);
    const label = labelLines(row.label, labelW, COMBAT_LABEL_SIZE);
    const extra = (text: InteractionText | null) => (text && (text.drawn !== null || text.share !== null) ? 2 : 1);
    const lines = Math.max(label.length, extra(you), extra(opp));
    return { label, you, opp, height: lines * COMBAT_LINE_H + COMBAT_ROW_PAD };
  });
  return {
    title: group.title,
    youW,
    oppW,
    labelW,
    rows,
    height: COMBAT_HEAD_H + rows.reduce((sum, row) => sum + row.height, 0) + COMBAT_BORDER * 2,
  };
}

/** Combat & Resources over the report's games, or null without stats. */
export function combatModel(profile: DeckInteractionProfile | null | undefined): CombatModel | null {
  if (!profile) return null;
  const groups = new Map(profileGroups(profile).map((group) => [group.title, combatGroup(group, profile)]));
  const columns = COMBAT_COLUMNS.map((titles) => titles.flatMap((title) => (groups.has(title) ? [groups.get(title)!] : [])));
  const tallest = Math.max(
    0,
    ...columns.map((column) => column.reduce((sum, group, index) => sum + group.height + (index ? COMBAT_GROUP_GAP : 0), 0)),
  );
  const note = damageBasisOf(profile) === 'old' ? printable(oldDamageText(profile)) : null;
  const games = profile.games ?? profile.games_tracked;
  return {
    subLine: `Per-game averages over ${plural(games, 'game')} · You / Opponent`,
    columns,
    note,
    height: COMBAT_TITLE_H + tallest + (note ? COMBAT_NOTE_H : 0),
  };
}

/** Where Combat & Resources goes: under the deck list's last page when it fits there, else a page of its own. */
export function combatFitsUnder(page: DeckListPage | null, combat: CombatModel): boolean {
  return Boolean(page) && PAGE_CONTENT_H - page!.used - SECTION_GAP >= combat.height;
}
