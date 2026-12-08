/**
 * Draws the deck picture on a Canvas 2D from `pictureLayout.ts`' boxes: the
 * dashboard's dark palette whatever the page's theme, card pictures where they
 * have loaded and a name-and-cost strip where they have not (so the picture is
 * a complete list offline), and the bundled mana symbols (`/icons/*.svg`, as
 * the stream widgets draw them). Card pictures are cards.scryfall.io images
 * loaded with CORS, so the canvas can be copied and saved: the local ones the
 * tracker sent, the rest asked of the page's batched lookup
 * (`cardImageBatch.ts`), never one request a card.
 */
import { requestCardImage } from '../cardImageBatch';
import { CANVAS_FONT, drawCardImage, ellipsize, roundRect } from '../canvas2d';
import {
  PICTURE_HEIGHT,
  PICTURE_WIDTH,
  costSymbols,
  type CardSlot,
  type HeadingBox,
  type ListRow,
  type Measure,
  type PictureLayout,
  type Rect,
} from './pictureLayout';

/** The dashboard's dark theme (styles.css `:root`). */
export const PICTURE_COLORS = {
  background: '#101418',
  panel: '#171d23',
  panelStrong: '#1f2730',
  text: '#edf2f7',
  muted: '#9aa7b5',
  subtle: '#728092',
  border: '#303a45',
  accent: '#f0c66c',
  badge: '#cac5c0',
  badgeText: '#111418',
} as const;

const MANA_ICONS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

/** How long Copy picture and Save picture wait for card pictures still loading. */
export const PICTURE_WAIT_MS = 3000;

/** Whether this browser can put a picture on the clipboard. */
export function canCopyPicture(): boolean {
  return typeof ClipboardItem !== 'undefined' && typeof navigator !== 'undefined' && typeof navigator.clipboard?.write === 'function';
}

/** Text measured on a canvas in the picture's font. */
export function canvasMeasure(ctx: CanvasRenderingContext2D): Measure {
  return (text, px, weight) => {
    ctx.font = `${weight} ${px}px ${CANVAS_FONT}`;
    return ctx.measureText(text).width;
  };
}

/** An image loaded for drawing on a canvas that will be read back (CORS). */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Image failed to load: ${url}`));
    image.src = url;
  });
}

/**
 * The pictures one deck needs: its cards' and the mana symbols. `onChange`
 * runs as each arrives (the preview fills in); `settled` waits for the rest at
 * most `timeoutMs`, and the picture is drawn with whatever has come.
 */
export class PictureImages {
  readonly cards = new Map<string, HTMLImageElement>();
  readonly icons = new Map<string, HTMLImageElement>();
  private readonly pending: Promise<void>[] = [];
  private live = true;

  constructor(names: readonly string[], local: Record<string, string>, onChange: () => void) {
    const done = () => {
      if (this.live) onChange();
    };
    for (const symbol of MANA_ICONS) {
      this.pending.push(
        loadImage(`/icons/${symbol}.svg`).then(
          (image) => {
            this.icons.set(symbol, image);
            done();
          },
          () => undefined,
        ),
      );
    }
    for (const name of new Set(names)) {
      const url = local[name] ? Promise.resolve(local[name]) : requestCardImage({ name, size: 'normal' });
      this.pending.push(
        url
          .then((found) => (found ? loadImage(found) : null))
          .then(
            (image) => {
              if (!image) return;
              this.cards.set(name, image);
              done();
            },
            () => undefined,
          ),
      );
    }
  }

  /** Every picture in, or `timeoutMs` gone by. */
  settled(timeoutMs: number): Promise<void> {
    return Promise.race([
      Promise.all(this.pending).then(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
    ]);
  }

  dispose(): void {
    this.live = false;
  }
}

export interface PictureAssets {
  cards: ReadonlyMap<string, HTMLImageElement>;
  icons: ReadonlyMap<string, HTMLImageElement>;
  /** A card's mana cost ("{1}{R}"), or null. */
  costOf: (name: string) => string | null | undefined;
}

function text(ctx: CanvasRenderingContext2D, box: HeadingBox, weight: number, color: string, align: CanvasTextAlign = 'left'): void {
  ctx.font = `${weight} ${box.px}px ${CANVAS_FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const x = align === 'right' ? box.rect.x + box.rect.w : box.rect.x;
  ctx.fillText(ellipsize(ctx, box.text, box.rect.w), x, box.rect.y + box.rect.h / 2);
}

/** The width a cost's symbols take at `size`. */
function costWidth(symbols: string[], size: number): number {
  if (symbols.length === 0) return 0;
  return symbols.length * size + (symbols.length - 1) * Math.max(1, Math.round(size * 0.1));
}

/** Mana symbols right-aligned ending at `right`, centred on `cy`. */
function drawCost(ctx: CanvasRenderingContext2D, symbols: string[], right: number, cy: number, size: number, icons: PictureAssets['icons']): void {
  const gap = Math.max(1, Math.round(size * 0.1));
  let x = right - costWidth(symbols, size);
  for (const symbol of symbols) {
    const icon = icons.get(symbol.toUpperCase());
    if (icon) {
      ctx.drawImage(icon, x, cy - size / 2, size, size);
    } else {
      ctx.beginPath();
      ctx.arc(x + size / 2, cy, size / 2, 0, Math.PI * 2);
      ctx.fillStyle = PICTURE_COLORS.badge;
      ctx.fill();
      ctx.fillStyle = PICTURE_COLORS.badgeText;
      ctx.font = `700 ${Math.round(size * (symbol.length > 1 ? 0.42 : 0.66))}px ${CANVAS_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(symbol.replace('/', ''), x + size / 2, cy + size * 0.04);
    }
    x += size + gap;
  }
}

/**
 * A card's name from `left` and its cost ending at `right`. The name comes
 * first: the cost is left out when both do not fit, and only a name too long
 * for the whole room is cut with "…".
 */
function drawNameAndCost(
  ctx: CanvasRenderingContext2D,
  name: string,
  font: string,
  cost: string | null | undefined,
  size: number,
  left: number,
  right: number,
  cy: number,
  icons: PictureAssets['icons'],
): void {
  const symbols = costSymbols(cost);
  const costW = costWidth(symbols, size);
  ctx.font = font;
  const nameW = ctx.measureText(name).width;
  const withCost = costW > 0 && left + nameW + 8 + costW <= right;
  if (withCost) drawCost(ctx, symbols, right, cy, size, icons);
  ctx.font = font;
  ctx.fillStyle = PICTURE_COLORS.text;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(withCost ? name : ellipsize(ctx, name, right - left), left, cy);
}

/** A card with no picture: a strip with its name and cost, as the game page draws it. */
function drawStrip(ctx: CanvasRenderingContext2D, rect: Rect, name: string, assets: PictureAssets, radius: number): void {
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fillStyle = PICTURE_COLORS.panelStrong;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = PICTURE_COLORS.border;
  ctx.stroke();
  const px = Math.max(11, Math.min(17, Math.round(rect.h * 0.5)));
  const pad = Math.max(6, Math.round(rect.h * 0.3));
  const cy = rect.y + rect.h / 2;
  drawNameAndCost(ctx, name, `650 ${px}px ${CANVAS_FONT}`, assets.costOf(name), Math.round(px * 1.05), rect.x + pad, rect.x + rect.w - pad, cy, assets.icons);
}

function drawCount(ctx: CanvasRenderingContext2D, slot: CardSlot, px: number): void {
  ctx.font = `800 ${px}px ${CANVAS_FONT}`;
  ctx.fillStyle = PICTURE_COLORS.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(slot.card.quantity), slot.count.x + slot.count.w, slot.count.y + slot.count.h / 2);
}

function drawColumn(ctx: CanvasRenderingContext2D, column: CardSlot[], width: number, assets: PictureAssets): void {
  const radius = Math.max(4, Math.round(width * 0.045));
  const countPx = Math.max(13, Math.min(22, Math.round(width * 0.085)));
  column.forEach((slot, index) => {
    const image = assets.cards.get(slot.card.display_name);
    if (index > 0 && image) {
      // A soft edge over the card above, as a card laid on another.
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = -1;
      roundRect(ctx, slot.rect.x, slot.rect.y, slot.rect.w, slot.visible.h, radius);
      ctx.fillStyle = PICTURE_COLORS.background;
      ctx.fill();
      ctx.restore();
    }
    if (image) {
      ctx.save();
      // Only what shows: the strip (and the corners the next card's rounded corners leave), or the whole last card.
      ctx.beginPath();
      ctx.rect(slot.rect.x, slot.rect.y, slot.rect.w, slot.last ? slot.rect.h : slot.visible.h + radius);
      ctx.clip();
      drawCardImage(ctx, image, slot.rect.x, slot.rect.y, slot.rect.w, slot.rect.h, radius);
      ctx.restore();
    } else {
      drawStrip(ctx, { ...slot.visible, h: Math.round(width * 0.14) }, slot.card.display_name, assets, radius);
    }
    drawCount(ctx, slot, countPx);
  });
}

/** The part of a card picture (Scryfall's 488×680) that holds its art. */
const ART = { x: 0.085, y: 0.11, w: 0.83, h: 0.445 };

function drawRow(ctx: CanvasRenderingContext2D, row: ListRow, assets: PictureAssets): void {
  const { rect } = row;
  const radius = Math.max(4, Math.round(rect.h * 0.22));
  ctx.save();
  roundRect(ctx, rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fillStyle = PICTURE_COLORS.panelStrong;
  ctx.fill();
  ctx.clip();
  const image = assets.cards.get(row.card.display_name);
  if (image) {
    // The card's art behind the right of the strip, fading into it.
    const artW = rect.w * 0.6;
    const left = rect.x + rect.w - artW;
    const sw = image.naturalWidth * ART.w;
    const sh = Math.min(image.naturalHeight * ART.h, (sw * rect.h) / artW);
    const sy = image.naturalHeight * (ART.y + ART.h / 2) - sh / 2;
    try {
      ctx.drawImage(image, image.naturalWidth * ART.x, sy, sw, sh, left, rect.y, artW, rect.h);
    } catch {
      // A picture that cannot be drawn leaves the plain strip.
    }
    const fade = ctx.createLinearGradient(left, 0, rect.x + rect.w, 0);
    fade.addColorStop(0, 'rgba(31, 39, 48, 1)');
    fade.addColorStop(0.55, 'rgba(31, 39, 48, 0.72)');
    fade.addColorStop(1, 'rgba(31, 39, 48, 0.45)');
    ctx.fillStyle = fade;
    ctx.fillRect(left, rect.y, artW, rect.h);
  }
  ctx.restore();
  const cy = rect.y + rect.h / 2;
  ctx.font = `800 ${row.px}px ${CANVAS_FONT}`;
  ctx.fillStyle = PICTURE_COLORS.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(row.card.quantity), row.count.x + row.count.w / 2, cy);
  const pad = Math.max(5, Math.round(rect.h * 0.25));
  const nameX = row.count.x + row.count.w;
  drawNameAndCost(ctx, row.card.display_name, `650 ${row.px}px ${CANVAS_FONT}`, assets.costOf(row.card.display_name), Math.round(rect.h * 0.62), nameX, rect.x + rect.w - pad, cy, assets.icons);
}

/** The whole picture, from scratch, onto a 1600×900 context. */
export function drawPicture(ctx: CanvasRenderingContext2D, layout: PictureLayout, assets: PictureAssets): void {
  ctx.save();
  ctx.fillStyle = PICTURE_COLORS.background;
  ctx.fillRect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT);
  const { header } = layout;
  text(ctx, header.name, 800, PICTURE_COLORS.text);
  header.pips.forEach((rect, index) => {
    const icon = assets.icons.get(header.colors[index]);
    if (icon) ctx.drawImage(icon, rect.x, rect.y, rect.w, rect.h);
  });
  text(ctx, header.line, 500, PICTURE_COLORS.muted);
  text(ctx, header.brand, 600, PICTURE_COLORS.muted, 'right');
  ctx.fillStyle = PICTURE_COLORS.border;
  ctx.fillRect(header.rule.x, header.rule.y, header.rule.w, header.rule.h);
  if (layout.divider) ctx.fillRect(layout.divider.x, layout.divider.y, layout.divider.w, layout.divider.h);
  if (layout.empty) text(ctx, layout.empty, 500, PICTURE_COLORS.muted);

  for (const box of [...layout.stacks, ...(layout.sideboard ? [layout.sideboard] : [])]) {
    text(ctx, box.heading, 700, box.key === 'sideboard' ? PICTURE_COLORS.muted : PICTURE_COLORS.text);
    for (const column of box.columns) drawColumn(ctx, column, box.cardWidth, assets);
  }

  if (layout.commanderHeading) text(ctx, layout.commanderHeading, 700, PICTURE_COLORS.text);
  for (const slot of layout.commanders) {
    const image = assets.cards.get(slot.card.display_name);
    if (image) drawCardImage(ctx, image, slot.rect.x, slot.rect.y, slot.rect.w, slot.rect.h, Math.round(slot.rect.w * 0.045));
    else drawStrip(ctx, { ...slot.rect, h: Math.round(slot.rect.w * 0.14) }, slot.card.display_name, assets, 8);
  }
  for (const heading of layout.headings) {
    text(ctx, heading, 700, /^Sideboard/.test(heading.text) ? PICTURE_COLORS.muted : PICTURE_COLORS.text);
  }
  for (const row of layout.rows) drawRow(ctx, row, assets);
  ctx.restore();
}

/** The picture as a PNG. */
export function pictureBlob(layout: PictureLayout, assets: PictureAssets): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE_WIDTH;
  canvas.height = PICTURE_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('This browser cannot draw the picture.'));
  drawPicture(ctx, layout, assets);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made.'))), 'image/png');
  });
}
