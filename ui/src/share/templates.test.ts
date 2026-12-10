import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../api';
import { gameFileBase, shareFileBase } from './fileName';
import { containsName } from './names';
import { composePost, xLength } from './xPost';
import { fileFactsOf, formatInfo, mentionsName, opponentDeckName, shareGameFromDetail, type ShareGame } from './shareGame';
import {
  SUGGESTION_TAGS,
  YOUTUBE_TITLE_LIMIT,
  applicableSuggestions,
  shareSummary,
  shareableNote,
  suggestions,
  youtubeDescription,
  youtubeTitle,
} from './templates';

// Invented players: never real names.
const OPPONENT = 'Quillfeather';
const ME = 'Brightmoor';

const BASE: ShareGame = {
  gameId: 'g1',
  outcome: 'win',
  outcomeReason: 'Opponent conceded',
  formatLabel: 'Standard Best-of-1 (Ranked)',
  turns: 14,
  turnsAgree: true,
  durationSeconds: 275,
  startedAt: '2026-10-27T23:52:40',
  wentFirst: false,
  mulligans: 1,
  yourDeck: 'Gearwright Artifacts (X)',
  theirDeck: 'Temur Battlecrier',
  theirColors: 'Temur',
  opponentName: OPPONENT,
  playerName: ME,
  yourLife: 1,
  theirLife: 9,
  yourLowestLife: 1,
  note: '',
  hasReplay: true,
  matchGame: null,
};

const game = (changes: Partial<ShareGame>): ShareGame => ({ ...BASE, ...changes });
const recap = (g: ShareGame, hide = true) => suggestions(g, hide).find((s) => s.tag === 'Recap')?.text;

/** One game for every template and every kind of ending, with both names everywhere they could leak. */
const GAMES: Record<string, ShareGame> = {
  atOneLife: BASE,
  note: game({ note: `${OPPONENT} played around everything; ${ME.toLowerCase()} missed lethal on turn 9 <again>.` }),
  closeCall: game({ yourLife: 3, yourLowestLife: 3 }),
  comeback: game({ yourLife: 12, yourLowestLife: 2 }),
  overkill: game({ yourLife: 15, yourLowestLife: 15, theirLife: -50, outcomeReason: 'Opponent reached 0 life', turns: 15, wentFirst: true, mulligans: 0 }),
  onTime: game({ yourLife: 26, theirLife: 1, outcomeReason: 'Opponent timed out', turns: 9 }),
  poisoned: game({ outcome: 'loss', outcomeReason: 'You got poisoned (10 counters)', yourLife: 6, theirLife: 17, turns: 11 }),
  soClose: game({ outcome: 'loss', outcomeReason: 'You reached 0 life', yourLife: -1, theirLife: 1, turns: 16, durationSeconds: 390 }),
  fast: game({ turns: 5, durationSeconds: 65, yourLife: 20, theirLife: 20, yourLowestLife: 20, wentFirst: true, mulligans: 0 }),
  longWin: game({ turns: 20, durationSeconds: 1072, yourLife: 26, theirLife: -2, yourLowestLife: 19, outcomeReason: 'Opponent reached 0 life' }),
  longLoss: game({ outcome: 'loss', outcomeReason: 'You conceded/left the game', turns: 18, durationSeconds: 700, yourLife: 14, theirLife: 39 }),
  decked: game({ outcome: 'loss', outcomeReason: 'You lost to DrawFromEmptyLib', yourLife: 8, theirLife: 12 }),
  leftWin: game({ outcomeReason: 'Opponent conceded/disconnected', yourLife: 18, theirLife: 4, yourLowestLife: 18 }),
  draw: game({ outcome: 'draw', outcomeReason: null, yourLife: 0, theirLife: 0 }),
  unknown: game({ outcome: 'unknown', outcomeReason: null, turns: null, durationSeconds: null, wentFirst: null, mulligans: null, yourLife: null, theirLife: null, yourLowestLife: null }),
  casualBo3: game({ formatLabel: 'Standard Best-of-3 (Unranked)', yourLife: 7, yourLowestLife: 7, matchGame: 'Game 2 of 3' }),
  sealed: game({ formatLabel: 'Sealed - TRK', yourDeck: 'Sealed Deck', theirDeck: 'Selesnya', yourLife: 20, theirLife: -5, yourLowestLife: 20, turns: 17 }),
  brawl: game({ formatLabel: 'Brawl', yourDeck: 'Bella Tokens', theirDeck: null, theirColors: null, yourLife: 25, theirLife: 0, yourLowestLife: 18 }),
  rankedBrawl: game({ formatLabel: 'Brawl (Ranked)', yourDeck: null, theirDeck: 'Mono-Red' }),
  nameless: game({ opponentName: null, playerName: null }),
  noReplay: game({ hasReplay: false, outcome: 'loss', outcomeReason: 'You conceded', yourLife: 20, theirLife: 20 }),
};

function everything(g: ShareGame, hideName: boolean): string[] {
  return [
    ...applicableSuggestions(g, hideName).map((s) => s.text),
    youtubeTitle(g, hideName),
    youtubeDescription(g, hideName),
    shareFileBase(g.yourDeck, g.theirDeck, g.startedAt),
  ];
}

describe('share text privacy', () => {
  it('reaches every template across the test games', () => {
    const seen = new Set(Object.values(GAMES).flatMap((g) => applicableSuggestions(g, true).map((s) => s.tag)));
    expect([...seen].sort()).toEqual([...SUGGESTION_TAGS].sort());
  });

  it("never shows the opponent's name while it is hidden, in any template, title, description or file name", () => {
    for (const [label, g] of Object.entries(GAMES)) {
      for (const text of everything(g, true)) {
        expect(mentionsName(text, OPPONENT), `${label}: ${text}`).toBe(false);
      }
    }
  });

  it('never shows your own name, with the switch on or off', () => {
    for (const [label, g] of Object.entries(GAMES)) {
      for (const hideName of [true, false]) {
        for (const text of everything(g, hideName)) {
          expect(mentionsName(text, ME), `${label}: ${text}`).toBe(false);
        }
      }
    }
  });

  it("names the opponent only when you let it", () => {
    const shown = everything(GAMES.atOneLife, false);
    expect(shown.some((text) => text.includes(`${OPPONENT} (Temur Battlecrier)`))).toBe(true);
    expect(youtubeTitle(GAMES.atOneLife, false)).toContain(`${OPPONENT}'s Temur Battlecrier`);
    // The file name never does.
    expect(shareFileBase(BASE.yourDeck, BASE.theirDeck, BASE.startedAt)).not.toMatch(/quillfeather/i);
  });

  it('leaves the product name alone in a note, whatever your Arena name', () => {
    const tapps = game({ playerName: 'Tapps', note: 'Tapps Tracker caught it; tapps forgot the trigger.' });
    expect(shareableNote(tapps, true)).toBe('Tapps Tracker caught it; me forgot the trigger.');
  });

  it('takes names out of your note: yours always, theirs while hidden', () => {
    expect(shareableNote(GAMES.note, true)).toBe('My opponent played around everything; me missed lethal on turn 9 <again>.');
    expect(shareableNote(GAMES.note, false)).toContain(OPPONENT);
    expect(shareableNote(GAMES.note, false)).not.toMatch(/brightmoor/i);
  });
});

describe('share text rules', () => {
  it('writes the approved X suggestions for a win at 1 life', () => {
    expect(suggestions(BASE, true)).toEqual([
      {
        tag: 'At 1 life',
        text: "Won at 1 life. It doesn't get closer than that: Gearwright Artifacts vs Temur Battlecrier, 14 turns, on the draw, after a mulligan.",
      },
      {
        tag: 'Recap',
        text: 'Won with Gearwright Artifacts vs Temur Battlecrier in Ranked Standard: 14 turns, on the draw, after a mulligan. They conceded at 9 life; I was on 1.',
      },
      // Offered after the recap, never the default, and never claiming the whole game.
      { tag: 'Watch it', text: "14 turns of Gearwright Artifacts vs Temur Battlecrier, on the draw. Here's the replay." },
    ]);
  });

  it('leads with the recap when nothing stands out, and never with Watch it', () => {
    const plain = game({ yourLife: 14, yourLowestLife: 14, theirLife: 0, outcomeReason: 'Opponent reached 0 life', turns: 10 });
    expect(suggestions(plain, true).map((s) => s.tag)).toEqual(['Recap', 'Watch it']);
    for (const g of Object.values(GAMES)) {
      expect(suggestions(g, true)[0]?.tag).not.toBe('Watch it');
      for (const s of applicableSuggestions(g, false)) expect(s.text).not.toMatch(/whole game/i);
    }
  });

  it('writes the approved YouTube title and description', () => {
    expect(youtubeTitle(BASE, true)).toBe('Gearwright Artifacts vs Temur Battlecrier: won at 1 life | MTG Arena Standard Ranked');
    expect(youtubeDescription(BASE, true)).toBe(
      [
        'Won with Gearwright Artifacts vs Temur Battlecrier in Ranked Standard, on the draw, after a mulligan.',
        '14 turns in 5 minutes. Final life: 1 to 9. They conceded.',
        '',
        'Tracked with Tapps Tracker · https://tappstracker.com',
        '#MTGArena',
      ].join('\n'),
    );
  });

  it('puts your note first, says Casual for unranked queues and On the play / On the draw', () => {
    expect(suggestions(GAMES.note, true)[0].tag).toBe('Your note');
    for (const g of Object.values(GAMES)) {
      for (const text of everything(g, false)) {
        expect(text).not.toMatch(/unranked/i);
        expect(text).not.toMatch(/\(X\)/);
        expect(text).not.toMatch(/went first|on play\b|on draw\b/i);
      }
    }
    expect(recap(GAMES.casualBo3)).toContain('in Casual Standard BO3, game 2 of 3:');
    expect(youtubeTitle(GAMES.casualBo3, true)).toContain('| MTG Arena Standard Casual BO3');
    expect(shareSummary(GAMES.casualBo3).format).toBe('Standard BO3 · Casual · Game 2 of 3');
    expect(recap(GAMES.overkill)).toContain(', on the play.');
    expect(recap(BASE)).toContain(', on the draw,');
  });

  it('offers the video only when the game has a replay', () => {
    expect(applicableSuggestions(GAMES.noReplay, true).map((s) => s.tag)).toEqual(['Recap']);
    for (const text of everything(GAMES.noReplay, true)) expect(text).not.toMatch(/whole game/i);
  });

  it('is true to the game: no claim the data does not hold', () => {
    // Unknown result, turns, life and turn order: nothing invented (no Watch it without a turn count).
    const unknown = applicableSuggestions(GAMES.unknown, true).map((s) => s.text);
    expect(unknown).toEqual([
      'Played Gearwright Artifacts vs Temur Battlecrier in Ranked Standard. The result was not recorded.',
    ]);
    expect(shareSummary(GAMES.unknown).result).toBe('Result not recorded');
    for (const text of [...unknown, youtubeDescription(GAMES.unknown, true)]) expect(text).not.toMatch(/\bnull\b|undefined|NaN/);
    // A draw is a draw.
    for (const text of everything(GAMES.draw, true)) expect(text).not.toMatch(/\b(Won|Lost)\b/);
    // The tracker's older combined reasons are said as stored, "conceded or ...", like the report.
    expect(recap(GAMES.leftWin)).toContain('They conceded or disconnected at 4 life; I was on 18.');
    expect(youtubeDescription(GAMES.longLoss, true)).toContain('I conceded or left the game.');
    expect(suggestions(GAMES.onTime, true).map((s) => s.tag)).toContain('On time');
    expect(suggestions(GAMES.fast, true)[0].text).toBe('Over on turn 5, in about a minute: Gearwright Artifacts vs Temur Battlecrier, and they conceded.');
    expect(youtubeDescription(GAMES.decked, true)).toContain('I drew from an empty library.');
    expect(suggestions(GAMES.poisoned, true)[0].text).toBe(
      'Poisoned out on turn 11: I got 10 poison counters from Temur Battlecrier. Lost with Gearwright Artifacts, still at 6 life.',
    );
    expect(suggestions(GAMES.onTime, true).find((s) => s.tag === 'On time')?.text).toBe(
      'Win on turn 9: they timed out at 1 life. Gearwright Artifacts vs Temur Battlecrier.',
    );
  });

  it('names limited pools by event and set, and handles Brawl', () => {
    expect(recap(GAMES.sealed)).toBe(
      'Won with my TRK Sealed deck vs Selesnya: 17 turns, on the draw, after a mulligan. They conceded at -5 life; I was on 20.',
    );
    expect(youtubeTitle(GAMES.sealed, true)).toBe('TRK Sealed vs Selesnya: took them to -5 | MTG Arena');
    expect(shareSummary(GAMES.sealed)).toEqual({ result: 'Win', decks: 'Sealed Deck vs Selesnya', format: 'Sealed · TRK', turns: '17 turns' });
    expect(recap(GAMES.brawl)).toContain('Bella Tokens vs my opponent in Brawl');
    expect(youtubeTitle(GAMES.rankedBrawl, true)).toBe('My deck vs Mono-Red: won at 1 life | MTG Arena Brawl Ranked');
  });

  it('never mocks the opponent', () => {
    const mocking = /\b(lol|lmao|noob|trash|garbage|clown|idiot|stupid|ez|easy|bad|scrub|rekt|owned|destroyed|crushed|salty)\b/i;
    for (const g of Object.values(GAMES)) {
      if (g.note) continue;
      for (const text of everything(g, false)) expect(text).not.toMatch(mocking);
    }
  });

  it('keeps titles within YouTube’s limit and never writes < or >', () => {
    const long = game({ yourDeck: 'An Extremely Long Deck Name That Keeps Going'.repeat(2), theirDeck: 'Another Very Long Opposing Deck Name Indeed' });
    const title = youtubeTitle(long, false);
    expect(Array.from(title).length).toBeLessThanOrEqual(YOUTUBE_TITLE_LIMIT);
    expect(title.endsWith('…')).toBe(true);
    const angled = game({ yourDeck: '<Tempo>', note: 'a <b> note' });
    for (const text of [youtubeTitle(angled, true), youtubeDescription(angled, true)]) expect(text).not.toMatch(/[<>]/);
  });
});

describe('share game facts', () => {
  it('reads the game page payload', () => {
    const detail = {
      game: {
        game_id: 'g9',
        outcome: 'loss',
        outcome_reason: 'You reached 0 life',
        format_label: 'Standard Best-of-1 (Unranked)',
        total_turns: 10,
        duration_seconds: 275,
        started_at: '2026-10-27T00:49:09',
      },
      player: { role: 'player', deck_name: 'Gearwright Artifacts (X)', went_first: 1, mulligans: 0, ending_life: -1, display_name: ME },
      opponent: { role: 'opponent', display_name: OPPONENT, deck_label: null, color_label: 'Rakdos', colors: 'BR', ending_life: 19 },
      life_curve: [
        { turn_number: 1, player_life: 20, opponent_life: 20 },
        { turn_number: 9, player_life: 4, opponent_life: 19 },
      ],
      annotation: { game_id: 'g9', note: '  Three burn spells in a row.  ', tags: [] },
    } as unknown as GameDetail;
    expect(shareGameFromDetail(detail)).toMatchObject({
      outcome: 'loss',
      wentFirst: true,
      theirDeck: 'Rakdos',
      opponentName: OPPONENT,
      playerName: ME,
      yourLife: -1,
      theirLife: 19,
      yourLowestLife: -1,
      note: 'Three burn spells in a row.',
    });
  });

  it("names a Brawl opponent's deck by their commander: front faces, partners joined", () => {
    const opponent = (commanders: string[] | undefined) =>
      ({
        opponent: {
          role: 'opponent',
          display_name: OPPONENT,
          deck_label: 'Mono-Red Dragons',
          deck_label_source: 'ai',
          color_label: 'Mono-Red',
          colors: 'R',
          commanders: commanders?.map((card_name) => ({ card_name, colors: 'R' })),
        },
      }) as unknown as Pick<GameDetail, 'opponent'>;
    expect(opponentDeckName(opponent(['Ezuri, Renegade Leader']))).toBe('Ezuri, Renegade Leader');
    expect(opponentDeckName(opponent(['Tymna the Weaver', 'Thrasios, Triton Hero']))).toBe('Tymna the Weaver / Thrasios, Triton Hero');
    expect(opponentDeckName(opponent(['Etali, Primal Conqueror // Etali, Primal Sickness']))).toBe('Etali, Primal Conqueror');
    // No commander: the name the game page shows, as before.
    expect(opponentDeckName(opponent([]))).toBe('Mono-Red Dragons');
    expect(opponentDeckName(opponent(undefined))).toBe('Mono-Red Dragons');
  });

  it("saves a Brawl game's files under the commander, a partner pair's slash never a path", () => {
    const detail = {
      game: { started_at: '2026-12-01T20:00:00' },
      player: { deck_name: 'Bella Tokens (X)' },
      opponent: {
        display_name: OPPONENT,
        deck_label: 'Mono-Red Dragons',
        color_label: 'Mono-Red',
        colors: 'R',
        commanders: [
          { card_name: 'Tymna the Weaver', colors: 'WB' },
          { card_name: 'Thrasios, Triton Hero', colors: 'GU' },
        ],
      },
    } as unknown as GameDetail;
    const base = gameFileBase(fileFactsOf(detail), true);
    expect(base).toBe('bella-tokens-vs-tymna-the-weaver-thrasios-triton-hero-2026-12-01');
    expect(base).not.toContain('/');
  });

  it('reads formats', () => {
    expect(formatInfo('Standard Best-of-1 (Ranked)')).toMatchObject({ short: 'Standard BO1 · Ranked', phrase: 'Ranked Standard' });
    expect(formatInfo('Standard Best-of-1 (Unranked)')).toMatchObject({ short: 'Standard BO1 · Casual', phrase: 'Casual Standard' });
    expect(formatInfo('Premier Draft - MSH')).toMatchObject({ short: 'Premier Draft · MSH', limited: { kind: 'Premier Draft', set: 'MSH' } });
    expect(formatInfo('Qualifier Play In Bo1 Timeless')).toMatchObject({ short: 'Qualifier Play In Bo1 Timeless', limited: null });
  });
});

describe('a Brawl partner pair in a post', () => {
  const PAIR = 'Ishai, Ojutai Dragonspeaker / Reyhan, Last of the Abzan';
  const LONG_DECK = 'Kenrith Toughness Matters Superfriends Midrange (X)';

  it('cuts the pair at a word with "…" so every post fits 280 with both lines on', () => {
    let cut = 0;
    for (const [key, base] of Object.entries(GAMES)) {
      for (const hide of [true, false]) {
        const g = { ...base, yourDeck: LONG_DECK, theirDeck: PAIR, formatLabel: 'Brawl', matchGame: null };
        for (const s of applicableSuggestions(g, hide)) {
          const post = composePost(s.text, { link: '', brandLine: true, hashtag: true });
          expect(xLength(post), `${key} ${s.tag}`).toBeLessThanOrEqual(280);
          if (!s.text.includes(PAIR)) {
            expect(s.text, `${key} ${s.tag}`).toMatch(/Ishai[^…]*…/);
            cut += 1;
          }
        }
        expect(Array.from(youtubeTitle(g, hide)).length).toBeLessThanOrEqual(YOUTUBE_TITLE_LIMIT);
      }
    }
    // The longest templates needed the cut; the rest kept the whole pair.
    expect(cut).toBeGreaterThan(0);
  });

  it('keeps the whole pair in a post that fits', () => {
    expect(recap(game({ formatLabel: 'Brawl', yourDeck: 'Bella Tokens', theirDeck: PAIR }))).toContain(PAIR);
  });
});

describe('hostile names', () => {
  // [opponent name, how the note writes it, their deck name holding it]
  const HOSTILE: Array<[string, string, string]> = [
    ['山田', '昨日山田さんに負けた', '山田のボロス'],
    ['김철수', '김철수가 이겼다', '김철수 Boros'],
    ['สมชาย', 'แพ้สมชายอีกแล้ว', 'สมชาย Boros'],
    ['José', 'GG José, well played', "José's Boros"],
    ["O'Neil", 'O’Neil topdecked', 'O’Neil Boros'],
    ['İlker', 'ilker topdecked', "Ilker's Boros"],
    ['Kim Lee', 'Kim  Lee topdecked and then Kim\nLee won', 'Kim Lee Boros'],
  ];

  it("keeps every hostile form of the opponent's name out of every template, title, description and file name", () => {
    for (const [name, note, deck] of HOSTILE) {
      const g = game({ opponentName: name, note, theirDeck: deck, theirColors: 'Boros' });
      const out = [
        ...applicableSuggestions(g, true).map((s) => s.text),
        youtubeTitle(g, true),
        youtubeDescription(g, true),
        shareSummary(g, true).decks,
        gameFileBase({ yourDeck: g.yourDeck, theirDeck: deck, theirColors: 'Boros', opponentName: name, startedAt: g.startedAt }, true),
      ];
      for (const text of out) {
        expect(containsName(text, name), `${name}: ${text}`).toBe(false);
        expect(text.normalize('NFC').toLowerCase(), `${name}: ${text}`).not.toContain(name.normalize('NFC').toLowerCase());
      }
      // The deck keeps what is left of its name.
      expect(youtubeTitle(g, true)).toMatch(/vs (Boros|のボロス)/);
    }
  });

  it("names their deck as named when the name is shown, and falls back to the colours when nothing is left", () => {
    const g = game({ opponentName: 'Zed', theirDeck: 'Zed', theirColors: 'Boros' });
    expect(youtubeTitle(g, true)).toContain('vs Boros:');
    expect(youtubeTitle(g, false)).toContain("vs Zed's Zed:");
  });

  it("leaves the player's own deck name exactly as they named it, and never adds their name", () => {
    const g = game({ playerName: 'Brightmoor', yourDeck: "Brightmoor's Golgari", note: 'brightmoor wins again' });
    const texts = [...applicableSuggestions(g, true).map((s) => s.text), youtubeTitle(g, true), youtubeDescription(g, true)];
    expect(texts.some((t) => t.includes("Brightmoor's Golgari"))).toBe(true);
    // The note loses it; nothing else adds it.
    expect(shareableNote(g, true)).toBe('Me wins again');
    for (const t of texts) expect(t.replace(/Brightmoor's Golgari/g, '')).not.toMatch(/brightmoor/i);
  });

  it('keeps the product line, handle and domain intact for a player named like the product', () => {
    const g = game({ playerName: 'Tapps', note: 'Tapps misplayed; @tappstracker and tappstracker.com said so' });
    const post = composePost(suggestions(g, true)[0].text, { link: '', brandLine: true, hashtag: true });
    expect(post).toContain('@tappstracker · tappstracker.com');
    expect(post).toContain('Me misplayed; @tappstracker and tappstracker.com said so');
    expect(youtubeDescription(g, true)).toContain('Tracked with Tapps Tracker · https://tappstracker.com');
  });
});

describe('one turn number per game', () => {
  const split = game({ turnsAgree: false, turns: 4, outcome: 'loss', outcomeReason: 'You reached 0 life', yourLife: -2, theirLife: 2 });

  it('names no turn and counts none when the log disagrees with the game', () => {
    for (const text of [...applicableSuggestions(split, true).map((s) => s.text), youtubeTitle(split, true), youtubeDescription(split, true)]) {
      expect(text).not.toMatch(/\bturns?\b/i);
    }
    // Turn-based suggestions and Watch it are not offered.
    expect(applicableSuggestions(split, true).map((s) => s.tag)).not.toEqual(expect.arrayContaining(['So close']));
    expect(applicableSuggestions(split, true).map((s) => s.tag)).not.toContain('Watch it');
    expect(applicableSuggestions(game({ turnsAgree: false, turns: 5 }), true).map((s) => s.tag)).not.toContain('Fast');
  });
});

describe('the default post fits X', () => {
  it('shortens a long note at a word with an ellipsis so the post fits 280 with both lines on', () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const g = game({ note: long });
    const first = suggestions(g, true)[0];
    expect(first.tag).toBe('Your note');
    const post = composePost(first.text, { link: '', brandLine: true, hashtag: true });
    expect(xLength(post)).toBeLessThanOrEqual(280);
    expect(first.text).toMatch(/^word0 word1 .*word\d+…\n\nWon with /);
    // A note that fits is left whole.
    expect(suggestions(game({ note: 'Short and sweet.' }), true)[0].text.startsWith('Short and sweet.\n\n')).toBe(true);
  });
});
