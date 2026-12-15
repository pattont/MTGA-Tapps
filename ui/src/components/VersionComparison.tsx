import { ExperimentNote } from './ExperimentNote';
import { useState } from 'react';
import type { DeckVersionRow } from '../api';
import { versionDiff } from '../versionDiff';
import { formatPercent } from '../dashboardData';

export function VersionComparison({ deck, rows }: { deck: string; rows: DeckVersionRow[] }) {
  const [from, setFrom] = useState(rows.length - 2);
  const [to, setTo] = useState(rows.length - 1);
  const before = rows[from].win_rate;
  const after = rows[to].win_rate;
  const delta = before == null || after == null ? null : Number((after - before).toFixed(1));
  const changes = versionDiff(rows, from, to);
  const pair = [rows[from], rows[to]];
  return (
    <details className="history-tool">
      <summary>Compare deck versions</summary>
      <div className="history-controls">
        {pair.map((_, side) => (
          <label key={side}>{side ? 'Compare with' : 'Baseline'}
            <select value={side ? to : from} onChange={(event) => {
              const index = Number(event.target.value);
              if (side) {
                if (index === from) setFrom(to);
                setTo(index);
              } else {
                if (index === to) setTo(from);
                setFrom(index);
              }
            }}>
              {rows.map((version, i) => <option key={version.version} value={i}>
                Version {version.version} · {version.first_played?.slice(0, 10) ?? 'Undated'}
              </option>)}
            </select>
          </label>
        ))}
      </div>
      <ExperimentNote deck={deck} pair={pair} />
      <div className="history-stats">
        {pair.map((row) => <div key={row.version}>Version {row.version} · {row.games} {row.games === 1 ? 'game' : 'games'}
          <strong>{row.wins}–{row.losses} · {formatPercent(row.win_rate)}</strong></div>)}
        <div>Win rate change<strong>{delta == null ? '—' : `${delta > 0 ? '+' : ''}${delta} percentage point${Math.abs(delta) === 1 ? '' : 's'}`}</strong></div>
      </div>
      <div className="version-changes">
        {changes?.map(([name, count]) => <span key={name} className={count > 0 ? 'version-change version-change-in' : 'version-change version-change-out'}>
          {count > 0 ? '+' : '−'}{Math.abs(count)} {name}
        </span>) ?? 'Changes unavailable'}
      </div>
      <p>{pair.some((row) => row.wins + row.losses < 10) && 'Small sample. '}Different opponents and play order can affect these results. Each record includes all games with that version in view.</p>
    </details>
  );
}
