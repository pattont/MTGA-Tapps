/**
 * How a game's damage figures were counted.
 *
 * Since migration 42 the tracker counts damage only from Arena's damage
 * events: damage dealt is damage to the opposing player, damage to creatures
 * and planeswalkers is its own figure, and life a player pays (a shock land,
 * "pay 2 life") is life paid. Games recorded before that, and not recounted
 * from their replay rows, keep the old numbers: damage dealt then included
 * damage to creatures and planeswalkers and could count a combat hit twice.
 * A stats row tells which by `damage_to_permanents` (null = old); averages
 * say it as `damage_basis`. Pages never average the two kinds together.
 */
export type DamageBasis = 'new' | 'old';

/** The one-line note shown wherever old numbers appear. */
export const OLD_DAMAGE_LABEL = 'Old count';
export const OLD_DAMAGE_TOOLTIP =
  'Counted before damage came only from Arena’s damage events: damage dealt also included ' +
  'damage to creatures and planeswalkers, a combat hit could count twice, and life a player ' +
  'paid counted as self damage.';

/** True when a game's stats row was counted from damage events alone. */
export function isNewDamageCount(stats: { damage_to_permanents?: number | null } | null | undefined): boolean {
  return stats?.damage_to_permanents !== null && stats?.damage_to_permanents !== undefined;
}

/** A row's basis; an older server sends none, and its numbers are old. */
export function damageBasisOf(row: { damage_basis?: DamageBasis } | null | undefined): DamageBasis {
  return row?.damage_basis === 'new' ? 'new' : 'old';
}

/** "Damage figures from N of M games" when a damage average covers fewer games than the row shows. */
export function damageCoverage(damageGames: number | null | undefined, games: number | null | undefined): string | null {
  if (damageGames === null || damageGames === undefined || !games || damageGames >= games) return null;
  return `Damage figures from ${damageGames} of ${games} games`;
}

/** The tooltip of a damage average: how many games it covers, then the old-count note when it is old. */
export function damageTitle(
  row: { damage_basis?: DamageBasis; damage_games?: number } | null | undefined,
  games: number | null | undefined,
): string | undefined {
  const parts = [damageCoverage(row?.damage_games, games)];
  if (damageBasisOf(row) === 'old') parts.push(OLD_DAMAGE_TOOLTIP);
  const title = parts.filter(Boolean).join('. ');
  return title || undefined;
}
