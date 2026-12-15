/**
 * How a game's damage figures were counted.
 *
 * Only games with Arena damage events, including successful replay recounts,
 * have reliable damage. Older servers may still send legacy totals.
 */
export type DamageBasis = 'new' | 'old';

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
  if (!damageGames || !games || damageGames >= games) return null;
  return `Damage figures from ${damageGames} of ${games} games`;
}

/** Sample size for a damage average that covers part of the history. */
export function damageTitle(
  row: { damage_basis?: DamageBasis; damage_games?: number } | null | undefined,
  games: number | null | undefined,
): string | undefined {
  return damageBasisOf(row) === 'new' ? damageCoverage(row?.damage_games, games) ?? undefined : undefined;
}
