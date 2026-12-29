import { matchesSearch, type GameSearch } from '../gameSearch';
/**
 * All Games' own row filter: the format pill and the two color filters (your
 * deck's and the opponent's), which the page applies in the browser. The table and the Games Report both
 * use it, so a report of another period is filtered exactly as the table is.
 */
import type { AllGamesRow } from '../api';
import { hasColors } from '../colorOptions';
import { quickFilterPredicate } from '../quickFilters';
import { limitedBase } from '../formatMix';

export function rowsInView(
  rows: AllGamesRow[],
  view: { search?: GameSearch; quick: string; queue?: string; colors?: string | null; deckColors?: string | null },
): AllGamesRow[] {
  const matchesQuick = quickFilterPredicate(view.quick);
  return rows.filter(
    (row) =>
      (!view.queue || row.format_label === view.queue || limitedBase(row.format_label) === view.queue) &&
      matchesQuick(row.format_label.toLocaleLowerCase()) &&
      hasColors(row.opp_colors, view.colors ?? '') &&
      hasColors(row.deck_colors, view.deckColors ?? '') && matchesSearch(row, view.search),
  );
}
