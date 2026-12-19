import { describe, expect, it } from 'vitest';
import { makeSampleStream } from './fixtures/sampleStream';
import { buildLogItems } from './logText';
import { actionText, searchActions } from './replayActions';

describe('replay actions', () => {
  it('finds both ends of temporary protection in silent steps', () => {
    const stream = makeSampleStream();
    const change = stream.events.find(e => e.kind === 'abilities')!;
    change.previous = ['flying', 'hexproof', 'indestructible'];
    expect(actionText(change, stream)).toBe('Insectile Aberration · Lost hexproof, indestructible');
    expect(searchActions(stream, buildLogItems(stream), 'hexproof').at(-1)?.seq).toBe(change.seq);
    expect(actionText({ ...change, previous: [], abilities: ['hexproof'] }, stream)).toContain('Gained hexproof');
  });

  it('keeps an opponent draw anonymous even when a card key is available', () => {
    const stream = makeSampleStream();
    const draw = stream.events.find(e => e.kind === 'move' && e.owner !== stream.player_seat && e.to === 'hand');
    if (draw?.kind !== 'move') throw new Error('Expected a draw');
    expect(actionText({ ...draw, card: 'a1002', log: null }, stream)).toBe('Draw');
  });

  it('matches a full card name even when a row abbreviates it and retains only its turn header', () => {
    const stream = makeSampleStream();
    const line = stream.events.find(e => e.log?.text === 'Opponent passes')!;
    line.log = { text: 'Cast the card', segments: [{ text: 'Cast ' }, { text: 'Éowyn', card_name: 'Éowyn, King’s Knight' }] };
    const log = buildLogItems(stream);
    expect(searchActions(stream, log, '   ')).toBe(log);
    expect(searchActions(stream, log, "eowyn, king's")).toMatchObject([{ type: 'turn', turn: 1 }, { type: 'event', seq: line.seq }]);
  });
});
