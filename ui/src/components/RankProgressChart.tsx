import { useMemo, useState } from 'react';
import type { MatchLevelSummary, RankProgressRow } from '../api';
import { formatPercent } from '../dashboardData';
import { formatDate, formatDateTime, rankText } from '../format';
import { normalizedRankRows, rankPlot, type RankScale } from '../rankRows';
import { rankName, rankOrder } from '../stream/liveView';
import { HistoryPlot } from './HistoryPlot';

function RankCards({ rows, record, filtered, latestSeason }: {
  rows: RankProgressRow[];
  record?: MatchLevelSummary | null;
  filtered: boolean;
  latestSeason: boolean;
}) {
  const latest = rows.at(-1);
  const peak = rows.length ? rows.reduce((a, b) => rankOrder(b) > rankOrder(a) ? b : a) : null;
  if (!latest && !record) return null;
  return (
    <section className="rank-cards" aria-label="Season ranked record">
      {latest && <div className="rank-current">
        <span>{latestSeason ? 'Latest rank' : 'Last recorded'}</span>
        <strong>{rankName(latest)}
          {latest.rank_class !== 'Mythic' && <span className="rank-steps" aria-hidden="true">
            {Array.from({ length: latest.rank_steps }, (_, i) => <i key={i} className={i < latest.rank_step ? 'filled' : ''} />)}
          </span>}
        </strong>
        <small>{latest.rank_class !== 'Mythic' && `${latest.rank_step} of ${latest.rank_steps} steps · `}{formatDate(latest.captured_at)}</small>
      </div>}
      {record && <div>
        <span>{filtered ? 'Filtered record' : 'Season record'}</span>
        <strong>{record.wins}–{record.losses}</strong>
        <small>{record.matches ? `${formatPercent(record.win_rate)} in ${record.matches} ${record.matches === 1 ? 'match' : 'matches'}` : 'No decided matches'}</small>
      </div>}
      {peak && <div>
        <span>Season best</span>
        <strong>{rankText(peak)}</strong>
        <small>Started at {rankText(rows[0])}</small>
      </div>}
      {record && <div>
        <span>Longest streaks</span>
        <strong><span className="rank-wins">{record.longest_win}W</span> <span className="rank-losses">{record.longest_loss}L</span></strong>
        <small>{filtered ? 'Filtered matches' : 'Ranked matches'}</small>
      </div>}
    </section>
  );
}

function RankTip({ row, promotion }: { row: RankProgressRow; promotion: boolean }) {
  const result = row.match_result ?? (row.best_of === 1 ? row.outcome : null);
  return <>
    <b>{promotion && 'Promoted · '}{rankText(row)}</b>
    <br />{formatDateTime(row.captured_at)}
    {result && ` · Match ${result}`}
    {row.deck_name && <><br />{row.deck_name}</>}
  </>;
}

export function RankProgressChart({ rows, season, all, filtered = false, latestSeason = true }: {
  rows: RankProgressRow[];
  season?: MatchLevelSummary | null;
  all?: MatchLevelSummary;
  filtered?: boolean;
  latestSeason?: boolean;
}) {
  const normalized = useMemo(() => normalizedRankRows(rows), [rows]);
  const [choice, setChoice] = useState<RankScale>('climb');
  const percentile = rows.some(row => row.rank_class === 'Mythic' && !row.mythic_rank && row.mythic_percentile != null);
  const place = rows.some(row => row.rank_class === 'Mythic' && (row.mythic_rank ?? 0) > 0);
  const scale = (choice === 'place' && !place) || (choice === 'percentile' && !percentile) ? 'climb' : choice;
  const { samples, values, ticks, promotions } = useMemo(() => rankPlot(normalized, scale), [normalized, scale]);
  const latest = samples.at(-1);
  const last = samples.length - 1;

  return (
    <div className="rank-overview">
      <RankCards rows={normalized} record={season} filtered={filtered} latestSeason={latestSeason} />
      {latest ? (
        <figure className="trend-chart rank-progress-chart" aria-label={`Constructed rank progress for season ${latest.season_ordinal}`}>
          <HistoryPlot key={scale} values={values} ticks={ticks} stepped
            label={`Rank progress across ${samples.length} snapshots, currently ${latest.rank_class === 'Mythic' ? rankText(latest) : latest.rank_label}`}
            marks={[
              ...(last ? [{ index: 0, tone: 'start' as const }] : []),
              ...promotions.map(index => ({ index, tone: 'high' as const })),
              { index: last, tone: 'latest' },
            ]}
            describe={i => <RankTip row={samples[i]} promotion={promotions.includes(i)} />} />
          <div className="trend-axis">
            <span>{formatDate(samples[0].captured_at)}</span>
            <span className="trend-axis-record">{samples.length} rank {last ? 'snapshots' : 'snapshot'}</span>
            <span>{last ? formatDate(latest.captured_at) : ''}</span>
          </div>
        </figure>
      ) : <p className="empty-state">No constructed rank snapshots have been captured yet.</p>}
      <div className="rank-footer">
        {all && all.matches > 0 && <details>
          <summary>{filtered ? 'Overview filters' : 'All seasons'} <b>{all.wins}–{all.losses} · {formatPercent(all.win_rate)}</b> {all.matches} {all.matches === 1 ? 'match' : 'matches'}</summary>
          <p>Longest streaks · <span className="rank-wins">{all.longest_win} wins</span> · <span className="rank-losses">{all.longest_loss} losses</span></p>
        </details>}
        {latest && (percentile || place ? (
          <select aria-label="Rank chart scale" value={scale} onChange={e => setChoice(e.target.value as RankScale)}>
            <option value="climb">Season climb</option>
            <option value="full">Full ladder</option>
            {percentile && <option value="percentile">Mythic percentile</option>}
            {place && <option value="place">Mythic leaderboard</option>}
          </select>
        ) : (
          <label><input type="checkbox" checked={scale === 'full'} onChange={e => setChoice(e.target.checked ? 'full' : 'climb')} /> Full ladder</label>
        ))}
      </div>
    </div>
  );
}
