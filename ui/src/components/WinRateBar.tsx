import { formatPercent } from '../dashboardData';

interface WinRateBarProps {
  wins: number;
  losses: number;
  winRate: number | null;
  showRecord?: boolean;
}

export function WinRateBar({ wins, losses, winRate, showRecord }: WinRateBarProps) {
  const decided = wins + losses;
  if (decided === 0 || winRate === null || winRate === undefined) {
    return <span className="win-rate-value">—</span>;
  }
  const winShare = (100 * wins) / decided;
  return (
    <div className={showRecord ? 'win-rate-cell win-rate-with-record' : 'win-rate-cell'} title={`${wins}W – ${losses}L`}>
      {showRecord && <span className="win-rate-record">{wins}W–{losses}L</span>}
      <span className="win-rate-value">{formatPercent(winRate)}</span>
      <span className="win-rate-track" aria-hidden="true">
        <span className="win-rate-fill" style={{ width: `${winShare}%` }} />
      </span>
    </div>
  );
}
