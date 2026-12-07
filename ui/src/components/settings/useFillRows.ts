import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { fitRows, type RowFit } from '../../ai/aiModel';

/** Heights within this many pixels are the same height. */
const SAME = 0.5;

/**
 * How many rows of the model price table to draw so the AI provider card ends
 * where the column of feature cards beside it does (Settings → AI). It measures
 * the card against the last feature card and asks `fitRows`; stacked in one
 * column, with `off`, or where nothing can be measured, it answers `min` rows.
 * The table carries what it was drawn with as `data-stretch` and `data-rest`.
 */
export function useFillRows(table: RefObject<HTMLTableElement | null>, { min, max, off }: { min: number; max: number; off: boolean }): RowFit {
  const [fit, setFit] = useState<RowFit>({ rows: Math.min(min, max), stretch: 0, rest: 0 });
  const current = useRef(fit);
  // A row count that turned out too tall for this much room: not tried again.
  const tooMany = useRef<{ total: number; rows: number } | null>(null);

  useLayoutEffect(() => {
    const none: RowFit = { rows: Math.min(min, max), stretch: 0, rest: 0 };
    const apply = (next: RowFit) => {
      const now = current.current;
      if (now.rows === next.rows && now.stretch === next.stretch && Math.abs(now.rest - next.rest) < SAME) return;
      current.current = next;
      setFit(next);
    };
    const element = table.current;
    const card = element?.closest<HTMLElement>('.dashboard-section') ?? null;
    const features = element?.closest('.settings-ai-columns')?.querySelector<HTMLElement>('.settings-ai-features') ?? null;
    if (off || !element || !card || !features || typeof ResizeObserver === 'undefined') {
      apply(none);
      return undefined;
    }

    const measure = () => {
      const body = element.tBodies[0];
      const last = features.lastElementChild;
      if (!body || !last) return apply(none);
      const cardBox = card.getBoundingClientRect();
      const featuresBox = features.getBoundingClientRect();
      // One column: the feature cards are under this card, not beside it.
      if (featuresBox.left < cardBox.right - 1 || cardBox.height === 0) return apply(none);
      // What the rows on screen were drawn with, which a render in between may trail.
      const stretch = Number(element.dataset.stretch) || 0;
      const rest = Number(element.dataset.rest) || 0;
      const drawn = body.rows.length;
      const bodyHeight = body.getBoundingClientRect().height;
      const room = last.getBoundingClientRect().bottom - cardBox.bottom;
      const total = bodyHeight + rest + room;
      const limit = tooMany.current && Math.abs(tooMany.current.total - total) < 2 ? tooMany.current : null;
      if (!limit) tooMany.current = null;
      const next = fitRows({ bodyHeight, rows: drawn, stretch, rest, room, min, max: limit ? Math.min(max, limit.rows - 1) : max });
      // Rows taller than the ones measured (a wrapped name) can overshoot: remember it.
      if (next.rows < drawn && room < -SAME) tooMany.current = { total, rows: limit ? Math.min(limit.rows, drawn) : drawn };
      return apply(next);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(card);
    observer.observe(features);
    for (const child of features.children) observer.observe(child);
    measure();
    return () => observer.disconnect();
  }, [table, min, max, off]);

  return fit;
}
