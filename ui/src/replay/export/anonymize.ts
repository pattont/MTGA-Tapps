/**
 * The replay stream as the exported video sees it with Hide opponent's name
 * on: the opponent's seat is "Opponent" (the HUD and the ending card read the
 * seat's name), and their name is out of every action's text (captions and
 * the log column) and of their deck name, under the Share dialog's one name
 * rule (share/names). The on-screen replay never uses this.
 */
import { colorComboLabel } from '../../colorCombos';
import { deckWithoutName, replaceOpponentName } from '../../share/names';
import type { ReplayLog, ReplayStream } from '../types';

export const HIDDEN_OPPONENT = 'Opponent';

export function withoutOpponentName(stream: ReplayStream): ReplayStream {
  const key = Object.keys(stream.seats).find((seat) => Number(seat) !== stream.player_seat);
  const seat = key ? stream.seats[key] : undefined;
  const name = seat?.name && seat.name !== HIDDEN_OPPONENT ? seat.name : null;
  if (!key || !seat || !name) return stream;
  const scrub = (text: string) => replaceOpponentName(text, name, HIDDEN_OPPONENT);
  const log = (entry: ReplayLog | null): ReplayLog | null =>
    entry && {
      text: scrub(entry.text),
      segments: entry.segments.map((segment) => ('text' in segment && typeof segment.text === 'string' ? { ...segment, text: scrub(segment.text) } : segment)),
    };
  return {
    ...stream,
    seats: {
      ...stream.seats,
      [key]: { ...seat, name: HIDDEN_OPPONENT, deck_name: deckWithoutName(seat.deck_name, name) ?? colorComboLabel(seat.colors) },
    },
    events: stream.events.map((event) => (event.log ? { ...event, log: log(event.log) } : event)),
  };
}
