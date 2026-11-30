import { describe, expect, it } from 'vitest';
import { containsName, deckWithoutName, replaceOpponentName, scrubNames } from './names';

const hide = (name: string, text: string, playerName: string | null = 'Brightmoor') =>
  scrubNames(text, { opponentName: name, playerName, hideOpponentName: true });

describe('the name rule', () => {
  it('finds names in unspaced scripts inside running text', () => {
    expect(hide('山田', '昨日山田さんと対戦した')).toBe('昨日my opponentさんと対戦した');
    expect(hide('김철수', '김철수가 이겼다')).toBe('My opponent가 이겼다');
    expect(hide('王伟', '和王伟打了三局')).toBe('和my opponent打了三局');
    expect(hide('สมชาย', 'แพ้สมชายอีกแล้ว')).toBe('แพ้my opponentอีกแล้ว');
  });

  it('matches decomposed accents, curly apostrophes, Turkish i and split multi-word names', () => {
    expect(hide('José', 'GG José, great game')).toBe('GG my opponent, great game');
    expect(hide('José', 'GG José!')).toBe('GG my opponent!');
    expect(hide("O'Neil", 'O’Neil played well')).toBe('My opponent played well');
    expect(hide('O’Neil', "o'neil played")).toBe('My opponent played');
    expect(hide('İlker', 'ilker played')).toBe('My opponent played');
    expect(hide('Ilker', 'well, ılker won')).toBe('well, my opponent won');
    expect(hide('Kim Lee', 'Kim  Lee played')).toBe('My opponent played');
    expect(hide('Kim Lee', 'then Kim\nLee played')).toBe('then my opponent played');
  });

  it('takes whole words with a possessive, and leaves an ordinary word that starts with the name', () => {
    expect(hide('Bob', "Bob's deck, Bobs' too, and Bobby")).toBe("My opponent's deck, Bobs' too, and Bobby");
    expect(hide('Bob', 'Bob’s turn')).toBe('My opponent’s turn');
    expect(hide('Tim', 'Took my time; Tim was slow')).toBe('Took my time; my opponent was slow');
    expect(hide('Max', 'Max damage with maximum effort')).toBe('My opponent damage with maximum effort');
    expect(hide('Ana', 'banana and Analysis by Ana')).toBe('banana and Analysis by my opponent');
    expect(containsName('banana and Analysis', 'Ana')).toBe(false);
    expect(containsName('a word with ana in it', 'Ana')).toBe(true);
  });

  it('never alters the product name, its handle, or a link or domain', () => {
    const rules = { opponentName: 'Tim', playerName: 'Tapps', hideOpponentName: true };
    expect(scrubNames('Follow @tappstracker, see tappstracker.com. Tapps Tracker counted. Tapps won.', rules)).toBe(
      'Follow @tappstracker, see tappstracker.com. Tapps Tracker counted. Me won.',
    );
    expect(hide('Bob', 'see https://example.com/Bob and bob.gg, Bob.')).toBe('see https://example.com/Bob and bob.gg, my opponent.');
    expect(hide('Tapps Tracker', 'Tapps Tracker by Tapps')).toBe('Tapps Tracker by Tapps');
  });

  it('replaces both names in one pass: one never rewrites the other', () => {
    expect(scrubNames('opp said gg', { opponentName: 'x', playerName: 'opp', hideOpponentName: true })).toBe('Me said gg');
    expect(scrubNames('x won; my opponent', { opponentName: 'x', playerName: 'opponent', hideOpponentName: true })).toBe(
      'My opponent won; my me',
    );
    expect(scrubNames("Brightmoor's deck vs Bob Smith", { opponentName: 'Bob Smith', playerName: 'Bob', hideOpponentName: true })).toBe(
      "Brightmoor's deck vs my opponent",
    );
    expect(scrubNames("Bob's turn", { opponentName: null, playerName: 'Bob', hideOpponentName: true })).toBe('My turn');
  });

  it('shows the opponent only while allowed, and your own name never', () => {
    expect(scrubNames('Bob beat Brightmoor', { opponentName: 'Bob', playerName: 'Brightmoor', hideOpponentName: false })).toBe('Bob beat me');
  });

  it('takes the name out of their deck name, or leaves nothing to fall back from', () => {
    expect(deckWithoutName("Zed's Boros", 'Zed')).toBe('Boros');
    expect(deckWithoutName('Mono Red (Zed)', 'zed')).toBe('Mono Red');
    expect(deckWithoutName('Zed', 'Zed')).toBeNull();
    expect(deckWithoutName('Zedd Ramp', 'Zed')).toBe('Zedd Ramp');
    expect(deckWithoutName('山田デッキ', '山田')).toBe('デッキ');
    expect(deckWithoutName('Mono-Red Aggro', 'Red')).toBe('Mono Aggro');
  });

  it('replaces the name with a word of your choice for the video', () => {
    expect(replaceOpponentName("Bob's Shock hits you; Bobby too", 'Bob', 'Opponent')).toBe("Opponent's Shock hits you; Bobby too");
  });
});
