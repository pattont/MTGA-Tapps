/** Short descriptions for the scrub preview, clip picker and searchable replay steps. */
import { eventActor, phaseLabel, stripClock, type LogEventRow, type LogItem } from './logText';
import { openingEndIndex } from './scrub';
import type { ReplayEvent, ReplayStream } from './types';

export function actionText(event: ReplayEvent, stream: ReplayStream): string {
  if (event.kind === 'turn') return event.active_seat === stream.player_seat ? 'Your turn' : 'Opponent’s turn';
  const line = stripClock(event.log?.text ?? '').trim();
  if (line) return line;
  switch (event.kind) {
    case 'phase':
      return [phaseLabel(event.phase), phaseLabel(event.step)].filter(Boolean).join(' · ') || 'Phase change';
    case 'move': {
      // Never resolve a hidden card through a later reveal or the hindsight index.
      const name =
        event.card && event.to !== 'library' && !(event.to === 'hand' && event.owner !== stream.player_seat)
          ? stream.cards[event.card]?.name
          : null;
      const action = event.reason === 'unknown' || event.reason === 'sba' ? `Moved to ${event.to}` : phaseLabel(event.reason);
      return [action, name].filter(Boolean).join(' · ');
    }
    case 'tap':
    case 'mana':
      return event.payments?.map(payment => {
        const source = payment.card && stream.cards[payment.card]?.name;
        const mana = payment.symbols.map(symbol => `{${symbol}}`).join('');
        return [source, `Paid ${mana}`].filter(Boolean).join(' · ');
      }).join(', ') || 'Tap';
    case 'untap':
      return `Untap ${event.objs.length} permanent${event.objs.length === 1 ? '' : 's'}`;
    case 'stack_targets':
      return ['Targets selected', ...event.target_seats.map(seat =>
        seat === stream.player_seat ? 'You' : 'Opponent')].join(' · ');
    case 'stack_push':
      if (event.proposed) return 'Cast started · Payment unconfirmed';
      if (event.text && event.stack_kind !== 'spell') {
        return [event.card && stream.cards[event.card]?.name, event.text].filter(Boolean).join(' · ');
      }
      return event.card ? stream.cards[event.card]?.name || 'Added to stack' : 'Ability added to stack';
    case 'life':
      return `${event.seat === stream.player_seat ? 'Your' : 'Opponent’s'} life ${event.life}`;
    case 'damage':
      return `${event.amount} ${event.combat ? 'combat ' : ''}damage`;
    case 'attack':
      return 'Declare attackers';
    case 'block':
      return 'Declare blockers';
    case 'sick':
      return 'Summoning sickness';
    case 'unsick':
      return 'Summoning sickness ends';
    case 'abilities': {
      const name = event.card && stream.cards[event.card]?.name;
      const { previous, abilities } = event;
      const changes = [
        event.gained?.length && `Gained ${event.gained.join(', ')}`,
        event.lost?.length && `Lost ${event.lost.join(', ')}`,
      ].filter(Boolean);
      if (changes.length) return [name, ...changes].filter(Boolean).join(' · ');
      if (!previous) return [name, abilities.join(', ') || 'No tracked abilities'].filter(Boolean).join(' · ');
      const gained = abilities.filter(key => !previous.includes(key));
      const lost = previous.filter(key => !abilities.includes(key));
      return [name, gained.length && `Gained ${gained.join(', ')}`, lost.length && `Lost ${lost.join(', ')}`]
        .filter(Boolean).join(' · ');
    }
    case 'pt':
      return 'Power or toughness changes';
    case 'identity': {
      if (event.face_down) return 'Card turned face down';
      const original = event.base_card && stream.cards[event.base_card]?.name;
      const name = stream.cards[event.card]?.name;
      const stats = event.power != null && event.toughness != null ? `${event.power}/${event.toughness}` : null;
      return [original ? `${original} became ${name ?? 'a copy'}` : name, event.types?.join(' '), stats]
        .filter(Boolean).join(' · ') || 'Card changes face or identity';
    }
    case 'game_end':
      return 'Game ends';
    default:
      return phaseLabel(event.kind) ?? 'Game action';
  }
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase().trim();
}

/** Include silent phase and combat steps in searches and clips without cluttering the normal log. */
export function stepRow(event: ReplayEvent, stream: ReplayStream): LogEventRow {
  return {
    type: 'event',
    key: `step:${event.seq}`,
    seq: event.seq,
    t: event.t,
    actor: eventActor(event, stream.player_seat),
    parts: [{ kind: 'text', text: actionText(event, stream) }],
  };
}

export function actionRows(stream: ReplayStream, items: LogItem[], fromIndex: number, toIndex: number, query = ''): LogItem[] {
  const term = normalize(query);
  const bySeq = new Map(items.map((item) => [item.seq, item]));
  const rows: LogItem[] = [];
  let header: LogItem | undefined;
  for (let i = fromIndex; i <= toIndex; i++) {
    const event = stream.events[i];
    let item = bySeq.get(event.seq);
    if (!item) {
      const payment = event.kind === 'tap' && event.payments?.length;
      if (!payment && !['phase', 'attack', 'block', 'damage', 'stack_push', 'stack_targets', 'abilities', 'mana', 'identity', 'untap'].includes(event.kind)) continue;
      item = stepRow(event, stream);
    }
    if (!term) {
      rows.push(item);
      continue;
    }
    if (item.type === 'turn') {
      header = item;
      continue;
    }
    const text = item.parts.map((part) => part.text).join('');
    const spell = event.kind === 'stack_push' && event.card ? stream.cards[event.card]?.name : null;
    if (
      !normalize(text).includes(term) &&
      !(spell && normalize(spell).includes(term)) &&
      !item.parts.some((part) => part.kind === 'card' && normalize(part.name).includes(term))
    ) {
      continue;
    }
    if (header) rows.push(header);
    header = undefined;
    rows.push(item);
  }
  return rows;
}

export function searchActions(stream: ReplayStream, items: LogItem[], query: string): LogItem[] {
  if (!query.trim()) return items;
  return actionRows(stream, items, openingEndIndex(stream.events), stream.events.length - 1, query);
}

export function matchingRows(items: LogItem[]): LogEventRow[] {
  return items.filter((item): item is LogEventRow => item.type === 'event');
}
