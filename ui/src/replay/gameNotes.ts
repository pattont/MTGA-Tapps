import { fetchGameDetail, saveGameAnnotation } from '../api';
import { noteChanged, storedNote } from '../ai/coachNote';
import { addOwnReason, setGameReason, setNothingToLearn, type ReasonOption, type ReviewSide } from '../review/reviewApi';
import { fold } from '../review/reviewModel';

export interface GameNotes {
  gameId: string;
  side: ReviewSide | null;
  bestOf: number | null;
  options: ReasonOption[];
  reasons: string[];
  nothing: boolean;
  note: string;
}

/** Keep only the review fields. No replay position or bookmark is part of this edit. */
export async function readGameNotes(gameId: string, signal: AbortSignal): Promise<GameNotes> {
  const detail = await fetchGameDetail(gameId, signal);
  const { outcome, best_of } = detail.game;
  return {
    gameId,
    side: detail.reason_options && (outcome === 'win' || outcome === 'loss') ? outcome : null,
    bestOf: best_of,
    options: detail.reason_options ?? [],
    reasons: detail.reasons ?? [],
    nothing: detail.nothing_to_learn ?? false,
    note: detail.annotation?.note ?? '',
  };
}

/** The existing endpoints save one change each. Keep confirmed changes if a later
 * write fails, so retrying only sends what is still outstanding. */
export async function saveGameNotes(initial: GameNotes, draft: GameNotes, confirm: (value: GameNotes) => void) {
  const { gameId, side } = initial;
  let saved = initial;
  function update(change: Partial<GameNotes>) {
    saved = { ...saved, ...change };
    confirm(saved);
  }
  if (side) {
    const picked = new Set(draft.reasons.map(fold));
    const before = new Set(initial.reasons.map(fold));
    const added = draft.reasons.filter(label => !before.has(fold(label)));
    const removed = initial.reasons.filter(label => !picked.has(fold(label)));
    async function pick(label: string, on: boolean) {
      const answer = await setGameReason(gameId, label, on);
      update({ reasons: answer.reasons, nothing: answer.nothing_to_learn });
    }
    for (const label of added) {
      const option = saved.options.find(item => fold(item.label) === fold(label));
      let name = label;
      if (!option || option.hidden) {
        const answer = await addOwnReason(label, side);
        name = answer.reason.label;
        const suggested = new Set(initial.options.filter(item => item.suggested).map(item => item.label));
        update({ options: answer.reasons.map(item => ({ ...item, suggested: suggested.has(item.label) })) });
      }
      await pick(name, true);
    }
    for (const label of removed) await pick(label, false);
    if (draft.nothing !== saved.nothing) {
      const answer = await setNothingToLearn(gameId, draft.nothing);
      update({ reasons: answer.reasons, nothing: answer.nothing_to_learn });
    }
  }
  if (noteChanged(draft.note, saved.note)) {
    const answer = await saveGameAnnotation(gameId, storedNote(draft.note));
    update({ note: answer.note });
  }
}
