/**
 * The deck picture's layout: every rectangle of the 1600×900 picture, worked
 * out before anything is drawn, so no card or text can leave its box or touch
 * an edge. Pure (text is measured through the function it is given); the
 * drawing is `pictureComposer.ts`.
 *
 * The main deck is laid out as the game page's Your Deck lays it out
 * (`gameDeck.ts`: the commander first, then a stack per type, lands last,
 * each by mana value then name): each card its picture with the next laid
 * over it, so only its title bar shows and the last of a column shows whole,
 * its count in a gutter on the left. One-column groups share a column, one
 * above the other, when the height allows. The card size is the largest that
 * fits, over every way of cutting the stacks into columns. The sideboard sits
 * right of a divider as a list of name strips (count, name, cost, the card's
 * art behind): its cards would be too small to read as pictures.
 *
 * When stacks cannot keep a title bar readable (`MIN_CARD_WIDTH`: a 100-card
 * singleton deck, a draft pool), the whole picture is a list: the commander
 * whole on the left, then the cards as name strips under the same type
 * headings, in as many columns as they need, at the largest row height that
 * fits. A group that fits a column of its own is never split.
 */
import type { GameDeckCardRow } from '../api';
import { deckStacks, splitColumns, stackHeading, type DeckStack, type ManaValues } from '../gameDeck';

export const PICTURE_WIDTH = 1600;
export const PICTURE_HEIGHT = 900;
/** Nothing is drawn nearer the picture's edge than this. */
export const PICTURE_MARGIN = 48;

/** A card picture's height over its width (Scryfall's 488×680). */
export const CARD_RATIO = 680 / 488;
/** How much of a card shows under the next one, of its width: the game page's `--deck-strip`. */
export const STRIP_RATIO = 0.14;
/** The sideboard's cards against the main deck's. */
export const SIDEBOARD_SCALE = 0.78;
/** The largest card drawn; a small deck does not blow up. */
export const MAX_CARD_WIDTH = 236;
/** Under this card width a title bar is not readable: the picture is a list. */
export const MIN_CARD_WIDTH = 165;

const HEADER_NAME_PX = 46;
const HEADER_LINE_PX = 24;
const BRAND_PX = 22;
const PIP_PX = 34;
const PIP_GAP = 6;
const HEADING_PX = 20;
const HEADING_H = 34;
const COLUMN_GAP = 10;
const GROUP_GAP = 26;
const SIDEBOARD_GAP = 44;
/** The count gutter left of each card, of its width (at least `MIN_GUTTER`). */
const GUTTER_RATIO = 0.15;
const MIN_GUTTER = 24;

/** The largest and smallest list rows, and how much wider than tall a list column must be. */
const MAX_ROW_H = 34;
const MIN_ROW_H = 14;
const ROW_GAP = 4;
const LIST_COLUMN_WIDTH_PER_ROW = 8.5;
const MAX_LIST_COLUMN = 380;
const MAX_COMMANDER_WIDTH = 300;
/** Beside stacks, the sideboard is a list of these rows and columns. */
const SIDE_ROW_H = 26;
const SIDE_COLUMN_W = 236;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Text measured at a size and weight (the composer's canvas, or a test's estimate). */
export type Measure = (text: string, px: number, weight: number) => number;

export interface PictureHeader {
  /** The deck's name, cut with "…" to its box. */
  name: string;
  /** Mana symbols, WUBRG letters. */
  colors: string;
  /** "Standard · 112–80 · 58%". */
  line: string;
  brand: string;
}

export interface CardSlot {
  card: GameDeckCardRow;
  /** The whole card; under the next one only `strip` of it shows. */
  rect: Rect;
  /** The part that shows: the whole card for the last of a column. */
  visible: Rect;
  /** The count's box, in the gutter left of the visible part. */
  count: Rect;
  last: boolean;
}

export interface HeadingBox {
  text: string;
  rect: Rect;
  px: number;
}

export interface StackBox {
  key: string;
  heading: HeadingBox;
  columns: CardSlot[][];
  /** The card width in this group (the sideboard's is smaller). */
  cardWidth: number;
}

export interface ListRow {
  card: GameDeckCardRow;
  rect: Rect;
  count: Rect;
  px: number;
}

export interface PictureLayout {
  width: number;
  height: number;
  mode: 'stacks' | 'list';
  header: {
    name: HeadingBox;
    pips: Rect[];
    colors: string[];
    line: HeadingBox;
    brand: HeadingBox;
    rule: Rect;
  };
  /** Stacks: the main deck's groups (the commander first). */
  stacks: StackBox[];
  /** Stacks: the sideboard, or null. */
  sideboard: StackBox | null;
  /** List: the commander(s) whole on the left. */
  commanders: CardSlot[];
  commanderHeading: HeadingBox | null;
  /** List: headings and name strips. */
  headings: HeadingBox[];
  rows: ListRow[];
  /** The line between the main deck and the sideboard, or null. */
  divider: Rect | null;
  /** Nothing to draw: the deck has no list. */
  empty: HeadingBox | null;
}

const BODY_TOP = PICTURE_MARGIN + 56 + 10 + 32 + 26;
const BODY: Rect = {
  x: PICTURE_MARGIN,
  y: BODY_TOP,
  w: PICTURE_WIDTH - 2 * PICTURE_MARGIN,
  h: PICTURE_HEIGHT - PICTURE_MARGIN - BODY_TOP,
};

/** The text cut with "…" so it measures at most `max`. */
export function fitText(measure: Measure, text: string, px: number, weight: number, max: number): string {
  if (measure(text, px, weight) <= max) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join('').trimEnd()}…`, px, weight) <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${chars.slice(0, lo).join('').trimEnd()}…` : '';
}

function header(measure: Measure, head: PictureHeader): PictureLayout['header'] {
  const top = PICTURE_MARGIN;
  const right = PICTURE_WIDTH - PICTURE_MARGIN;
  const brandW = Math.min(measure(head.brand, BRAND_PX, 600), 520);
  const brand: HeadingBox = {
    text: fitText(measure, head.brand, BRAND_PX, 600, brandW),
    rect: { x: right - brandW, y: top + (56 - 30) / 2, w: brandW, h: 30 },
    px: BRAND_PX,
  };
  const colors = Array.from(head.colors.toUpperCase()).filter((c) => 'WUBRGC'.includes(c));
  const pipsW = colors.length ? colors.length * PIP_PX + (colors.length - 1) * PIP_GAP + 18 : 0;
  const nameMax = brand.rect.x - 40 - PICTURE_MARGIN - pipsW;
  const nameText = fitText(measure, head.name, HEADER_NAME_PX, 800, nameMax);
  const nameW = Math.min(nameMax, measure(nameText, HEADER_NAME_PX, 800));
  const name: HeadingBox = { text: nameText, rect: { x: PICTURE_MARGIN, y: top, w: nameW, h: 56 }, px: HEADER_NAME_PX };
  const pips = colors.map((_, index) => ({
    x: PICTURE_MARGIN + nameW + 18 + index * (PIP_PX + PIP_GAP),
    y: top + (56 - PIP_PX) / 2,
    w: PIP_PX,
    h: PIP_PX,
  }));
  const lineMax = right - PICTURE_MARGIN;
  const lineText = fitText(measure, head.line, HEADER_LINE_PX, 500, lineMax);
  const line: HeadingBox = {
    text: lineText,
    rect: { x: PICTURE_MARGIN, y: top + 56 + 10, w: Math.min(lineMax, measure(lineText, HEADER_LINE_PX, 500)), h: 32 },
    px: HEADER_LINE_PX,
  };
  const rule: Rect = { x: PICTURE_MARGIN, y: BODY_TOP - 14, w: PICTURE_WIDTH - 2 * PICTURE_MARGIN, h: 1 };
  return { name, pips, colors, line, brand, rule };
}

const stackHeight = (cards: number, width: number) => (STRIP_RATIO * Math.max(0, cards - 1) + CARD_RATIO) * width;
const gutterOf = (width: number) => Math.max(MIN_GUTTER, Math.round(GUTTER_RATIO * width));

/** One column of a stack: a group's first column carries its heading. */
interface Segment {
  key: string;
  label: string;
  /** The group's first column (its heading sits on it). */
  first: boolean;
  /** How many columns the group was cut into; a group of several never shares a lane. */
  span: number;
  cards: GameDeckCardRow[];
  side: boolean;
}

/** A column of the picture: one segment, or a few one-column groups one above the other. */
interface Lane {
  segments: Segment[];
  side: boolean;
}

interface StackPlan {
  width: number;
  lanes: Lane[];
}

/** Room between two groups sharing a lane. */
const STACK_GAP = 18;

function segmentsOf(group: DeckStack, max: number, side: boolean): Segment[] {
  const columns = splitColumns(group.columns.flat(), max);
  return columns.map((cards, index) => ({
    key: group.key,
    label: stackHeading(group),
    first: index === 0,
    span: columns.length,
    cards,
    side,
  }));
}

const segmentHeight = (segment: Segment, width: number) =>
  HEADING_H + stackHeight(segment.cards.length, segment.side ? width * SIDEBOARD_SCALE : width);

/**
 * The segments in lanes at card width `width`: a one-column group goes under
 * the one before it when both are one-column groups and the lane has the
 * height; anything else starts a lane. Null when a segment is taller than the body.
 */
function packLanes(segments: Segment[], width: number, height: number): Lane[] | null {
  const lanes: Lane[] = [];
  let used = 0;
  for (const segment of segments) {
    const h = segmentHeight(segment, width);
    if (h > height) return null;
    const lane = lanes[lanes.length - 1];
    const shares =
      lane !== undefined &&
      lane.side === segment.side &&
      segment.first &&
      segment.span === 1 &&
      lane.segments.every((other) => other.span === 1) &&
      used + STACK_GAP + h <= height;
    if (shares) {
      lane.segments.push(segment);
      used += STACK_GAP + h;
    } else {
      lanes.push({ segments: [segment], side: segment.side });
      used = h;
    }
  }
  return lanes;
}

/** The gap before lane `index`: a column of the same group, another group, or the sideboard's divider. */
function laneGap(lanes: Lane[], index: number): number {
  if (index === 0) return 0;
  const before = lanes[index - 1];
  const lane = lanes[index];
  if (lane.side && !before.side) return SIDEBOARD_GAP;
  return lane.segments[0].first ? GROUP_GAP : COLUMN_GAP;
}

function lanesWidth(lanes: Lane[], width: number): number {
  return lanes.reduce((total, lane, index) => {
    const w = lane.side ? width * SIDEBOARD_SCALE : width;
    return total + laneGap(lanes, index) + w + gutterOf(w);
  }, 0);
}

/** The widest card that fits the body when each stack is cut into columns of at most `max` cards. */
function planStacks(main: DeckStack[], side: DeckStack | null, max: number, body: Rect): StackPlan {
  const segments = [...main.flatMap((group) => segmentsOf(group, max, false)), ...(side ? segmentsOf(side, max, true) : [])];
  const fits = (w: number) => {
    const lanes = packLanes(segments, w, body.h);
    return lanes !== null && lanesWidth(lanes, w) <= body.w ? lanes : null;
  };
  // Wider cards make taller stacks and so more lanes: halve towards the largest that fits.
  let lo = 0;
  let hi = MAX_CARD_WIDTH;
  if (fits(hi)) lo = hi;
  else {
    for (let i = 0; i < 30; i += 1) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
  }
  const width = Math.floor(lo);
  return { width, lanes: fits(width) ?? packLanes(segments, width, body.h) ?? [] };
}

function stacksLayout(plan: StackPlan, body: Rect): Pick<PictureLayout, 'stacks' | 'sideboard' | 'divider'> {
  const width = plan.width;
  const sideWidth = Math.floor(width * SIDEBOARD_SCALE);
  const total = lanesWidth(plan.lanes, width);
  let x = body.x + Math.max(0, Math.floor((body.w - total) / 2));
  const boxes = new Map<string, StackBox>();
  let divider: Rect | null = null;
  plan.lanes.forEach((lane, index) => {
    const gap = laneGap(plan.lanes, index);
    if (lane.side && index > 0 && !plan.lanes[index - 1].side) divider = { x: x + gap / 2, y: body.y, w: 1, h: body.h };
    x += gap;
    const cardWidth = lane.side ? sideWidth : width;
    const gutter = gutterOf(cardWidth);
    const strip = Math.round(STRIP_RATIO * cardWidth);
    const height = Math.round(CARD_RATIO * cardWidth);
    const countPx = Math.max(13, Math.min(22, Math.round(cardWidth * 0.085)));
    let y = body.y;
    for (const segment of lane.segments) {
      const top = segment.first ? y : body.y;
      const slots: CardSlot[] = segment.cards.map((card, i) => {
        const last = i === segment.cards.length - 1;
        const cy = top + HEADING_H + i * strip;
        const rect = { x: x + gutter, y: cy, w: cardWidth, h: height };
        const countH = Math.min(strip, countPx + 6);
        return {
          card,
          rect,
          visible: { ...rect, h: last ? height : strip },
          last,
          count: { x, y: cy + (strip - countH) / 2, w: gutter - 6, h: countH },
        };
      });
      let box = boxes.get(segment.key);
      if (!box) {
        box = {
          key: segment.key,
          heading: { text: segment.label, rect: { x, y: top, w: gutter + cardWidth, h: HEADING_H - 10 }, px: HEADING_PX },
          columns: [],
          cardWidth,
        };
        boxes.set(segment.key, box);
      } else {
        // A group's heading runs over all its columns.
        box.heading.rect.w = x + gutter + cardWidth - box.heading.rect.x;
      }
      box.columns.push(slots);
      y = top + segmentHeight(segment, width) + STACK_GAP;
    }
    x += gutter + cardWidth;
  });
  const all = [...boxes.values()];
  return {
    stacks: all.filter((box) => box.key !== 'sideboard'),
    sideboard: all.find((box) => box.key === 'sideboard') ?? null,
    divider,
  };
}

interface Flow {
  headings: HeadingBox[];
  rows: ListRow[];
  /** Columns used. */
  columns: number;
}

/**
 * Flows groups down columns of `columnHeight`: a heading and at least one card
 * stay together, a group carries on at the top of the next column. Null when
 * more than `maxColumns` would be needed.
 */
function flowRows(groups: DeckStack[], rowH: number, columnHeight: number, maxColumns: number): Flow | null {
  const headingH = Math.round(rowH * 1.15);
  const headings: HeadingBox[] = [];
  const rows: ListRow[] = [];
  let column = 0;
  let y = 0;
  const px = Math.round(rowH * 0.54);
  for (const group of groups) {
    const cards = group.columns.flat();
    const space = y > 0 ? Math.round(rowH * 0.5) : 0;
    const whole = headingH + ROW_GAP + cards.length * (rowH + ROW_GAP) - ROW_GAP;
    // A group that would split but fits a column of its own starts one; a longer one carries on.
    const splits = y + space + whole > columnHeight;
    if (y > 0 && (y + space + headingH + ROW_GAP + rowH > columnHeight || (splits && whole <= columnHeight))) {
      column += 1;
      y = 0;
    }
    if (y > 0) y += space;
    if (y + headingH + ROW_GAP + rowH > columnHeight) {
      column += 1;
      y = 0;
    }
    headings.push({ text: stackHeading(group), rect: { x: column, y, w: 0, h: headingH }, px: Math.round(headingH * 0.6) });
    y += headingH + ROW_GAP;
    for (const card of cards) {
      if (y + rowH > columnHeight) {
        column += 1;
        y = 0;
      }
      rows.push({ card, rect: { x: column, y, w: 0, h: rowH }, count: { x: column, y, w: 0, h: rowH }, px });
      y += rowH + ROW_GAP;
    }
    if (column + 1 > maxColumns) return null;
  }
  return { headings, rows, columns: column + 1 };
}

function placeFlow(flow: Flow, left: number, top: number, columnWidth: number): Flow {
  const at = (rect: Rect) => ({ ...rect, x: left + rect.x * (columnWidth + COLUMN_GAP * 2), w: columnWidth, y: top + rect.y });
  return {
    columns: flow.columns,
    headings: flow.headings.map((heading) => ({ ...heading, rect: at(heading.rect) })),
    rows: flow.rows.map((row) => {
      const rect = at(row.rect);
      const countW = Math.round(row.rect.h * 1.25);
      return { ...row, rect, count: { x: rect.x, y: rect.y, w: countW, h: rect.h } };
    }),
  };
}

function listLayout(commanderGroup: DeckStack | null, main: DeckStack[], side: DeckStack | null, body: Rect) {
  const commanders = commanderGroup ? commanderGroup.columns.flat() : [];
  // The commander(s) whole, one above the other.
  const commanderWidth = commanders.length
    ? Math.floor(
        Math.min(
          MAX_COMMANDER_WIDTH,
          (body.h - Math.round(MAX_ROW_H * 1.15) - ROW_GAP - (commanders.length - 1) * 12) / commanders.length / CARD_RATIO,
        ),
      )
    : 0;
  const commanderArea = commanderWidth ? commanderWidth + SIDEBOARD_GAP : 0;
  const gap = COLUMN_GAP * 2;
  for (let rowH = MAX_ROW_H; rowH >= MIN_ROW_H; rowH -= 1) {
    const sideH = Math.max(MIN_ROW_H, Math.round(rowH * 0.85));
    const sideFlow = side ? flowRows([side], sideH, body.h, 12) : null;
    if (side && !sideFlow) continue;
    for (let columns = 1; columns <= 12; columns += 1) {
      const mainFlow = flowRows(main, rowH, body.h, columns);
      if (!mainFlow) continue;
      const sideColumns = sideFlow?.columns ?? 0;
      const fixed = commanderArea + (columns - 1) * gap + (sideColumns ? SIDEBOARD_GAP + (sideColumns - 1) * gap : 0);
      const columnWidth = Math.floor(Math.min(MAX_LIST_COLUMN, (body.w - fixed) / (columns + sideColumns * 0.85)));
      if (columnWidth < rowH * LIST_COLUMN_WIDTH_PER_ROW) break;
      const sideWidth = Math.floor(columnWidth * 0.85);
      const total = fixed + columns * columnWidth + sideColumns * sideWidth;
      let x = body.x + Math.max(0, Math.floor((body.w - total) / 2));
      // The commander's heading reads like the list's headings beside it.
      const headingH = Math.round(rowH * 1.15);
      const commanderSlots: CardSlot[] = commanders.map((card, index) => {
        const h = Math.round(commanderWidth * CARD_RATIO);
        const rect = { x, y: body.y + headingH + ROW_GAP + index * (h + 12), w: commanderWidth, h };
        return { card, rect, visible: rect, last: true, count: { x, y: rect.y, w: 0, h: 0 } };
      });
      const commanderHeading: HeadingBox | null = commanderGroup
        ? { text: stackHeading(commanderGroup), rect: { x, y: body.y, w: commanderWidth, h: headingH }, px: Math.round(headingH * 0.6) }
        : null;
      x += commanderArea;
      const placedMain = placeFlow(mainFlow, x, body.y, columnWidth);
      x += columns * columnWidth + (columns - 1) * gap;
      let divider: Rect | null = null;
      let placedSide: Flow | null = null;
      if (sideFlow) {
        x += SIDEBOARD_GAP;
        divider = { x: x - SIDEBOARD_GAP / 2, y: body.y, w: 1, h: body.h };
        placedSide = placeFlow(sideFlow, x, body.y, sideWidth);
      }
      return {
        commanders: commanderSlots,
        commanderHeading,
        headings: [...placedMain.headings, ...(placedSide?.headings ?? [])],
        rows: [...placedMain.rows, ...(placedSide?.rows ?? [])],
        divider,
      };
    }
  }
  return null;
}

/** The picture's layout for a deck (`deck_cards` as `/api/deck/share` gives it). */
export function pictureLayout(
  cards: GameDeckCardRow[],
  manaValue: ManaValues,
  head: PictureHeader,
  measure: Measure,
): PictureLayout {
  const base: PictureLayout = {
    width: PICTURE_WIDTH,
    height: PICTURE_HEIGHT,
    mode: 'stacks',
    header: header(measure, head),
    stacks: [],
    sideboard: null,
    commanders: [],
    commanderHeading: null,
    headings: [],
    rows: [],
    divider: null,
    empty: null,
  };
  const { main, sideboard } = deckStacks(cards, manaValue);
  if (main.length === 0) {
    return {
      ...base,
      empty: { text: 'No decklist was saved for this deck.', rect: { x: BODY.x, y: BODY.y, w: BODY.w, h: 40 }, px: 26 },
    };
  }
  // Stacks first, the sideboard beside them as a list (its cards would be too small to read
  // as pictures): over every column cut, the page's own (14 a column) winning a tie.
  const sideFlow = sideboard ? flowRows([sideboard], SIDE_ROW_H, BODY.h, 4) : null;
  const sideArea = sideFlow ? sideFlow.columns * SIDE_COLUMN_W + (sideFlow.columns - 1) * COLUMN_GAP * 2 : 0;
  const mainBody = sideFlow ? { ...BODY, w: BODY.w - sideArea - SIDEBOARD_GAP } : BODY;
  let best: StackPlan | null = null;
  for (const max of [14, ...Array.from({ length: 37 }, (_, i) => i + 4).filter((n) => n !== 14)]) {
    const plan = planStacks(main, null, max, mainBody);
    if (!best || plan.width > best.width) best = plan;
  }
  if (best && best.width >= MIN_CARD_WIDTH && (!sideboard || sideFlow)) {
    const mainWidth = lanesWidth(best.lanes, best.width);
    const total = mainWidth + (sideFlow ? SIDEBOARD_GAP + sideArea : 0);
    const left = BODY.x + Math.max(0, Math.floor((BODY.w - total) / 2));
    const stacks = stacksLayout(best, { ...BODY, x: left, w: mainWidth });
    if (!sideFlow) return { ...base, ...stacks };
    const sideLeft = left + mainWidth + SIDEBOARD_GAP;
    const placed = placeFlow(sideFlow, sideLeft, BODY.y, SIDE_COLUMN_W);
    return {
      ...base,
      ...stacks,
      // Its heading reads like the stacks' headings beside it.
      headings: placed.headings.map((heading) => ({ ...heading, rect: { ...heading.rect, h: HEADING_H - 10 }, px: HEADING_PX })),
      rows: placed.rows,
      divider: { x: sideLeft - SIDEBOARD_GAP / 2, y: BODY.y, w: 1, h: BODY.h },
    };
  }
  const commander = main[0]?.key === 'commander' ? main[0] : null;
  const rest = commander ? main.slice(1) : main;
  const list = listLayout(commander, rest, sideboard, BODY);
  if (list) return { ...base, mode: 'list', ...list };
  // More cards than any list can hold at the smallest rows: the stacks at whatever size they get.
  return { ...base, ...stacksLayout(planStacks(main, sideboard, 14, BODY), BODY) };
}

/** Every box the layout draws in, for tests: each must stay inside the margin. */
export function layoutBoxes(layout: PictureLayout): Array<{ kind: string; rect: Rect }> {
  const boxes: Array<{ kind: string; rect: Rect }> = [];
  const { header: head } = layout;
  boxes.push({ kind: 'name', rect: head.name.rect }, { kind: 'line', rect: head.line.rect }, { kind: 'brand', rect: head.brand.rect });
  head.pips.forEach((rect) => boxes.push({ kind: 'pip', rect }));
  for (const box of [...layout.stacks, ...(layout.sideboard ? [layout.sideboard] : [])]) {
    boxes.push({ kind: 'heading', rect: box.heading.rect });
    for (const column of box.columns) {
      for (const slot of column) {
        boxes.push({ kind: 'card', rect: slot.visible }, { kind: 'count', rect: slot.count });
        if (slot.last) boxes.push({ kind: 'card', rect: slot.rect });
      }
    }
  }
  layout.commanders.forEach((slot) => boxes.push({ kind: 'commander', rect: slot.rect }));
  if (layout.commanderHeading) boxes.push({ kind: 'heading', rect: layout.commanderHeading.rect });
  layout.headings.forEach((heading) => boxes.push({ kind: 'heading', rect: heading.rect }));
  layout.rows.forEach((row) => boxes.push({ kind: 'row', rect: row.rect }));
  if (layout.divider) boxes.push({ kind: 'divider', rect: layout.divider });
  if (layout.empty) boxes.push({ kind: 'empty', rect: layout.empty.rect });
  return boxes;
}

/** Mana symbols of a cost: "{1}{R/G}{R/G}" → ["1", "R/G", "R/G"]. */
export function costSymbols(cost: string | null | undefined): string[] {
  if (!cost) return [];
  return Array.from(cost.matchAll(/\{([^}]+)\}/g), (match) => match[1]);
}
