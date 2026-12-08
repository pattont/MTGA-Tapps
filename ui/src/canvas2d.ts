/**
 * Canvas 2D helpers shared by the replay's video frames
 * (`replay/export/frameComposer.ts`) and the deck picture
 * (`deckShare/pictureComposer.ts`): rounded rectangles, text cut with "…" to a
 * width, and a card picture clipped to rounded corners.
 */

export const CANVAS_FONT = '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif';

export function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

export function drawCardImage(ctx: CanvasRenderingContext2D, image: CanvasImageSource | null, x: number, y: number, w: number, h: number, r: number): void {
  ctx.save();
  roundRect(ctx, x, y, w, h, r);
  ctx.clip();
  if (image) {
    try {
      ctx.drawImage(image, x, y, w, h);
    } catch {
      ctx.fillStyle = '#1b222c';
      ctx.fillRect(x, y, w, h);
    }
  } else {
    ctx.fillStyle = '#1b222c';
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}
