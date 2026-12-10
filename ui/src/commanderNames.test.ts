import { describe, expect, it } from 'vitest';
import {
  COMMANDER_NOT_SEEN,
  commanderMatchup,
  commanderText,
  frontFace,
  hasCommanders,
  isOpponentCommander,
  opponentName,
} from './commanderNames';

describe('commanderText', () => {
  it('joins partners and drops blanks', () => {
    expect(commanderText(['Tymna the Weaver', ' ', 'Thrasios, Triton Hero'])).toBe('Tymna the Weaver / Thrasios, Triton Hero');
    expect(commanderText([])).toBeNull();
    expect(commanderText(undefined)).toBeNull();
  });
});

describe('hasCommanders', () => {
  it('is true when either list is there, even empty', () => {
    expect(hasCommanders({ commanders: [], opponent_commanders: [] })).toBe(true);
    expect(hasCommanders({ commanders: ['Atraxa, Praetors\' Voice'] })).toBe(true);
    expect(hasCommanders({})).toBe(false);
  });
});

describe('commanderMatchup', () => {
  it('words both sides and the title', () => {
    const words = commanderMatchup({ commanders: ['Light-Paws, Emperor\'s Voice'], opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] });
    expect(words?.you).toEqual({ names: ['Light-Paws, Emperor\'s Voice'], text: 'Light-Paws, Emperor\'s Voice', art: 'Light-Paws, Emperor\'s Voice', known: true });
    expect(words?.opponent.art).toBe('Tymna the Weaver');
    expect(words?.opponent.names).toHaveLength(2);
    expect(words?.title).toBe('Light-Paws, Emperor\'s Voice vs Tymna the Weaver / Thrasios, Triton Hero');
  });

  it('says an unknown commander was not seen', () => {
    const words = commanderMatchup({ commanders: ['Ezio Auditore da Firenze'], opponent_commanders: [] });
    expect(words?.opponent).toEqual({ names: [], text: COMMANDER_NOT_SEEN, art: null, known: false });
    expect(words?.title).toBe(`Ezio Auditore da Firenze vs ${COMMANDER_NOT_SEEN}`);
  });

  it('is null without commanders', () => {
    expect(commanderMatchup({})).toBeNull();
  });
});

describe('opponentName', () => {
  it('takes the commander first, then the deck name', () => {
    expect(opponentName({ opponent_deck: 'Mono-Red Aggro' })).toBe('Mono-Red Aggro');
    expect(opponentName({ opponent_deck: 'Golgari Midrange', opponent_commanders: ['Meren of Clan Nel Toth'] })).toBe('Meren of Clan Nel Toth');
    expect(opponentName({ opponent_deck: 'Golgari Midrange', opponent_commanders: [] })).toBe('Golgari Midrange');
    expect(opponentName({ opponent_deck: null })).toBeNull();
  });
});

describe('isOpponentCommander', () => {
  it('matches partners in either order, case aside', () => {
    const row = { opponent_commanders: ['Tymna the Weaver', 'Thrasios, Triton Hero'] };
    expect(isOpponentCommander(row, 'thrasios, triton hero / Tymna the Weaver')).toBe(true);
    expect(isOpponentCommander(row, 'Tymna the Weaver')).toBe(false);
    expect(isOpponentCommander({ opponent_commanders: [] }, 'Tymna the Weaver')).toBe(false);
    expect(isOpponentCommander({}, '')).toBe(false);
  });
});

describe('a two-faced commander', () => {
  const etali = 'Etali, Primal Conqueror // Etali, Primal Sickness';

  it('reads by its front face', () => {
    expect(frontFace(etali)).toBe('Etali, Primal Conqueror');
    expect(frontFace('Atraxa, Grand Unifier')).toBe('Atraxa, Grand Unifier');
    expect(commanderText([etali])).toBe('Etali, Primal Conqueror');
    expect(commanderMatchup({ commanders: ['Atraxa, Grand Unifier'], opponent_commanders: [etali] })?.title).toBe(
      'Atraxa, Grand Unifier vs Etali, Primal Conqueror',
    );
  });

  it('keeps the whole name for the card lookup and still matches the tracker\'s name', () => {
    expect(commanderMatchup({ commanders: [], opponent_commanders: [etali] })?.opponent.names).toEqual([etali]);
    expect(isOpponentCommander({ opponent_commanders: [etali] }, etali)).toBe(true);
  });
});
