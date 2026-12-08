import { describe, expect, it } from 'vitest';
import type { DeckInteractionProfile, DeckInteractionSide } from './api';
import { DAMAGE_KEYS, interactionGroups, interactionText, oldDamageText, profileGroups, scryShare } from './combatResources';

const side = (values: Partial<DeckInteractionSide>) => values as DeckInteractionSide;

describe('combat and resources', () => {
  it('lists the groups in the page order, the Life rows by damage count', () => {
    const titles = ['Attack', 'Block', 'Life', 'Cards', 'Scry', 'Removal', 'Bounce', 'Land Destruction', 'Counter Magic', 'Tokens'];
    expect(interactionGroups('new').map((group) => group.title)).toEqual(titles);
    const life = (basis: 'new' | 'old') => interactionGroups(basis).find((group) => group.title === 'Life')!.rows.map((row) => row.key);
    expect(life('new')).toEqual(['damage_dealt', 'damage_to_permanents', 'damage_taken', 'life_lost', 'self_damage', 'life_paid', 'life_gained', 'poison_added']);
    // The old count has no damage to permanents and no life paid.
    expect(life('old')).toEqual(['damage_dealt', 'damage_taken', 'life_lost', 'self_damage', 'life_gained', 'poison_added']);
    expect(DAMAGE_KEYS.has('life_paid')).toBe(true);
    expect(DAMAGE_KEYS.has('life_lost')).toBe(false);
  });

  it('reads an older server’s profile as the old count', () => {
    const profile = { games_tracked: 4, player: side({}), opponent: side({}) } as DeckInteractionProfile;
    expect(profileGroups(profile)).toEqual(interactionGroups('old'));
    expect(profileGroups({ ...profile, damage_basis: 'new' })).toEqual(interactionGroups('new'));
  });

  it('words a value, its drawn average and a scry share', () => {
    const removal = interactionGroups('new').find((group) => group.title === 'Removal')!.rows[0];
    const scryTop = interactionGroups('new').find((group) => group.title === 'Scry')!.rows[2];
    const rate = interactionGroups('new').find((group) => group.title === 'Land Destruction')!.rows[3];
    const you = side({ removal_played: 1.2, removal_drawn: 2.3, scry_top: 1, scry_bottom: 2, land_replacement_pct: 50 });
    expect(interactionText(you, removal)).toEqual({ value: '1.2', drawn: '2.3', share: null });
    // The opponent's draws are hidden: no drawn average even when a number is there.
    expect(interactionText(you, removal, false)).toEqual({ value: '1.2', drawn: null, share: null });
    expect(interactionText(you, scryTop)).toEqual({ value: '1', drawn: null, share: '33%' });
    expect(interactionText(side({ scry_top: 0, scry_bottom: 0 }), scryTop)).toEqual({ value: '0', drawn: null, share: null });
    expect(interactionText(you, rate)).toEqual({ value: '50%', drawn: null, share: null });
    expect(interactionText(side({}), removal)).toBeNull();
    expect(interactionText(undefined, removal)).toBeNull();
    expect(scryShare(null, 1, 1)).toBeNull();
  });

  it('says how many games the old count averages', () => {
    const profile = { games_tracked: 9, damage_games: 7, player: side({}), opponent: side({}) } as DeckInteractionProfile;
    expect(oldDamageText(profile)).toBe('Damage figures average 7 games counted the old way.');
    expect(oldDamageText({ ...profile, damage_games: undefined })).toBe('Damage figures average 9 games counted the old way.');
  });
});
