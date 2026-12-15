import type { AllGamesRow } from './api';
import { drawStatusOf } from './drawStatus';

export const choices = {
  result: { win: 'Wins', loss: 'Losses' },
  seat: { play: 'On the play', draw: 'On the draw' },
  status: { flood: 'Flood', screw: 'Mana screw', streak: 'Land streak', normal: 'Normal' },
  mull: { zero: 'None', one: 'One', many: 'Two or more' },
};
export type GameSearch = Partial<Record<keyof typeof choices | 'minTurns' | 'maxTurns' | 'find', string>>;

export function readSearch(params: URLSearchParams): GameSearch | undefined {
  const search: GameSearch = {};
  for (const field of Object.keys(choices) as (keyof typeof choices)[]) {
    const value = params.get(field);
    if (value && Object.hasOwn(choices[field], value)) search[field] = value;
  }
  for (const field of ['minTurns', 'maxTurns'] as const) {
    const value = params.get(field);
    if (value && /^[1-9]\d{0,2}$/.test(value)) search[field] = value;
  }
  const text = params.get('find')?.trim().slice(0, 100);
  if (text) search.find = text;
  return Object.keys(search).length ? search : undefined;
}

export function matchesSearch(row: AllGamesRow, search?: GameSearch) {
  if (!search) return true;
  if (search.result && row.outcome !== search.result) return false;
  if (search.seat && row.went_first !== (search.seat === 'play' ? 1 : 0)) return false;
  if (search.status && (drawStatusOf(row) !== search.status || (search.status === 'normal' && !row.cards_seen))) return false;
  if (search.minTurns && (row.total_turns == null || row.total_turns < Number(search.minTurns))) return false;
  if (search.maxTurns && (row.total_turns == null || row.total_turns > Number(search.maxTurns))) return false;
  if (search.mull && (row.mulligans == null || Math.min(2, row.mulligans) !== ['zero', 'one', 'many'].indexOf(search.mull))) return false;
  if (search.find) {
    const query = search.find.toLowerCase();
    const fields = [row.deck_name, row.opponent_name, ...(row.commanders ?? []), ...(row.opponent_commanders ?? [])];
    return fields.some((text) => text?.toLowerCase().includes(query));
  }
  return true;
}
