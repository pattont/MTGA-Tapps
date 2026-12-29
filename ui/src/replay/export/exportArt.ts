import { layoutBoard, usesCommandZone, type TableGeometry } from '../layout';
import type { ReplayPrefs } from '../prefs';
import { stateAt, type ReplayTimeline } from '../reducer';
import { effectExits, stackView } from '../scene/stackView';
import type { CardKey } from '../types';
import type { VideoPlan } from './videoPlan';

export function exportLayoutOptions(timeline: ReplayTimeline, prefs: ReplayPrefs, table: TableGeometry) {
  return {
    playerSeat: timeline.stream.player_seat,
    mirrorOpponent: prefs.mirrorOpponent,
    hindsight: prefs.hindsight,
    tableWidth: table.width,
    railWidth: table.railWidth,
    handScale: table.handScale,
    opponentHandScale: table.opponentHandScale,
    commandZone: usesCommandZone(timeline.stream),
  };
}

/** Visit only boards the video shows. A clip may start long after a card
 * entered and may never mention it by name in any event during the clip. */
export function exportFaces(timeline: ReplayTimeline, plan: VideoPlan, prefs: ReplayPrefs, table: TableGeometry): Set<CardKey> {
  const keys = new Set<CardKey>();
  const options = exportLayoutOptions(timeline, prefs, table);
  // Use our own seek memo so playback can carry on from its current state.
  const scan = { ...timeline };
  let previous = -1;
  for (const index of plan.frames) {
    if (index === previous) continue;
    previous = index;
    const state = stateAt(scan, timeline.events[index].seq);
    const board = layoutBoard(state, options);
    for (const card of board.cards) if (card.card && card.faceUp) keys.add(card.card);
    for (const pile of board.piles) if (pile.topCard) keys.add(pile.topCard);
    for (const item of [...stackView(state), ...effectExits(state)]) if (item.card) keys.add(item.card);
  }
  return keys;
}
