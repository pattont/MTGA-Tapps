import { openingEndIndex } from './scrub';
import type { ReplayStream } from './types';

/** One stop per combat with action. Older streams may have no phases or attacks. */
export function combatStops(stream: ReplayStream): number[] {
  const stops: number[] = [];
  let turn: number | null = null;
  let inFight = false;
  let pastAttacks = false;
  for (let i = openingEndIndex(stream.events); i < stream.events.length; i++) {
    const event = stream.events[i];
    // An extra combat can start on the same turn, even without a main phase in between.
    const newPhase =
      event.kind === 'phase' &&
      ((event.phase && event.phase !== 'Phase_Combat') ||
        event.step === 'Step_BeginCombat' ||
        event.step === 'Step_EndCombat' ||
        (pastAttacks && event.step === 'Step_DeclareAttack'));
    if (event.turn !== turn || newPhase) {
      turn = event.turn;
      inFight = false;
      pastAttacks = false;
    }
    const attack = event.kind === 'attack' && event.objs.length > 0;
    const block = event.kind === 'block' && event.pairs.length > 0;
    const damage = event.kind === 'damage' && event.combat;
    if (!attack && !block && !damage) continue;
    if (!inFight) stops.push(event.seq);
    inFight = true;
    if (block || damage) pastAttacks = true;
  }
  return stops;
}
