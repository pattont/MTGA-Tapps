import type { BrawlSummary as BrawlSummaryData, CommanderRow } from '../api';
import {
  bestCommander,
  queuesToShow,
  recordInGames,
  recordText,
  winShare,
  worstOpponentCommander,
} from '../brawlSummary';
import { useCommanderArt } from '../commanderArt';
import { formatPercent } from '../dashboardData';
import { rateOf } from '../matchups';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { RateCell } from './RateCell';

/** A thin win/loss bar; nothing without a decided game. */
function RecordBar({ wins, losses }: { wins: number; losses: number }) {
  const share = winShare(wins, losses);
  if (share === null) return null;
  return (
    <span className="win-rate-track brawl-bar" aria-hidden="true">
      <span className="win-rate-fill" style={{ width: `${share}%` }} />
    </span>
  );
}

function CommanderCard({
  label,
  row,
  detail,
}: {
  label: string;
  row: CommanderRow;
  detail: string;
}) {
  const artUrl = useCommanderArt(row.commander);
  return (
    <article className="brawl-card brawl-commander">
      {artUrl ? (
        <span
          aria-hidden="true"
          className="brawl-commander-art"
          style={{ backgroundImage: `url(${artUrl})` }}
        />
      ) : null}
      <span className="brawl-eyebrow">{label}</span>
      <span className="brawl-commander-name">
        <CardLink cardName={row.commander} />
      </span>
      <span className="brawl-commander-detail">
        {row.colors ? <ColorPips colors={row.colors} size={14} /> : null}
        <span>{detail}</span>
      </span>
    </article>
  );
}

/**
 * The Brawl section's summary row: your record, your record in each Brawl
 * queue (when you played more than one), your best commander and the opponent
 * commander you do worst against. Every card is one height whatever a
 * commander's name is.
 */
export function BrawlSummary({
  summary,
  yourCommanders,
  facedCommanders,
}: {
  summary: BrawlSummaryData;
  yourCommanders: CommanderRow[];
  facedCommanders: CommanderRow[];
}) {
  const queues = queuesToShow(summary);
  const best = bestCommander(yourCommanders);
  const worst = worstOpponentCommander(facedCommanders);
  const cards = 1 + (queues.length ? 1 : 0) + (best ? 1 : 0) + (worst ? 1 : 0);
  return (
    <section aria-label="Brawl record" className="brawl-summary" data-cards={cards}>
      <article className="brawl-card brawl-record">
        <span className="brawl-eyebrow">Brawl record</span>
        <span className="brawl-rate">
          <RateCell rate={rateOf(summary.wins, summary.losses)} />
        </span>
        <span className="brawl-record-line">
          {recordInGames(summary.wins, summary.losses, summary.games)}
        </span>
        <RecordBar losses={summary.losses} wins={summary.wins} />
      </article>
      {queues.length ? (
        <article className="brawl-card brawl-queues">
          <span className="brawl-eyebrow" id="brawl-queues-label">
            By queue
          </span>
          <ul aria-labelledby="brawl-queues-label" className="brawl-queue-list">
            {queues.map((queue) => (
              <li key={queue.format_label}>
                <span className="brawl-queue-name" title={queue.format_label}>
                  {queue.format_label}
                </span>
                <RecordBar losses={queue.losses} wins={queue.wins} />
                <span className="brawl-queue-record">{recordText(queue.wins, queue.losses)}</span>
                <span className="brawl-queue-rate">
                  <RateCell rate={rateOf(queue.wins, queue.losses)} />
                </span>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
      {best ? (
        <CommanderCard
          detail={`${recordText(best.wins, best.losses)} · ${formatPercent(best.win_rate)}`}
          label="Best commander"
          row={best}
        />
      ) : null}
      {worst ? (
        <CommanderCard
          detail={`${recordText(worst.wins, worst.losses)} against it · ${formatPercent(worst.win_rate)}`}
          label="Worst opponent commander"
          row={worst}
        />
      ) : null}
    </section>
  );
}
