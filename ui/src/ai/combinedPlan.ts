import type { AiSideboardReply, AiSwapLine } from '../api';

function complete(plan: AiSideboardReply) {
  return !plan.dropped?.length && plan.in_total > 0 && plan.in_total === plan.out_total &&
    (['in', 'out'] as const).every((side) =>
      plan[side].every((line) => Number.isInteger(line.count) && line.count > 0) &&
      new Set(plan[side].map((line) => line.card)).size === plan[side].length &&
      plan[side].reduce((n, line) => n + line.count, 0) === plan.in_total,
    );
}

function sameSwaps(a: AiSideboardReply, b: AiSideboardReply) {
  return (['in', 'out'] as const).every((side) =>
    a[side].length === b[side].length &&
    a[side].every((line) => b[side].some((other) => line.card === other.card && line.count === other.count)),
  );
}

function reasoning(play?: string | null, draw?: string | null, common?: string | null) {
  if (play === draw) return play && play !== common ? play : '';
  return [play && play !== common && 'Play — ' + play, draw && draw !== common && 'Draw — ' + draw]
    .filter(Boolean).join('\n');
}

/** A display copy only. Retain the original variants for checking and saving. */
export function combinedPlan(plan: AiSideboardReply) {
  const { on_play: play, on_draw: draw } = plan;
  if (!play || !draw || !complete(play) || !complete(draw) || !sameSwaps(play, draw)) return null;
  const includesBase = complete(plan) && sameSwaps(plan, play);
  function lines(side: 'in' | 'out', first: AiSwapLine[], second: AiSwapLine[]) {
    return first.map((line) => {
      const common = includesBase ? plan[side].find((c) => c.card === line.card)?.why : null;
      const other = second.find((c) => c.card === line.card);
      const why = [common, reasoning(line.why, other?.why, common)].filter(Boolean).join('\n');
      return { ...line, why: why || null };
    });
  }
  const shared: AiSideboardReply = {
    ...play,
    in: lines('in', play.in, draw.in),
    out: lines('out', play.out, draw.out),
    summary: reasoning(play.summary, draw.summary, plan.summary),
    on_play_vs_draw: reasoning(play.on_play_vs_draw, draw.on_play_vs_draw, plan.on_play_vs_draw) || null,
  };
  return { shared, includesBase };
}
