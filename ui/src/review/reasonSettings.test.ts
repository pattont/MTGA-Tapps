import { describe, expect, it } from 'vitest';
import {
  bothSidesText,
  deletedOn,
  deleteLines,
  filterCounts,
  filteredReasons,
  gamesText,
  listedOn,
  mergeQuestion,
  mergeTargets,
  reasonSettingsHash,
  sideFromHash,
  similarTo,
  tagsConvertedText,
} from './reasonSettings';
import type { ReasonEntry } from './reviewApi';

function reason(label: string, changes: Partial<ReasonEntry> = {}): ReasonEntry {
  return {
    label,
    builtin: label,
    own: false,
    sides: ['loss'],
    hidden_loss: false,
    hidden_win: false,
    deleted: false,
    origin: null,
    bo3_only: false,
    suggested: false,
    losses: 0,
    wins: 0,
    ...changes,
  };
}

const own = (label: string, changes: Partial<ReasonEntry> = {}) =>
  reason(label, { builtin: null, own: true, sides: ['loss', 'win'], hidden_win: true, ...changes });

const LIST = [
  reason('Flood', { suggested: true, losses: 4 }),
  reason('Sideboarding', { sides: ['loss', 'win'], bo3_only: true }),
  reason('Tilted', { deleted: true }),
  reason('Great win', { sides: ['win'] }),
  own('SBG', { origin: 'tags', losses: 3, wins: 1 }),
  own('roper', { origin: 'tags', hidden_loss: true }),
];

describe('Settings → Review reasons: the rules', () => {
  it('links to the card on a side, and reads the side back', () => {
    expect(reasonSettingsHash()).toBe('#/settings?section=settings-review-reasons');
    expect(reasonSettingsHash('win')).toBe('#/settings?section=settings-review-reasons&side=win');
    expect(sideFromHash(reasonSettingsHash('win'))).toBe('win');
    expect(sideFromHash('#/settings')).toBe('loss');
  });

  it('lists a side: its built-in reasons and every one of your own, deleted ones apart', () => {
    expect(listedOn(LIST, 'loss').map((item) => item.label)).toEqual(['Flood', 'Sideboarding', 'SBG', 'roper']);
    expect(listedOn(LIST, 'win').map((item) => item.label)).toEqual(['Sideboarding', 'Great win', 'SBG', 'roper']);
    expect(deletedOn(LIST, 'loss').map((item) => item.label)).toEqual(['Tilted']);
    expect(deletedOn(LIST, 'win')).toEqual([]);
  });

  it('filters by the side shown', () => {
    expect(filterCounts(LIST, 'loss')).toEqual({ all: 4, hidden: 1, tags: 2, similar: 0 });
    expect(filterCounts(LIST, 'win')).toEqual({ all: 4, hidden: 2, tags: 2, similar: 0 });
    expect(filteredReasons(LIST, 'loss', 'hidden').map((item) => item.label)).toEqual(['roper']);
    expect(filteredReasons(LIST, 'win', 'hidden').map((item) => item.label)).toEqual(['SBG', 'roper']);
  });

  it('words the games', () => {
    expect(gamesText(1, 'loss')).toBe('1 loss');
    expect(gamesText(3, 'win')).toBe('3 wins');
    expect(bothSidesText(4, 1)).toBe('4 losses and 1 win');
    expect(bothSidesText(0, 2)).toBe('2 wins');
    expect(bothSidesText(0, 0)).toBe('no games');
  });

  it('says what a delete takes with it', () => {
    expect(deleteLines({ label: 'Time Waster', losses: 4, wins: 0, back_to_review: 1, suggested: false })).toEqual([
      'Removes Time Waster from 4 losses.',
      '1 of them goes back to To review.',
    ]);
    expect(deleteLines({ label: 'Flood', losses: 2, wins: 0, back_to_review: 2, suggested: true })).toEqual([
      'Removes Flood from 2 losses.',
      'All 2 go back to To review.',
      'The tracker will stop suggesting it.',
    ]);
    expect(deleteLines({ label: 'roper', losses: 0, wins: 1, back_to_review: 1, suggested: false })).toEqual([
      'Removes roper from 1 win.',
      'That game goes back to To review.',
    ]);
    expect(deleteLines({ label: 'Unused', losses: 0, wins: 0, back_to_review: 0, suggested: false })).toEqual([
      'Unused is on no games.',
    ]);
  });

  it('asks before two reasons become one', () => {
    expect(mergeQuestion('SUPERFLOOD', 'Flood', 1, 0)).toBe("Flood already exists. Move SUPERFLOOD's 1 loss to Flood?");
    expect(mergeQuestion('Unused', 'Flood', 0, 0)).toBe('Flood already exists. Make Unused part of Flood?');
  });

  it('says how many tags became reasons', () => {
    expect(tagsConvertedText({ shown: 6, hidden: 18 })).toBe('Your tags are now reasons: 6 shown, 18 hidden.');
    expect(tagsConvertedText({ shown: 0, hidden: 2 })).toBe('Your tags are now reasons: 2 hidden.');
    expect(tagsConvertedText({ shown: 0, hidden: 0 })).toBeNull();
    expect(tagsConvertedText(undefined)).toBeNull();
  });

  it('points a reason of yours at the one it looks like', () => {
    const list = [
      reason('Flood', { losses: 4 }),
      reason('Misplay', { losses: 3 }),
      reason('Great win', { sides: ['win'] }),
      own('SUPERFLOOD', { losses: 1 }),
      own('Shuffler', { losses: 2 }),
      own('ShufflerHosed', { losses: 1 }),
      own('StupidShuffler', { losses: 1 }),
      own('Missplay', { losses: 1 }),
      own('Roper', { losses: 2 }),
      own('Ropers', { losses: 1 }),
      own('GG'),
      own('EarlyGG'),
      own('Greatwin'),
    ];
    const alike = (label: string, side: 'loss' | 'win' = 'loss') =>
      similarTo(list.find((item) => item.label === label)!, list, side)?.label ?? null;
    // Its name holds the other's.
    expect(alike('SUPERFLOOD')).toBe('Flood');
    expect(alike('ShufflerHosed')).toBe('Shuffler');
    expect(alike('StupidShuffler')).toBe('Shuffler');
    // The shorter name is the one kept: it points nowhere.
    expect(alike('Shuffler')).toBeNull();
    // A letter apart; of two of yours only the one on fewer games is pointed at the other.
    expect(alike('Missplay')).toBe('Misplay');
    expect(alike('Ropers')).toBe('Roper');
    expect(alike('Roper')).toBeNull();
    // Too short to tell, and a built-in reason is never pointed anywhere.
    expect(alike('EarlyGG')).toBeNull();
    expect(alike('Flood')).toBeNull();
    // Only against the reasons of the side shown.
    expect(alike('SUPERFLOOD', 'win')).toBeNull();
    expect(alike('Greatwin', 'win')).toBeNull();
    expect(filterCounts(list, 'loss').similar).toBe(5);
    expect(filteredReasons(list, 'loss', 'similar').map((item) => item.label)).toEqual([
      'SUPERFLOOD',
      'ShufflerHosed',
      'StupidShuffler',
      'Missplay',
      'Ropers',
    ]);
    // Any other reason of the side can be merged into.
    const targets = mergeTargets(list[3], list, 'loss').map((item) => item.label);
    expect(targets).toContain('Flood');
    expect(targets).not.toContain('SUPERFLOOD');
    expect(targets).not.toContain('Great win');
  });
});
