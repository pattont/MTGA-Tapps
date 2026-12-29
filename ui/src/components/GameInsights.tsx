import { Heart, Play, RefreshCw, Repeat, Timer } from 'lucide-react';
import type { ReactNode } from 'react';
import type { GameDetail } from '../api';
import { formatPercent } from '../dashboardData';
import { LAND_STREAK_HINT } from '../drawStatus';
import { formatDuration, formatNumber } from '../format';
import type { gameDraws } from '../gameDraws';
import { Badge } from './Badge';
import { GamePlayDraw, TurnTiming } from './GameSummary';
import { MetricCard } from './MetricCard';
import { Section } from './Section';

export function GameMetrics({ detail, children }: { detail: GameDetail; children: ReactNode }) {
  return (
    <section className="game-metrics" aria-label="Game metrics">
      {children}
      <MetricCard
        label="Play / Draw"
        value={<GamePlayDraw wentFirst={detail.player.went_first} />}
        icon={<Play />}
      />
      <MetricCard
        label="Mulligans (You / Opp)"
        value={`${formatNumber(detail.player.mulligans)} / ${formatNumber(detail.opponent.mulligans)}`}
        icon={<RefreshCw />}
      />
      <MetricCard label="Turns" value={formatNumber(detail.game.total_turns)} icon={<Repeat />} />
      <MetricCard label="Duration" value={formatDuration(detail.game.duration_seconds)} icon={<Timer />} />
      <MetricCard
        label="Final Life"
        value={`${formatNumber(detail.player.ending_life)} / ${formatNumber(detail.opponent.ending_life)}`}
        icon={<Heart />}
      />
    </section>
  );
}

function formatWholePercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value)}%`;
}

export function GameDrawBadge({ draws }: { draws: ReturnType<typeof gameDraws> }) {
  const { isFlood, isScrew, isLandStreak } = draws;
  return isFlood ? <Badge tone="flood">Flood</Badge>
    : isScrew ? <Badge tone="screw">Mana Screw</Badge>
    : isLandStreak ? <Badge tone="streak" title={LAND_STREAK_HINT}>Land streak</Badge>
    : null;
}

export function GameInsights({ detail, draws }: { detail: GameDetail; draws: ReturnType<typeof gameDraws> }) {
  const {
    drawStatus, totalCardsSeen, openingLands, landsSeen, landSeenPct, longestLandStreak,
    expectedLandRate, expectedLandRateEstimated, expectedLandsSeen,
    isFlood, floodReasons, isScrew, screwReasons, isLandStreak, streakReasons,
  } = draws;
  return (
    <div className="game-insights">
      <TurnTiming timing={detail.turn_timing} />
      <Section id="game-draw-quality" title="Draw Quality">
        <section className="draw-quality-grid" aria-label="Game draw quality">
          <MetricCard label="Total Cards Drawn" value={formatNumber(detail.draw_quality.total_draws)} />
          <MetricCard label="Total Cards Seen" value={formatNumber(totalCardsSeen)} />
          <MetricCard
            label="Opening Lands"
            value={formatNumber(detail.opening_hand.length ? openingLands : detail.draw_quality.opening_lands)}
          />
          <MetricCard
            label="Draw Status"
            value={drawStatus}
            tone={isFlood ? 'info' : isScrew ? 'screw' : 'default'}
          />
          <MetricCard
            label={`Lands Drawn (${formatWholePercent(detail.draw_quality.land_draw_pct)})`}
            value={formatNumber(detail.draw_quality.land_draws)}
          />
          <MetricCard label={`Lands Seen (${formatWholePercent(landSeenPct)})`} value={formatNumber(landsSeen)} />
          <MetricCard
            label={`Expected Lands (${formatPercent(expectedLandRate)}${expectedLandRateEstimated ? ' est.' : ''})`}
            value={expectedLandsSeen.toFixed(1)}
          />
          <MetricCard label="Longest Land Streak" value={formatNumber(longestLandStreak)} />
        </section>
        {isFlood && floodReasons.length > 0 ? (
          <p className="draw-quality-reason">
            <Badge tone="flood">Flood evidence</Badge>
            <span>{floodReasons.join(' · ')}</span>
          </p>
        ) : null}
        {!isFlood && isScrew && screwReasons.length > 0 ? (
          <p className="draw-quality-reason">
            <Badge tone="screw">Mana Screw Evidence</Badge>
            <span>{screwReasons.join(' · ')}</span>
          </p>
        ) : null}
        {!isFlood && isLandStreak && streakReasons.length > 0 ? (
          <p className="draw-quality-reason">
            <Badge tone="streak">Land streak</Badge>
            <span>
              {streakReasons.join(' · ')} · Not flood: {formatNumber(landsSeen)} lands seen, about{' '}
              {expectedLandsSeen.toFixed(1)} expected
            </span>
          </p>
        ) : null}
        <details className="game-draw-help">
          <summary>How draw status is calculated</summary>
          <p>
            Flood means you saw more lands than expected for this deck. An unusually long run of lands
            counts as a land streak and only counts as flood if you also saw more lands than expected.
            Mana screw means unusually few lands or at least three known nonland draws in a row while
            stuck on one or two lands.
          </p>
        </details>
      </Section>
    </div>
  );
}
