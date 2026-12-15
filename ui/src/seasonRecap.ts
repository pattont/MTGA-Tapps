import type { DashboardSnapshot } from './api';
import { PRODUCT_NAME, PRODUCT_DOMAIN } from './branding';
import { CANVAS_FONT, ellipsize, roundRect } from './canvas2d';
import { normalizedRankRows } from './components/RankProgressChart';

export function recapOf(snapshot: Pick<DashboardSnapshot, 'ranked_season_summary' | 'rank_progress'>) {
  const summary = snapshot.ranked_season_summary;
  if (!summary?.matches) return null;
  const rows = normalizedRankRows((snapshot.rank_progress ?? []).filter((r) => r.season_ordinal === summary.season_ordinal));
  const peak = rows.reduce((best, r) => r.rank_score > best.rank_score ? r : best, rows[0]);
  return {
    season: summary.season_ordinal,
    record: `${summary.wins}–${summary.losses}`,
    rate: `${summary.win_rate ?? '—'}%`,
    matches: summary.matches,
    streak: summary.longest_win,
    start: rows[0]?.rank_label ?? '—',
    peak: peak?.rank_label ?? '—',
    latest: rows.at(-1)?.rank_label ?? '—',
    scores: rows.map((r) => r.rank_score),
  };
}

export function recapImage(card: NonNullable<ReturnType<typeof recapOf>>) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  const bg = ctx.createLinearGradient(0, 0, 1200, 675);
  bg.addColorStop(0, '#10202d');
  bg.addColorStop(1, '#13151d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 675);
  function text(value: string, x: number, y: number, size: number, width: number, color = '#f7f9fc') {
    ctx!.font = `bold ${size}px ${CANVAS_FONT}`;
    ctx!.fillStyle = color;
    ctx!.fillText(ellipsize(ctx!, value, width), x, y);
  }
  const gold = '#f0c66c';
  const muted = '#b0c1ce';
  text(`SEASON ${card.season}   /   CONSTRUCTED RANKED`, 64, 80, 26, 850, gold);
  text(PRODUCT_NAME, 900, 80, 29, 240);
  text(card.record, 60, 205, 100, 495);
  text(card.rate, 590, 186, 58, 275);
  text(String(card.streak), 900, 186, 58, 236);
  text(`${card.matches} decided matches`, 64, 248, 25, 475, muted);
  text('Win rate', 590, 231, 24, 270, muted);
  text('Best win streak', 900, 231, 24, 245, muted);
  if (card.scores.length > 1) {
    const low = card.scores.reduce((a, b) => Math.min(a, b));
    const high = card.scores.reduce((a, b) => Math.max(a, b));
    ctx.strokeStyle = gold;
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    card.scores.forEach((score, i) => {
      ctx.lineTo(64 + 1072 * i / (card.scores.length - 1), 426 - 128 * (score - low) / Math.max(1, high - low));
    });
    ctx.stroke();
  }
  [['First recorded', card.start], ['Peak tier', card.peak], ['Last recorded', card.latest]].forEach(([title, value], i) => {
    const x = 64 + i * 364;
    ctx.fillStyle = '#223040';
    roundRect(ctx, x, 470, 344, 112, 18);
    ctx.fill();
    text(title, x + 22, 511, 22, 300, muted);
    text(value, x + 22, 553, 29, 300);
  });
  text(PRODUCT_DOMAIN, 64, 635, 22, 500, gold);
  return canvas.toDataURL('image/png');
}
