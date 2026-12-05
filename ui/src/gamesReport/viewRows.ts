/**
 * All Games' own row filter: the format pill and the opponent-color filter,
 * which the page applies in the browser. The table and the Games Report both
 * use it, so a report of another period is filtered exactly as the table is.
 */
import type { AllGamesRow } from '../api';
import { quickFilterPredicate } from '../quickFilters';

export function rowsInView(rows: AllGamesRow[], view: { quick: string; colors?: string | null }): AllGamesRow[] {
  const matchesQuick = quickFilterPredicate(view.quick);
  return rows.filter((row) => {
    if (!matchesQuick(row.format_label.toLocaleLowerCase())) return false;
    if (view.colors && (row.opp_colors ?? '') !== view.colors) return false;
    return true;
  });
}
