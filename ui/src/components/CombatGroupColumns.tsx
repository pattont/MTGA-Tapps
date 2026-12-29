import type { ReactNode } from 'react';
import { scryShare } from '../combatResources';

/** One Combat & Resources category table: rows are [label, you, opp] cells. */
export interface CombatGroupTable {
  title: string;
  rows: [string, ReactNode, ReactNode][];
}

/** The muted "(N drawn)" suffix stays together when the value wraps. */
// eslint-disable-next-line react-refresh/only-export-components
export function withDrawnSuffix(played: ReactNode, drawn: ReactNode): ReactNode {
  return (
    <span className="stat-with-drawn">
      {played} <span className="stat-drawn-suffix">({drawn} drawn)</span>
    </span>
  );
}

/**
 * "1 (33%)": a scried-to-top or scried-to-bottom count with its share of
 * everything scried as the same small muted suffix as "(N drawn)". Works on
 * per-game totals and on per-game averages alike (a ratio of averages over
 * the same games is the ratio of the sums). The share is left off until
 * anything has been scried.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function withScryShare(
  value: number | null | undefined,
  top: number | null | undefined,
  bottom: number | null | undefined,
): ReactNode {
  if (value == null) {
    return null;
  }
  const share = scryShare(value, top, bottom);
  if (share === null) {
    return String(value);
  }
  return (
    <span className="stat-with-drawn">
      {value} <span className="stat-drawn-suffix">({share}%)</span>
    </span>
  );
}

/** The deck page keeps each group in a fixed column. */
export function CombatGroupColumns({ columns }: { columns: CombatGroupTable[][] }) {
  return (
    <div className="combat-columns">
      {columns.map((groups, index) => (
        <div key={index} className="combat-column">
          {groups.map((group) => (
            <div key={group.title} className="combat-group">
              <table className="combat-group-table">
                <caption className="visually-hidden">{group.title} stats by seat</caption>
                <thead>
                  <tr>
                    <th scope="col">{group.title}</th>
                    <th scope="col" className="numeric">
                      You
                    </th>
                    <th scope="col" className="numeric">
                      Opp
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map(([label, you, opp]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td className="numeric">{you}</td>
                      <td className="numeric">{opp}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Skip categories missing from the deck profile. */
// eslint-disable-next-line react-refresh/only-export-components
export function bucketCombatGroups(groups: CombatGroupTable[]): CombatGroupTable[][] {
  const buckets = [
    ['Attack', 'Block', 'Life'],
    ['Cards', 'Scry'],
    ['Removal', 'Bounce', 'Land Destruction'],
    ['Counter Magic', 'Tokens'],
  ];
  const byTitle = new Map(groups.map((group) => [group.title, group]));
  return buckets.map((titles) =>
    titles.flatMap((title) => {
      const group = byTitle.get(title);
      return group ? [group] : [];
    }),
  );
}
