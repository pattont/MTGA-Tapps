import { describe, expect, it } from 'vitest';
import type { MatchupDeckInfo, MatchupRow } from '../api';
import { X_POST_LIMIT, composePost, xLength } from '../share/xPost';
import { deckShareFacts, formatOf, periodOf, recordText, winRate, type DeckShareFacts } from './deckFacts';
import { DECK_SUGGESTION_TAGS, deckSuggestions, deckSummaryParts } from './deckTemplates';

// Made-up decks: never a real player's.
const FACTS: DeckShareFacts = {
  deck: 'Gearwright Artifacts',
  games: 50,
  wins: 31,
  losses: 19,
  draws: 0,
  format: 'Ranked Standard',
  formatTitle: 'Standard Ranked',
  period: null,
  periodLabel: null,
  best: { name: 'Temur Battlecrier', wins: 7, losses: 2 },
  toughest: { name: 'Dimir Midrange', wins: 2, losses: 6 },
  play: { wins: 17, losses: 8 },
  draw: { wins: 14, losses: 11 },
  colors: 'UR',
};

const facts = (changes: Partial<DeckShareFacts>): DeckShareFacts => ({ ...FACTS, ...changes });
const texts = (f: DeckShareFacts) => deckSuggestions(f).map((s) => `${s.tag}: ${s.text}`);
const withLines = (text: string) => composePost(text, { link: '', brandLine: true, hashtag: true });

describe('deck posts', () => {
  it('offers Record first, then Matchups and Play and draw', () => {
    expect(texts(FACTS)).toEqual([
      "Record: I'm 31–19 with Gearwright Artifacts in Ranked Standard. That's a 62% win rate over 50 games.",
      'Matchups: With Gearwright Artifacts, my best matchup is Temur Battlecrier at 7–2 and my toughest is Dimir Midrange at 2–6.',
      'Play and draw: With Gearwright Artifacts, I win 68% on the play (17–8) and 56% on the draw (14–11).',
    ]);
  });

  it('says the period when the page has one, and nothing for all time', () => {
    const f = facts({ period: 'in the last 30 days', periodLabel: 'Last 30 days' });
    expect(deckSuggestions(f)[0].text).toBe(
      "I'm 31–19 with Gearwright Artifacts in Ranked Standard in the last 30 days. That's a 62% win rate over 50 games.",
    );
    expect(deckSuggestions(f)[1].text).toContain('With Gearwright Artifacts in the last 30 days, my best');
    expect(deckSuggestions(FACTS).every((s) => !/days|since|today/.test(s.text))).toBe(true);
  });

  it('leaves the format out for a mix of formats', () => {
    expect(deckSuggestions(facts({ format: null, formatTitle: null }))[0].text).toBe(
      "I'm 31–19 with Gearwright Artifacts. That's a 62% win rate over 50 games.",
    );
  });

  it('never prints a win rate under five decided games', () => {
    const f = facts({ games: 4, wins: 3, losses: 1, best: null, toughest: null, play: null, draw: null });
    expect(texts(f)).toEqual(["Record: I'm 3–1 with Gearwright Artifacts in Ranked Standard. 4 games so far."]);
    expect(deckSummaryParts(f)).toEqual(['Standard Ranked', '3–1']);
  });

  it('keeps draws and unfinished games out of every rate', () => {
    // 6 games: 3 wins, 2 losses, a draw; the rate is 3 of 5 decided.
    const f = facts({ games: 6, wins: 3, losses: 2, draws: 1, best: null, play: null, draw: null });
    expect(deckSuggestions(f)[0].text).toBe(
      "I'm 3–2–1 with Gearwright Artifacts in Ranked Standard. That's a 60% win rate over 6 games.",
    );
    expect(winRate({ wins: 3, losses: 2 })).toBe(60);
    expect(winRate({ wins: 3, losses: 1 })).toBeNull();
  });

  it('under three decided games has only a plain post', () => {
    for (const f of [
      facts({ games: 2, wins: 1, losses: 1 }),
      facts({ games: 5, wins: 2, losses: 0, draws: 3 }),
      facts({ games: 0, wins: 0, losses: 0 }),
    ]) {
      expect(texts(f)).toEqual(["Deck: I've been playing Gearwright Artifacts in Ranked Standard."]);
    }
  });

  it('offers Matchups only with a best matchup, and words a missing toughest', () => {
    expect(deckSuggestions(facts({ best: null, toughest: null })).map((s) => s.tag)).toEqual(['Record', 'Play and draw']);
    expect(deckSuggestions(facts({ toughest: null }))[1].text).toBe(
      'With Gearwright Artifacts, my best matchup is Temur Battlecrier at 7–2.',
    );
  });

  it('offers Play and draw only with five decided games on each side', () => {
    expect(deckSuggestions(facts({ draw: { wins: 2, losses: 2 } })).map((s) => s.tag)).toEqual(['Record', 'Matchups']);
    expect(deckSuggestions(facts({ play: null })).map((s) => s.tag)).toEqual(['Record', 'Matchups']);
    expect(deckSuggestions(facts({ draw: { wins: 3, losses: 2 } })).map((s) => s.tag)).toContain('Play and draw');
  });

  it('fits every post in 280 with both lines on, cutting a long deck name at a word', () => {
    const long = facts({
      deck: 'Gearwright Artifacts With Extra Copies Of Everything That Ever Mattered In Standard And Then Some More Words Again And Again Until It Is Far Too Long For Anyone',
      best: { name: 'Temur Battlecrier Ramp', wins: 17, losses: 12 },
      toughest: { name: 'Dimir Midrange Control', wins: 12, losses: 16 },
      period: 'from 1 Mar 2026 to 2 Apr 2026',
    });
    const list = deckSuggestions(long);
    expect(list).toHaveLength(3);
    for (const item of list) {
      expect(xLength(withLines(item.text))).toBeLessThanOrEqual(X_POST_LIMIT);
      expect(item.text).toMatch(/Gearwright Artifacts[^…]*…/);
      expect(item.text).not.toMatch(/\s…/);
    }
    // Opponent deck names too long for any post leave that post out rather than break the limit.
    const silly = facts({ best: { name: 'Temur '.repeat(60).trim(), wins: 7, losses: 2 } });
    expect(deckSuggestions(silly).map((s) => s.tag)).toEqual(['Record', 'Play and draw']);
    // One word longer than a post is cut by characters.
    const word = facts({ deck: 'X'.repeat(400) });
    for (const item of deckSuggestions(word)) expect(xLength(withLines(item.text))).toBeLessThanOrEqual(X_POST_LIMIT);
  });

  it('writes no emoji and no exclamation marks', () => {
    for (const item of deckSuggestions(FACTS)) {
      expect(item.text).not.toMatch(/!|\p{Extended_Pictographic}/u);
    }
    expect(DECK_SUGGESTION_TAGS).toEqual(['Record', 'Matchups', 'Play and draw', 'Deck']);
  });

  it('contains nothing but the facts given and its own words', () => {
    // Every word left once the facts' own strings and numbers are taken out is a template word.
    const VOCABULARY = new Set(
      "i'm with in that's a win rate over games game so far my best matchup is at and toughest i on the play draw i've been playing".split(' '),
    );
    const cases = [
      FACTS,
      facts({ period: 'in the last 30 days' }),
      facts({ games: 4, wins: 3, losses: 1 }),
      facts({ games: 1, wins: 1, losses: 0 }),
      facts({ toughest: null }),
    ];
    for (const f of cases) {
      for (const item of deckSuggestions(f)) {
        let rest = item.text;
        for (const fact of [f.deck, f.format, f.period, f.best?.name, f.toughest?.name]) if (fact) rest = rest.split(fact).join(' ');
        const words = rest
          .toLowerCase()
          .replace(/[0-9]+%?/g, ' ')
          .replace(/[–().,]/g, ' ')
          .split(/\s+/)
          .filter(Boolean);
        expect(words.filter((word) => !VOCABULARY.has(word)), item.text).toEqual([]);
      }
    }
  });
});

describe('deck facts', () => {
  const row = (over: Partial<MatchupRow>): MatchupRow => ({
    deck_name: 'Gearwright Artifacts (X)',
    opponent_deck: null,
    games: 0,
    wins: 0,
    losses: 0,
    win_rate: null,
    g1_wins: 0,
    g1_losses: 0,
    later_wins: 0,
    later_losses: 0,
    ...over,
  });
  const info = (name: string, group: string): MatchupDeckInfo => ({ opponent_deck: name, colors: 'UR', source: 'list', type: group, group });
  const DETAIL = {
    deck_name: 'Gearwright Artifacts (X)',
    summary: { games: 40, wins: 24, losses: 15, draws: 1, win_rate: 61.5 },
    formats: [
      { format_label: 'Standard Best-of-1 (Ranked)', raw_formats: 'Ladder', games: 30, wins: 18, losses: 11, win_rate: 62 },
      { format_label: 'Standard Best-of-3 (Ranked)', raw_formats: 'Traditional_Ladder', games: 10, wins: 6, losses: 4, win_rate: 60 },
    ],
    midweek_formats: [],
    matchups: [
      row({ opponent_deck: 'Izzet Prowess', games: 9, wins: 8, losses: 1 }),
      row({ opponent_deck: 'Mono-Red Prowess', games: 3, wins: 1, losses: 2 }),
      row({ opponent_deck: 'Dimir Midrange', games: 8, wins: 2, losses: 6 }),
      row({ opponent_deck: 'Boros Mice', games: 2, wins: 2, losses: 0 }),
      row({ opponent_deck: null, games: 18, wins: 11, losses: 6 }),
    ],
    matchup_decks: [info('Izzet Prowess', 'Prowess'), info('Mono-Red Prowess', 'Prowess'), info('Dimir Midrange', 'Midrange'), info('Boros Mice', 'Mice')],
    play_draw: { play: { games: 21, wins: 14, losses: 7 }, draw: { games: 18, wins: 10, losses: 8 } },
    deck_colors: 'UR',
  } satisfies Parameters<typeof deckShareFacts>[0];

  it('reads the page: record, shared format, matchups as the tiles pick them, play and draw', () => {
    const f = deckShareFacts(DETAIL, {});
    expect(f).toMatchObject({
      deck: 'Gearwright Artifacts',
      games: 40,
      wins: 24,
      losses: 15,
      draws: 1,
      format: 'Standard',
      period: null,
      best: { name: 'Prowess', wins: 9, losses: 3 },
      toughest: { name: 'Dimir Midrange', wins: 2, losses: 6 },
      play: { wins: 14, losses: 7 },
      draw: { wins: 10, losses: 8 },
      colors: 'UR',
    });
    // Exact names, as the page shows them with Exact name chosen.
    expect(deckShareFacts(DETAIL, {}, 'exact').best?.name).toBe('Izzet Prowess');
  });

  it('has no matchups or play and draw from an older tracker', () => {
    const f = deckShareFacts({ ...DETAIL, matchups: undefined, matchup_decks: undefined, play_draw: undefined });
    expect([f.best, f.toughest, f.play, f.draw]).toEqual([null, null, null, null]);
  });

  it('words one format, a shared base, or none', () => {
    expect(formatOf(['Standard Best-of-1 (Ranked)'])).toEqual({ phrase: 'Ranked Standard', title: 'Standard Ranked' });
    expect(formatOf(['Standard Best-of-1 (Ranked)', 'Standard Best-of-3 (Unranked)'])).toEqual({ phrase: 'Standard', title: 'Standard' });
    expect(formatOf(['Brawl', 'Brawl (Ranked)'])).toEqual({ phrase: 'Brawl', title: 'Brawl' });
    expect(formatOf(['Standard Best-of-1 (Ranked)', 'Historic Best-of-1 (Ranked)'])).toBeNull();
    expect(formatOf([])).toBeNull();
  });

  it('words the page period', () => {
    expect(periodOf({})).toBeNull();
    expect(periodOf({ days: 30 })).toEqual({ period: 'in the last 30 days', label: 'Last 30 days' });
    expect(periodOf({ days: 1 })).toEqual({ period: 'today', label: 'Today' });
    expect(periodOf({ since: '2026-03-01' })).toEqual({ period: 'since 1 Mar 2026', label: 'Since 1 Mar 2026' });
    expect(periodOf({ since: '2026-03-01', until: '2026-04-02', days: 30 })?.period).toBe('from 1 Mar 2026 to 2 Apr 2026');
  });

  it('writes records with draws only when there are some', () => {
    expect(recordText({ wins: 3, losses: 2 })).toBe('3–2');
    expect(recordText({ wins: 3, losses: 2, draws: 1 })).toBe('3–2–1');
  });
});
