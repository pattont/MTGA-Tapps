/**
 * Invented games for the report's tests: every kind of game the report must
 * handle. No real player names.
 */
import type { AiSavedReview, GameDetail, GameTimelineRow, MatchGameRow } from '../../api';
import type { GameShare } from './model';

type Lives = [number, number];

let nextId = 1;

/** One printed timeline row; card names are the bracketed parts, as the server links them. */
export function row(turn: number, type: string, actor: 'player' | 'opponent' | null, text: string, lives: Lives): GameTimelineRow {
  const segments: GameTimelineRow['text_segments'] = [];
  let cursor = 0;
  for (const match of text.matchAll(/\[([^[\]]+)\]/g)) {
    const inner = match[1];
    if (/^\d+:\d{2}$/.test(inner) || inner === 'you' || inner === 'opponent') continue;
    const name = inner.replace(/\s*\((?:Creature \d+\/\d+|[A-Z][a-z]+)\)$/, '');
    const start = (match.index ?? 0) + 1;
    if (start > cursor) segments.push({ kind: 'text', text: text.slice(cursor, start) });
    segments.push({ kind: 'card', text: name, card_name: name });
    cursor = start + name.length;
  }
  if (cursor < text.length) segments.push({ kind: 'text', text: text.slice(cursor) });
  return {
    id: nextId++,
    turn_number: turn,
    phase: null,
    step: null,
    event_type: type,
    actor_role: actor,
    text,
    text_segments: segments,
    player_life: lives[0],
    opponent_life: lives[1],
  };
}

export function baseDetail(): GameDetail {
  return {
    game: {
      game_id: 'game-a',
      match_id: 'match-a',
      game_number: 1,
      started_at: '2026-08-12T21:05:00',
      ended_at: '2026-08-12T21:15:00',
      duration_seconds: 600,
      total_turns: 6,
      player_turns: 3,
      opponent_turns: 3,
      outcome: 'win',
      outcome_reason: 'Opponent reached 0 life',
      raw_format: 'Play',
      format_label: 'Standard Best-of-1 (Unranked)',
      best_of: 1,
    },
    match_games: [],
    player: {
      id: 'p',
      role: 'player',
      seat_id: 1,
      display_name: 'Marisol',
      deck_name: 'Izzet Spells (2)',
      went_first: 1,
      mulligans: 0,
      opening_hand_size: 7,
      starting_life: 20,
      ending_life: 14,
      commanders: [],
    },
    opponent: {
      id: 'o',
      role: 'opponent',
      seat_id: 2,
      display_name: 'Quillfeather',
      deck_name: null,
      deck_archetype: 'Mono-Green Stompy',
      deck_label: 'Mono-Green Stompy',
      deck_label_source: 'ai',
      colors: 'G',
      color_label: 'Mono-Green',
      went_first: 0,
      mulligans: 1,
      starting_life: 20,
      ending_life: 0,
      commanders: [],
    },
    annotation: { game_id: 'game-a', note: 'Kept a two-lander.\n\nTopdecked the burn spell.', tags: ['close'] },
    participant_stats: [
      { role: 'player', attack_steps: 2, attacking_creatures: 2, attackers_lost: 0, blocking_creatures: 0, blockers_lost: 0, damage_dealt: 40, damage_taken: 6, life_lost: 6, self_damage: 0, life_gained: 0, cards_played: 7, cards_drawn: 4, cards_discarded: 1, cards_milled: 0, cards_exiled: 0, removal_played: 2, counters_played: 1 },
      { role: 'opponent', attack_steps: 2, attacking_creatures: 2, attackers_lost: 1, blocking_creatures: 0, blockers_lost: 0, damage_dealt: 6, damage_taken: 20, life_lost: 20, self_damage: 0, life_gained: 0, cards_played: 6, cards_drawn: 3, cards_discarded: 0, cards_milled: 1, cards_exiled: 0, removal_played: 0, counters_played: 0 },
    ],
    opening_hand: ['Opt', 'Island', 'Mountain', 'Lightning Strike', 'Spell Pierce', 'Steam Vents', 'Opt'].map((name, index) => ({
      display_name: name,
      type_category: /Island|Mountain|Vents/.test(name) ? 'Land' : 'Instant',
      hand_position: index + 1,
      copy_number: 1,
    })),
    mulligan_hands: [],
    drawn: [],
    draw_quality: {
      total_draws: 4,
      identified_draws: 4,
      land_draws: 1,
      land_draw_pct: 25,
      total_cards_seen: 11,
      opening_lands: 3,
      lands_seen: 4,
      land_seen_pct: 36.4,
      expected_lands_seen: 4.4,
      land_rate_source: 'decklist',
      longest_land_streak: 1,
      is_flood: false,
      is_screw: false,
      is_land_streak: false,
    },
    turn_timing: {
      player: { total_seconds: 200, turns_timed: 3, avg_seconds: 66.7 },
      opponent: { total_seconds: 150, turns_timed: 3, avg_seconds: 50 },
    },
    turns: [1, 2, 3, 4, 5, 6].map((turn) => ({
      turn_number: turn,
      seat_id: turn % 2 ? 1 : 2,
      role: turn % 2 ? 'player' : 'opponent',
      started_at: null,
      ended_at: null,
      duration_seconds: 50,
      timing_source: 'live',
    })),
    cards_played: [],
    opponent_cards: [],
    card_mana: {
      Opt: { mana_cost: '{U}', mana_value: 1 },
      'Lightning Strike': { mana_cost: '{1}{R}', mana_value: 2 },
      'Spell Pierce': { mana_cost: '{U}', mana_value: 1 },
      'Llanowar Elves': { mana_cost: '{G}', mana_value: 1 },
      'Garruk, Primal Hunter': { mana_cost: '{2}{G}{G}{G}', mana_value: 5 },
      'Boros Charm': { mana_cost: '{R}{W}', mana_value: 2 },
      'Kitchen Finks': { mana_cost: '{1}{G/W}{G/W}', mana_value: 3 },
      'Gitaxian Probe': { mana_cost: '{U/P}', mana_value: 1 },
    },
    timeline: [
      row(1, 'turn', null, 'Turn 1 - YOUR TURN', [20, 20]),
      row(1, 'land', 'player', '[0:10] You: played [Island (Land)]', [20, 20]),
      row(1, 'cast', 'player', '[0:12] You: cast [Opt (Instant)]', [20, 20]),
      row(1, 'ability', 'player', '[0:13] You: scried 1 — kept [Mountain] on top', [20, 20]),
      row(2, 'turn', null, "Turn 2 - OPPONENT'S TURN", [20, 20]),
      row(2, 'draw', 'opponent', '[0:40] Opponent: drew a card', [20, 20]),
      row(2, 'land', 'opponent', '[0:41] Opponent: played [Forest (Land)]', [20, 20]),
      row(2, 'cast', 'opponent', '[0:42] Opponent: cast [Llanowar Elves (Creature 1/1)]', [20, 20]),
      row(3, 'draw', 'player', '[1:20] You: drew [Mountain]', [20, 20]),
      row(3, 'land', 'player', '[1:21] You: played [Mountain (Land)]', [20, 20]),
      row(3, 'cast', 'player', '[1:22] You: cast [Lightning Strike (Instant)] -> [Llanowar Elves (1/1)]', [20, 20]),
      row(3, 'zone', 'player', '[1:23] You: [Spell Pierce] was discarded', [20, 20]),
      row(4, 'draw', 'opponent', '[2:00] Opponent: drew a card', [20, 20]),
      row(4, 'cast', 'opponent', '[2:10] Opponent: cast [Garruk, Primal Hunter (Planeswalker)]', [20, 20]),
      row(4, 'cast', 'player', '[2:11] You: cast [Spell Pierce (Instant)] -> [Garruk, Primal Hunter]', [20, 20]),
      row(4, 'stack_fail', null, '\t[2:12] Stack: [Garruk, Primal Hunter (Planeswalker)] [countered]', [20, 20]),
      row(4, 'attack', null, '[2:20] Opponent attacking [you] with [Grizzly Bears (2/2)]', [20, 20]),
      row(4, 'life_loss', 'player', '[2:21] You: lost 6 life (now 14)', [14, 20]),
      row(5, 'draw', 'player', '[3:00] You: drew [Steam Vents]', [14, 20]),
      row(5, 'attack', null, '[3:10] You attacking [opponent] with [Crackling Drake, Storm Herald (3/4)]', [14, 20]),
      row(5, 'attack', null, '[3:10] You attacking [opponent] with [Sprite Dragon (5/5)]', [14, 20]),
      row(5, 'life_loss', 'opponent', '[3:12] Opponent: lost 8 life (now 12)', [14, 12]),
      row(6, 'draw', 'opponent', '[4:00] Opponent: drew a card', [14, 12]),
      row(6, 'zone', 'opponent', '[4:01] Opponent: milled [Forest]', [14, 12]),
      row(6, 'cast', 'player', '[4:30] You: cast [Lightning Strike (Instant)] -> [opponent]', [14, 12]),
      row(6, 'life_loss', 'opponent', '[4:31] Opponent: lost 12 life [Lightning Strike] (now 0)', [14, 0]),
    ],
    life_curve: [],
  };
}

export function baseShare(): GameShare {
  return {
    game_id: 'game-a',
    player_deck_colors: 'UR',
    ended_turn: 6,
    outcome_reason: 'Opponent reached 0 life',
    cards: {
      Opt: { image_url: 'https://cards.scryfall.io/normal/front/a/b/opt.jpg', art_url: null, print: 'xln/65' },
      Island: { image_url: null, art_url: null, print: 'dmu/278' },
      Mountain: { image_url: null, art_url: null, print: null },
      'Lightning Strike': { image_url: null, art_url: 'https://cards.scryfall.io/art_crop/front/c/d/strike.jpg', print: 'm19/152' },
      'Spell Pierce': { image_url: null, art_url: null, print: null },
      'Steam Vents': { image_url: null, art_url: null, print: null },
      'Garruk, Primal Hunter': { image_url: null, art_url: null, print: null },
    },
    art: { player: 'Lightning Strike', opponent: 'Garruk, Primal Hunter' },
    facts: {},
  };
}

/** A game long enough to run the turn by turn over three or more pages. */
export function longGame(turns = 44): { detail: GameDetail; share: GameShare } {
  const detail = baseDetail();
  const timeline: GameTimelineRow[] = [];
  let you = 25;
  let opp = 25;
  for (let turn = 1; turn <= turns; turn += 1) {
    const actor = turn % 2 ? 'player' : 'opponent';
    const who = actor === 'player' ? 'You' : 'Opponent';
    timeline.push(row(turn, 'turn', null, `Turn ${turn} - ${actor === 'player' ? 'YOUR' : "OPPONENT'S"} TURN`, [you, opp]));
    timeline.push(row(turn, 'draw', actor, `[${turn}:00] ${who}: drew a card`, [you, opp]));
    timeline.push(row(turn, 'land', actor, `[${turn}:01] ${who}: played [${actor === 'player' ? 'Island' : 'Forest'} (Land)]`, [you, opp]));
    for (let k = 0; k < (turn % 5) + 1; k += 1) {
      const card = ['Opt', 'Boros Charm', 'Kitchen Finks', 'Gitaxian Probe', 'Lightning Strike'][(turn + k) % 5];
      timeline.push(row(turn, 'cast', actor, `[${turn}:0${k + 2}] ${who}: cast [${card} (Instant)]`, [you, opp]));
    }
    if (turn % 3 === 0) {
      if (actor === 'player') opp = Math.max(1, opp - 2);
      else you = Math.max(1, you - 1);
      timeline.push(row(turn, 'life_loss', actor === 'player' ? 'opponent' : 'player', `[${turn}:09] life change`, [you, opp]));
    }
  }
  detail.timeline = timeline;
  detail.turns = [];
  detail.game.total_turns = turns;
  detail.game.duration_seconds = 3700;
  detail.game.format_label = 'Brawl';
  detail.game.raw_format = 'Play_Brawl_Historic';
  detail.game.outcome = 'loss';
  detail.player.starting_life = 25;
  detail.opponent.starting_life = 25;
  detail.player.ending_life = you;
  detail.opponent.ending_life = opp;
  detail.player.commanders = [{ card_name: 'Niv-Mizzet, Parun', colors: 'UR' }];
  detail.opponent.commanders = [{ card_name: 'Ezuri, Renegade Leader', colors: 'G' }];
  const share = { ...baseShare(), ended_turn: turns, outcome_reason: 'You conceded' };
  return { detail, share };
}

/** A 60-card list for baseDetail's game (`deck_cards`), costed by its `card_mana`; invented counts. */
export function izzetDeckCards(): GameDetail['deck_cards'] {
  return [
    { display_name: 'Opt', quantity: 4, type_category: 'Instant', deck_zone: 'deck' },
    { display_name: 'Spell Pierce', quantity: 4, type_category: 'Instant', deck_zone: 'deck' },
    { display_name: 'Gitaxian Probe', quantity: 3, type_category: 'Sorcery', deck_zone: 'deck' },
    { display_name: 'Lightning Strike', quantity: 4, type_category: 'Instant', deck_zone: 'deck' },
    { display_name: 'Boros Charm', quantity: 4, type_category: 'Instant', deck_zone: 'deck' },
    { display_name: 'Kitchen Finks', quantity: 3, type_category: 'Creature', deck_zone: 'deck' },
    { display_name: 'Garruk, Primal Hunter', quantity: 3, type_category: 'Planeswalker', deck_zone: 'deck' },
    { display_name: 'Llanowar Elves', quantity: 11, type_category: 'Creature', deck_zone: 'deck' },
    { display_name: 'Island', quantity: 12, type_category: 'Land', deck_zone: 'deck' },
    { display_name: 'Mountain', quantity: 12, type_category: 'Land', deck_zone: 'deck' },
    { display_name: 'Negate', quantity: 3, type_category: 'Instant', deck_zone: 'sideboard' },
  ];
}

/** A note long enough to run onto a second page. */
export const LONG_NOTE = Array.from(
  { length: 14 },
  (_, index) =>
    `Paragraph ${index + 1}: the board stalled for several turns while both of us held up interaction, ` +
    'and every attack was answered by a flash blocker or a removal spell at the end of the turn. ' +
    'I should have kept the counterspell for the planeswalker instead of the creature.',
).join('\n\n');

/**
 * A saved AI Coach answer (`GET /api/ai-review?kind=game`) for baseDetail's
 * game, as the tracker gives it after its checks. Invented words; `say` puts
 * a phrase (a name, in the privacy tests) into every free-text field.
 */
export function savedReview(changes: Partial<AiSavedReview> = {}, say = ''): AiSavedReview {
  const with_ = (text: string) => (say ? `${text} ${say}` : text);
  return {
    id: 7,
    kind: 'game',
    game_id: 'game-a',
    question: with_('Should I have kept the two-lander?'),
    provider: 'openai',
    provider_label: 'OpenAI',
    local: false,
    model: 'gpt-6-luna',
    cut_level: 0,
    status: 'structured',
    reply: {
      verdict: with_('A clean race: the burn spell on turn 6 closed it before Garruk mattered.'),
      answer: with_('Yes. Two lands and two cheap spells on the play is a keep.'),
      moments: [
        {
          turn: 3,
          title: with_('Strike on the Elves'),
          card: 'Lightning Strike',
          what_happened: with_('You spent the burn spell on a mana creature.'),
          assessment: 'good',
          advice: null,
        },
        {
          turn: 4,
          title: with_('Pierce on Garruk'),
          card: 'Spell Pierce',
          what_happened: with_('Spell Pierce countered the planeswalker.'),
          assessment: 'mistake',
          advice: with_('Hold it one more turn when they have spare mana.'),
        },
      ],
      takeaways: [with_('Burn the mana creature early.'), with_('Count their open mana before a soft counter.')],
      confidence: 'medium',
      limits: with_("The log does not show the opponent's hand on turn 4."),
      dropped: [with_('a moment at turn 9 (the game had 6 turns)')],
    },
    text: '{}',
    scope: { total_turns: 6 },
    created_at: '2026-12-01T21:04:05',
    usage: null,
    ...changes,
  };
}

/**
 * A best-of-three match of baseDetail's game, one game per outcome given:
 * `game-1`, `game-2`, ... on the same invented decks and players, the player
 * on the play in odd games; the match's stored result is two game wins'.
 * `rows` is the game payload's `match_games`.
 */
export function bo3Match(outcomes: Array<'win' | 'loss'> = ['win', 'loss', 'win']): {
  rows: MatchGameRow[];
  games: { detail: GameDetail; share: GameShare }[];
} {
  const rows: MatchGameRow[] = outcomes.map((outcome, index) => ({
    game_id: `game-${index + 1}`,
    game_number: index + 1,
    outcome,
    started_at: `2026-08-12T21:${String(5 + index * 12).padStart(2, '0')}:00`,
    duration_seconds: 600 + index * 60,
    total_turns: 6,
  }));
  const count = (side: string) => outcomes.filter((outcome) => outcome === side).length;
  const stored = count('win') >= 2 ? 'win' : count('loss') >= 2 ? 'loss' : null;
  const games = outcomes.map((outcome, index) => {
    const detail = baseDetail();
    const onPlay = index % 2 === 0;
    detail.game = {
      ...detail.game,
      game_id: rows[index].game_id,
      match_id: 'match-bo3',
      game_number: index + 1,
      started_at: rows[index].started_at ?? detail.game.started_at,
      duration_seconds: rows[index].duration_seconds,
      outcome,
      outcome_reason: outcome === 'win' ? 'Opponent reached 0 life' : 'You conceded',
      raw_format: 'Traditional_Ladder',
      format_label: 'Standard Best-of-3 (Ranked)',
      best_of: 3,
    };
    detail.match_games = rows;
    detail.player.went_first = onPlay ? 1 : 0;
    detail.opponent.went_first = onPlay ? 0 : 1;
    detail.annotation = { game_id: rows[index].game_id, note: `Game ${index + 1}: kept seven.`, tags: [] };
    if (index > 0) detail.sideboard_changes = { added: ['2x Negate', '1x Duress'], removed: ['2x Opt', '1x Spell Pierce'] };
    if (outcome === 'loss') {
      detail.player.ending_life = 6;
      detail.opponent.ending_life = 14;
      detail.timeline = detail.timeline.slice(0, -2);
    }
    const share: GameShare = { ...baseShare(), game_id: rows[index].game_id, outcome_reason: detail.game.outcome_reason, match_result: stored };
    return { detail, share };
  });
  return { rows, games };
}
