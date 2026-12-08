/** An invented deck report payload for the tests: one deck, 46 games, 19 losses. */
import type { DeckInteractionProfile, DeckInteractionSide } from '../../api';
import type { CoachDeckCard, CoachLoss, CoachReportData } from '../coachApi';

const OPPONENTS = ['Selesnya Counters', 'Rakdos Aggro', 'Dimir Doomsday', 'Temur Kona', 'Boros Dwarf', null];

export function coachLoss(index: number, extra: Partial<CoachLoss> = {}): CoachLoss {
  const day = 23 - index;
  return {
    game_id: `game-${index}`,
    started_at: `2026-11-${String(Math.max(1, day)).padStart(2, '0')}T20:${String(10 + index).padStart(2, '0')}:00`,
    deck: 'Gearwright Artifacts (X)',
    format_label: 'Standard Best-of-1 (Ranked)',
    game_number: 1,
    best_of: 1,
    opponent_deck: OPPONENTS[index % OPPONENTS.length],
    colors: index % 2 ? 'BR' : 'GW',
    went_first: index % 3 === 0 ? null : index % 2 === 0,
    mulligans: index % 4 === 0 ? 1 : 0,
    total_turns: 8 + index,
    outcome_reason: index % 2 ? 'You reached 0 life' : 'You conceded',
    player_life: index % 2 ? 0 : 6,
    opponent_life: 14 - index,
    lands_seen: 5,
    total_cards_seen: 15,
    expected_lands_seen: 6.3,
    // A flooded game with a land streak, a screwed one and a land streak alone: one Draw Status each.
    flags: index === 2 ? ['flood', 'land_streak'] : index === 5 ? ['screw'] : index === 7 ? ['land_streak'] : [],
    note: '',
    tags: [],
    ...extra,
  };
}

export function coachData(extra: Partial<CoachReportData> = {}): CoachReportData {
  const losses = Array.from({ length: 19 }, (_, index) => coachLoss(index));
  losses[1] = { ...losses[1], note: 'Three burn spells in a row on the last turn. Opponent had it every time.', tags: ['Shuffler'] };
  losses[4] = { ...losses[4], note: 'Doomsday into a win from nowhere.', tags: ['Combo', 'Unlucky'] };
  return {
    deck: 'Gearwright Artifacts (X)',
    deck_colors: 'WU',
    format: null,
    format_label: 'Standard Best-of-1',
    period: { since: null, until: null, days: null, first: '2026-10-26T19:00:00', last: '2026-11-23T21:40:00' },
    games: 46,
    wins: 27,
    losses: 19,
    draws: 0,
    win_rate: 58.7,
    ranked: { wins: 25, losses: 18, win_rate: 58.1 },
    unranked: { wins: 2, losses: 1, win_rate: 66.7 },
    play: { wins: 9, losses: 9, win_rate: 50 },
    draw: { wins: 18, losses: 10, win_rate: 64.3 },
    flood_games: 2,
    screw_games: 1,
    normal_games: 43,
    classified_games: 46,
    flood_losses: 1,
    screw_losses: 0,
    deck_lands: 23,
    deck_size: 60,
    avg_turns: 13.2,
    standouts: [
      { kind: 'play_draw', title: 'Better on the draw.', text: '64.3% on the draw against 50% on the play, over 28 and 18 games.' },
      { kind: 'best_matchup', title: '7–0 against Mono-White Auras,', text: 'the most-faced deck.' },
      { kind: 'worst_matchup', title: '0–2 against Dimir Doomsday and Temur Kona.', text: 'Small samples.' },
    ],
    matchups: [
      { opponent_deck: 'Mono-White Auras', games: 7, wins: 7, losses: 0, win_rate: 100 },
      { opponent_deck: 'Mono-Green Landfall', games: 4, wins: 2, losses: 2, win_rate: 50 },
      { opponent_deck: 'Dimir Doomsday', games: 2, wins: 0, losses: 2, win_rate: 0 },
      { opponent_deck: null, games: 3, wins: 1, losses: 2, win_rate: 33.3 },
    ],
    matchups_rest: { decks: 29, games: 29, wins: 16, losses: 13 },
    loss_games: losses,
    reviews: [],
    ...extra,
  };
}

/** An invented win, as `win_games` carries it (the losses' fields). */
export function coachWin(index: number, extra: Partial<CoachLoss> = {}): CoachLoss {
  const day = 23 - 2 * index;
  return coachLoss(index, {
    game_id: `win-${index}`,
    started_at: `2026-11-${String(Math.max(1, day)).padStart(2, '0')}T21:00:00`,
    opponent_deck: OPPONENTS[(index + 1) % OPPONENTS.length],
    outcome_reason: index % 2 ? 'Opponent reached 0 life' : 'Opponent conceded',
    player_life: 12,
    opponent_life: index % 2 ? 0 : 9,
    flags: [],
    ...extra,
  });
}

/** The payload asked for with `results=both`: the losses above and six wins, one with a note. */
export function coachBothData(extra: Partial<CoachReportData> = {}): CoachReportData {
  const wins = Array.from({ length: 6 }, (_, index) => coachWin(index));
  wins[1] = { ...wins[1], note: 'Held up removal and curved out.', tags: ['Played well'] };
  return coachData({ results: 'both', win_games: wins, win_reviews: [], ...extra });
}

/** Newest first, as the payload orders a list. */
function newest(rows: CoachLoss[]): CoachLoss[] {
  return [...rows].sort((a, b) => ((a.started_at ?? '') < (b.started_at ?? '') ? 1 : -1));
}

/** One invented Best-of-3 game with its match's tallies (every recorded game of the match). */
export function bo3Game(
  match: string,
  game: number,
  result: 'win' | 'loss',
  at: string,
  tally: { games: number; wins: number; losses: number; result: 'win' | 'loss' | 'draw' | null },
  extra: Partial<CoachLoss> = {},
): CoachLoss {
  const base = result === 'win' ? coachWin(0) : coachLoss(0);
  return {
    ...base,
    game_id: `${match}-${game}`,
    started_at: at,
    format_label: 'Traditional Standard Best-of-3 (Ranked)',
    game_number: game,
    best_of: 3,
    opponent_deck: 'Izzet Spellslinger',
    colors: 'UR',
    flags: [],
    note: '',
    tags: [],
    match_id: match,
    match_games: tally.games,
    match_wins: tally.wins,
    match_losses: tally.losses,
    match_result: tally.result,
    ...extra,
  };
}

/**
 * The wins-and-losses payload with five Best-of-3 matches mixed in: lost 1–2
 * (newest), lost 0–2, won game 1 then left (Arena: lost), one game of an
 * unfinished match, and won 2–1 (only its lost game 2 is a loss).
 */
export function coachBo3Data(extra: Partial<CoachReportData> = {}): CoachReportData {
  const lost12 = { games: 3, wins: 1, losses: 2, result: 'loss' as const };
  const lost02 = { games: 2, wins: 0, losses: 2, result: 'loss' as const };
  const early = { games: 1, wins: 1, losses: 0, result: 'loss' as const };
  const open = { games: 1, wins: 0, losses: 1, result: null };
  const won21 = { games: 3, wins: 2, losses: 1, result: 'win' as const };
  const bo3Losses = [
    bo3Game('m-a', 1, 'loss', '2026-11-22T22:00:00', lost12),
    bo3Game('m-a', 3, 'loss', '2026-11-22T22:40:00', lost12, { note: 'Kept a two-lander on the draw.', tags: ['Bad keep'] }),
    bo3Game('m-b', 1, 'loss', '2026-11-20T22:00:00', lost02),
    bo3Game('m-b', 2, 'loss', '2026-11-20T22:20:00', lost02),
    bo3Game('m-d', 1, 'loss', '2026-11-16T22:00:00', open),
    bo3Game('m-e', 2, 'loss', '2026-11-14T22:20:00', won21),
  ];
  const bo3Wins = [
    bo3Game('m-a', 2, 'win', '2026-11-22T22:20:00', lost12),
    bo3Game('m-c', 1, 'win', '2026-11-18T22:00:00', early),
    bo3Game('m-e', 1, 'win', '2026-11-14T22:00:00', won21),
    bo3Game('m-e', 3, 'win', '2026-11-14T22:40:00', won21),
  ];
  const both = coachBothData();
  return {
    ...both,
    loss_games: newest([...both.loss_games, ...bo3Losses]),
    win_games: newest([...(both.win_games ?? []), ...bo3Wins]),
    ...extra,
  };
}

type Line = [quantity: number, name: string, type: string, cost: string | null];

function cards(zone: CoachDeckCard['deck_zone'], lines: Line[]): CoachDeckCard[] {
  return lines.map(([quantity, name, type, cost]) => ({
    display_name: name,
    quantity,
    type_category: type,
    deck_zone: zone,
    mana_cost: cost,
    mana_value: cost === null ? null : manaValueOf(cost),
  }));
}

/** "{X}{G}{U}" is 2, "{10}{G}{G}" is 12: the printed cost's mana value. */
function manaValueOf(cost: string): number {
  return [...cost.matchAll(/\{([^}]+)\}/g)].reduce((sum, [, symbol]) => sum + (/^\d+$/.test(symbol) ? Number(symbol) : symbol === 'X' ? 0 : 1), 0);
}

/** A 60-card list with a 15-card sideboard (real cards, an invented deck), as `deck_list` carries it. */
export function deckList60(): CoachDeckCard[] {
  return [
    ...cards('deck', [
      [4, 'Ornithopter', 'Creature', '{0}'],
      [4, 'Esper Sentinel', 'Creature', '{W}'],
      [2, 'Brazen Borrower // Petty Theft', 'Creature', '{1}{U}{U}'],
      [2, 'Kappa Cannoneer', 'Creature', '{5}{U}'],
      [4, 'Thought Monitor', 'Creature', '{6}{U}'],
      [4, 'Tolarian Terror', 'Creature', '{6}{U}'],
      [4, 'Consider', 'Instant', '{U}'],
      [3, 'Fading Hope', 'Instant', '{U}'],
      [2, 'Thoughtcast', 'Sorcery', '{4}{U}'],
      [4, 'Ichor Wellspring', 'Artifact', '{2}'],
      [1, 'The One Ring', 'Artifact', '{4}'],
      [2, 'The Restoration of Eiganjo // Architect of Restoration', 'Enchantment', '{2}{W}'],
      [1, 'The Wandering Emperor', 'Planeswalker', '{2}{W}{W}'],
      [8, 'Island', 'Land', null],
      [4, 'Plains', 'Land', null],
      [4, 'Seat of the Synod', 'Land', null],
      [4, 'Adarkar Wastes', 'Land', null],
      [3, 'Hall of Storm Giants', 'Land', null],
    ]),
    ...cards('sideboard', [
      [3, 'Spell Pierce', 'Instant', '{U}'],
      [2, 'Negate', 'Instant', '{1}{U}'],
      [2, 'Sunset Revelry', 'Instant', '{1}{W}'],
      [2, 'Portable Hole', 'Artifact', '{W}'],
      [2, 'Damping Sphere', 'Artifact', '{2}'],
      [2, 'Rest in Peace', 'Enchantment', '{1}{W}'],
      [2, 'Elspeth Conquers Death', 'Enchantment', '{3}{W}{W}'],
    ]),
  ];
}

/** A 100-card Brawl list: the commander, 61 singletons and lands (real cards, an invented deck). */
export function brawlList(): CoachDeckCard[] {
  const singles: Array<[string, string, string | null]> = [
    ['Llanowar Elves', 'Creature', '{G}'],
    ['Elvish Mystic', 'Creature', '{G}'],
    ['Birds of Paradise', 'Creature', '{G}'],
    ['Paradise Druid', 'Creature', '{1}{G}'],
    ['Sylvan Caryatid', 'Creature', '{1}{G}'],
    ['Lotus Cobra', 'Creature', '{1}{G}'],
    ['Sakura-Tribe Elder', 'Creature', '{1}{G}'],
    ['Tireless Tracker', 'Creature', '{2}{G}'],
    ['Courser of Kruphix', 'Creature', '{1}{G}{G}'],
    ['Azusa, Lost but Seeking', 'Creature', '{2}{G}'],
    ['Ramunap Excavator', 'Creature', '{2}{G}'],
    ['Six', 'Creature', '{2}{G}'],
    ['Scute Swarm', 'Creature', '{2}{G}'],
    ['Augur of Autumn', 'Creature', '{1}{G}{G}'],
    ['Uro, Titan of Nature’s Wrath', 'Creature', '{1}{G}{U}'],
    ['Hydroid Krasis', 'Creature', '{X}{G}{U}'],
    ['Thassa’s Oracle', 'Creature', '{U}{U}'],
    ['Brazen Borrower // Petty Theft', 'Creature', '{1}{U}{U}'],
    ['Oracle of Mul Daya', 'Creature', '{3}{G}'],
    ['Aesi, Tyrant of Gyre Strait', 'Creature', '{4}{G}{U}'],
    ['Ancient Greenwarden', 'Creature', '{4}{G}{G}'],
    ['Torrential Gearhulk', 'Creature', '{4}{U}{U}'],
    ['Koma, Cosmos Serpent', 'Creature', '{3}{G}{G}{U}{U}'],
    ['Hullbreaker Horror', 'Creature', '{5}{U}{U}'],
    ['Ghalta, Primal Hunger', 'Creature', '{10}{G}{G}'],
    ['Jace, Wielder of Mysteries', 'Planeswalker', '{1}{U}{U}{U}'],
    ['Nissa, Who Shakes the World', 'Planeswalker', '{3}{G}{G}'],
    ['Wrenn and Seven', 'Planeswalker', '{3}{G}{G}'],
    ['Opt', 'Instant', '{U}'],
    ['Consider', 'Instant', '{U}'],
    ['Fading Hope', 'Instant', '{U}'],
    ['Spell Pierce', 'Instant', '{U}'],
    ['Stern Scolding', 'Instant', '{U}'],
    ['Pongify', 'Instant', '{U}'],
    ['Rapid Hybridization', 'Instant', '{U}'],
    ['Growth Spiral', 'Instant', '{G}{U}'],
    ['Counterspell', 'Instant', '{U}{U}'],
    ['Saw It Coming', 'Instant', '{1}{U}{U}'],
    ['Mystical Dispute', 'Instant', '{2}{U}'],
    ['Memory Deluge', 'Instant', '{2}{U}{U}'],
    ['Dig Through Time', 'Instant', '{6}{U}{U}'],
    ['Explore', 'Sorcery', '{1}{G}'],
    ['Farseek', 'Sorcery', '{1}{G}'],
    ['Three Visits', 'Sorcery', '{1}{G}'],
    ['Nature’s Lore', 'Sorcery', '{1}{G}'],
    ['Rampant Growth', 'Sorcery', '{1}{G}'],
    ['Cultivate', 'Sorcery', '{2}{G}'],
    ['Kodama’s Reach', 'Sorcery', '{2}{G}'],
    ['Finale of Devastation', 'Sorcery', '{X}{G}{G}'],
    ['Arcane Signet', 'Artifact', '{2}'],
    ['Mind Stone', 'Artifact', '{2}'],
    ['Simic Signet', 'Artifact', '{2}'],
    ['Fellwar Stone', 'Artifact', '{2}'],
    ['The One Ring', 'Artifact', '{4}'],
    ['Exploration', 'Enchantment', '{G}'],
    ['Burgeoning', 'Enchantment', '{G}'],
    ['Up the Beanstalk', 'Enchantment', '{1}{G}'],
    ['Kenrith’s Transformation', 'Enchantment', '{1}{G}'],
    ['Retreat to Coralhelm', 'Enchantment', '{2}{U}'],
    ['Hidetsugu Consumes All // Vessel of the All-Consuming', 'Enchantment', '{1}{B}{R}'],
    ['Agatha’s Soul Cauldron', 'Artifact', '{2}'],
  ];
  const lands = [
    'Breeding Pool',
    'Hinterland Harbor',
    'Botanical Sanctum',
    'Yavimaya Coast',
    'Fabled Passage',
    'Field of the Dead',
    'Castle Garenbrig',
    'Lair of the Hydra',
    'Hall of Storm Giants',
    'Otawara, Soaring City',
    'Boseiju, Who Endures',
    'Command Tower',
  ];
  const basics = 99 - singles.length - lands.length;
  const forests = Math.ceil(basics / 2);
  return [
    ...cards('commander', [[1, 'Tatyova, Benthic Druid', 'Creature', '{3}{G}{U}']]),
    ...cards('deck', singles.map(([name, type, cost]): Line => [1, name, type, cost])),
    ...cards('deck', [
      ...lands.map((name): Line => [1, name, 'Land', null]),
      [forests, 'Forest', 'Land', null],
      [basics - forests, 'Island', 'Land', null],
    ]),
  ];
}

function side(base: number): DeckInteractionSide {
  return {
    attack_steps: 4.1 + base,
    attacking_creatures: 6.25,
    attackers_lost: 1.4,
    blocking_creatures: 2.3,
    blockers_lost: 0.9,
    damage_dealt: 14.2,
    damage_taken: 12.75,
    damage_to_permanents: 6.1,
    life_lost: 12.9,
    self_damage: 1.2,
    life_paid: 2.05,
    life_gained: 3.4,
    poison_added: 0,
    cards_played: 11.3,
    cards_drawn: 9.85,
    cards_discarded: 0.4,
    cards_milled: 1.15,
    cards_exiled: 0.3,
    library_remaining: 39.5,
    removal_played: 1.75,
    removal_drawn: 2.31,
    wipes_played: 0.1,
    wipes_drawn: 0.25,
    bounces_played: 0.4,
    bounces_drawn: 0.6,
    counters_played: 1.2,
    counters_drawn: 1.85,
    counters_landed: 0.95,
    counters_failed: 0.25,
    creatures_removed: 1.6,
    noncreatures_removed: 0.35,
    creatures_bounced: 0.5,
    noncreatures_bounced: 0.1,
    lands_lost: 0.05,
    lands_replaced: 0,
    lands_unreplaced: 0.05,
    land_replacement_pct: null,
    tokens_created: 2.4,
    tokens_destroyed: 0.6,
    tokens_sacrificed: 0.3,
    tokens_exiled: 0,
    scries: 1.3,
    scry_cards: 2.1,
    scry_top: 1.4,
    scry_bottom: 0.7,
  };
}

/** The deck page's Combat & Resources averages, as `interaction` carries them. */
export function interactionProfile(basis: 'new' | 'old' = 'new'): DeckInteractionProfile {
  const opponent = { ...side(0.5), removal_drawn: null, wipes_drawn: null, bounces_drawn: null, counters_drawn: null, cards_drawn: 9.1 };
  return {
    games_tracked: 46,
    damage_basis: basis,
    damage_games: basis === 'new' ? 46 : 31,
    games: 46,
    player: basis === 'new' ? side(0) : { ...side(0), damage_to_permanents: null, life_paid: null },
    opponent: basis === 'new' ? opponent : { ...opponent, damage_to_permanents: null, life_paid: null },
  };
}

/** One deck's payload with its list and Combat & Resources. */
export function coachDeckData(list: CoachDeckCard[] = deckList60(), extra: Partial<CoachReportData> = {}): CoachReportData {
  return coachData({ deck_list: { source_game_id: 'game-0', cards: list }, interaction: interactionProfile(), ...extra });
}
