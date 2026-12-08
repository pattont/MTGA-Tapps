import { describe, expect, it } from 'vitest';
import type { GameDeckCardRow } from '../api';
import { deckPictureFileBase } from '../share/fileName';
import {
  MIN_CARD_WIDTH,
  PICTURE_HEIGHT,
  PICTURE_MARGIN,
  PICTURE_WIDTH,
  costSymbols,
  fitText,
  layoutBoxes,
  pictureLayout,
  type Measure,
  type PictureLayout,
  type Rect,
} from './pictureLayout';

/** About half an em a character, a little more for bold: close to the canvas's Inter. */
const measure: Measure = (text, px, weight) => Array.from(text).length * px * (weight >= 700 ? 0.6 : 0.55);
const HEAD = { name: 'Gearwright Artifacts', colors: 'UR', line: 'Standard · 31–19 · 62%', brand: 'Tapps Tracker · tappstracker.com' };

const card = (display_name: string, type_category: string, quantity = 1, deck_zone: GameDeckCardRow['deck_zone'] = 'deck'): GameDeckCardRow => ({
  display_name,
  type_category,
  quantity,
  deck_zone,
});

// Real card names; made-up decks.
const SIXTY: GameDeckCardRow[] = [
  card('Llanowar Elves', 'Creature', 4),
  card('Badgermole Cub', 'Creature', 4),
  card('Keen-Eyed Curator', 'Creature', 3),
  card('Emeritus of Abundance', 'Creature', 2),
  card('Professor Dellian Fel', 'Planeswalker', 3),
  card('Requiting Hex', 'Instant', 4),
  card('Bitter Triumph', 'Instant', 1),
  card('Long Goodbye', 'Instant', 1),
  card('Shoot the Sheriff', 'Instant', 1),
  card('Duress', 'Sorcery', 3),
  card('Strategic Betrayal', 'Sorcery', 1),
  card('Maelstrom Pulse', 'Sorcery', 2),
  card('Unholy Annex // Ritual Chamber', 'Enchantment', 4),
  card('Firdoch Core', 'Kindred,Artifact', 3),
  card('Blooming Marsh', 'Land', 4),
  card('Deathcap Glade', 'Land', 1),
  card('Forest', 'Land', 3),
  card('Multiversal Passage', 'Land', 1),
  card('Overgrown Tomb', 'Land', 4),
  card('Restless Cottage', 'Land', 1),
  card('Soulstone Sanctuary', 'Land', 2),
  card('Swamp', 'Land', 3),
  card('Underground Mortuary', 'Land', 1),
  card('Wastewood Verge', 'Land', 4),
  card('Qarsi Revenant', 'Creature', 2, 'sideboard'),
  card('Leatherhead, Swamp Stalker', 'Creature', 2, 'sideboard'),
  card('Heritage Reclamation', 'Instant', 1, 'sideboard'),
  card('Urgent Necropsy', 'Instant', 2, 'sideboard'),
  card('Intimidation Tactics', 'Sorcery', 1, 'sideboard'),
  card('Day of Black Sun', 'Sorcery', 2, 'sideboard'),
  card('The Ooze', 'Creature', 1, 'sideboard'),
  card('Torpor Orb', 'Artifact', 2, 'sideboard'),
  card('Cast Down', 'Instant', 2, 'sideboard'),
];

const BRAWL_NAMES = {
  Creature:
    'Llanowar Elves|Elvish Mystic|Fyndhorn Elves|Paradise Druid|Sylvan Caryatid|Eternal Witness|Tireless Tracker|Courser of Kruphix|Lotus Cobra|Elvish Visionary|Wood Elves|Ravenous Chupacabra|Gravecrawler|Cultivator Colossus|Craterhoof Behemoth|Hornet Queen|Thragtusk|Acidic Slime|Reclamation Sage|Sakura-Tribe Elder|Satyr Wayfinder|Nyx Weaver|Deathrite Shaman|Grim Flayer|Tarmogoyf|Old-Growth Troll|Doomed Necromancer|Woodfall Primus|Kalonian Hydra|Pelakka Wurm|Elvish Archdruid|Priest of Titania|Seedborn Muse',
  Instant: "Heroic Intervention|Assassin's Trophy|Abrupt Decay|Beast Within|Fatal Push|Infernal Grasp|Snakeskin Veil|Tamiyo's Safekeeping",
  Sorcery: "Cultivate|Kodama's Reach|Rampant Growth|Farseek|Demonic Tutor|Toxic Deluge|Damnation|Grisly Salvage",
  Artifact: 'Sol Ring|Arcane Signet|Lightning Greaves|Swiftfoot Boots',
  Enchantment: 'Sylvan Library|Phyrexian Arena|Rhythm of the Wild|Animate Dead|Utopia Sprawl|Wild Growth',
  Planeswalker: 'Garruk Wildspeaker|Liliana of the Veil',
  Land: "Overgrown Tomb|Woodland Cemetery|Llanowar Wastes|Golgari Rot Farm|Jungle Hollow|Twilight Mire|Verdant Catacombs|Polluted Delta|Misty Rainforest|Bloodstained Mire|Wooded Foothills|Command Tower|Reliquary Tower|Bojuka Bog|Field of the Dead|Urborg, Tomb of Yawgmoth|Gaea's Cradle|Phyrexian Tower",
};
const BRAWL: GameDeckCardRow[] = [
  card('Ygra, Eater of All', 'Creature', 1, 'commander'),
  ...Object.entries(BRAWL_NAMES).flatMap(([type, names]) => names.split('|').map((name) => card(name, type))),
  card('Forest', 'Land', 10),
  card('Swamp', 'Land', 10),
];

// A draft deck: 23 spells and 17 lands, with the rest of the pool (40 cards) in the sideboard.
const POOL = BRAWL_NAMES.Creature.split('|').concat(BRAWL_NAMES.Instant.split('|'), BRAWL_NAMES.Sorcery.split('|'));
const DRAFT: GameDeckCardRow[] = [
  ...POOL.slice(0, 23).map((name, i) => card(name, i < 15 ? 'Creature' : 'Instant')),
  card('Forest', 'Land', 9),
  card('Swamp', 'Land', 8),
  ...POOL.slice(23).map((name) => card(name, 'Sorcery', 1, 'sideboard')),
  ...BRAWL_NAMES.Artifact.split('|').concat(BRAWL_NAMES.Enchantment.split('|'), BRAWL_NAMES.Land.split('|')).map((name) => card(name, 'Land', 1, 'sideboard')),
];

const noMana = () => undefined;

const inside = (rect: Rect) =>
  rect.x >= PICTURE_MARGIN && rect.y >= PICTURE_MARGIN && rect.x + rect.w <= PICTURE_WIDTH - PICTURE_MARGIN && rect.y + rect.h <= PICTURE_HEIGHT - PICTURE_MARGIN;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The solid things drawn: headings, list rows, the commander, and each stacked column as one block. */
function blocks(layout: PictureLayout): Array<{ kind: string; rect: Rect }> {
  const out: Array<{ kind: string; rect: Rect }> = [];
  for (const box of [...layout.stacks, ...(layout.sideboard ? [layout.sideboard] : [])]) {
    out.push({ kind: `heading ${box.heading.text}`, rect: box.heading.rect });
    for (const column of box.columns) {
      const top = Math.min(...column.map((slot) => slot.count.y), column[0].rect.y);
      const left = column[0].count.x;
      const right = Math.max(...column.map((slot) => slot.rect.x + slot.rect.w));
      const bottom = column[column.length - 1].rect.y + column[column.length - 1].rect.h;
      out.push({ kind: `column ${column[0].card.display_name}`, rect: { x: left, y: top, w: right - left, h: bottom - top } });
    }
  }
  layout.headings.forEach((heading) => out.push({ kind: `heading ${heading.text}`, rect: heading.rect }));
  layout.rows.forEach((row) => out.push({ kind: `row ${row.card.display_name}`, rect: row.rect }));
  layout.commanders.forEach((slot) => out.push({ kind: `commander ${slot.card.display_name}`, rect: slot.rect }));
  if (layout.commanderHeading) out.push({ kind: 'heading commander', rect: layout.commanderHeading.rect });
  return out;
}

function expectClean(layout: PictureLayout) {
  for (const box of layoutBoxes(layout)) expect(inside(box.rect), `${box.kind} ${JSON.stringify(box.rect)}`).toBe(true);
  const solid = blocks(layout);
  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      expect(overlaps(solid[i].rect, solid[j].rect), `${solid[i].kind} / ${solid[j].kind}`).toBe(false);
    }
  }
  // Nothing in the body reaches up into the header.
  for (const block of solid) expect(block.rect.y).toBeGreaterThan(layout.header.rule.y);
}

/** Every card of the list is drawn exactly once. */
function drawnCards(layout: PictureLayout): string[] {
  return [
    ...layout.stacks.flatMap((box) => box.columns.flat().map((slot) => slot.card.display_name)),
    ...(layout.sideboard ? layout.sideboard.columns.flat().map((slot) => slot.card.display_name) : []),
    ...layout.commanders.map((slot) => slot.card.display_name),
    ...layout.rows.map((row) => row.card.display_name),
  ].sort();
}

describe('the deck picture layout', () => {
  it('draws a 60-card deck as stacks by type, the sideboard beside them as a list', () => {
    const layout = pictureLayout(SIXTY, noMana, HEAD, measure);
    expect(layout.mode).toBe('stacks');
    expect(layout.stacks.map((box) => box.heading.text)).toEqual([
      'Creatures (13)',
      'Planeswalkers (3)',
      'Instants (7)',
      'Sorceries (6)',
      'Enchantments (4)',
      'Other (3)',
      'Lands (24)',
    ]);
    expect(Math.min(...layout.stacks.map((box) => box.cardWidth))).toBeGreaterThanOrEqual(MIN_CARD_WIDTH);
    expect(layout.headings.map((heading) => heading.text)).toEqual(['Sideboard (15)']);
    expect(layout.rows).toHaveLength(9);
    // The sideboard sits right of the divider, the stacks left of it.
    const divider = layout.divider!;
    expect(layout.rows.every((row) => row.rect.x > divider.x)).toBe(true);
    expect(layout.stacks.every((box) => box.columns.flat().every((slot) => slot.rect.x + slot.rect.w < divider.x))).toBe(true);
    expect(drawnCards(layout)).toEqual(SIXTY.map((row) => row.display_name).sort());
    expectClean(layout);
  });

  it('shows only the title bar of each card but the last of a column, which shows whole', () => {
    const layout = pictureLayout(SIXTY, noMana, HEAD, measure);
    for (const box of layout.stacks) {
      for (const column of box.columns) {
        column.forEach((slot, index) => {
          const last = index === column.length - 1;
          expect(slot.last).toBe(last);
          expect(slot.visible.h).toBe(last ? slot.rect.h : column[index + 1].rect.y - slot.rect.y);
        });
      }
    }
  });

  it('orders the stacks by mana value, then name', () => {
    const values: Record<string, number> = { 'Llanowar Elves': 1, 'Badgermole Cub': 2, 'Keen-Eyed Curator': 2, 'Emeritus of Abundance': 3 };
    const layout = pictureLayout(SIXTY, (name) => values[name], HEAD, measure);
    expect(layout.stacks[0].columns.flat().map((slot) => slot.card.display_name)).toEqual([
      'Llanowar Elves',
      'Badgermole Cub',
      'Keen-Eyed Curator',
      'Emeritus of Abundance',
    ]);
  });

  it('draws a 100-card Brawl deck as a list: the commander whole, every card readable', () => {
    const layout = pictureLayout(BRAWL, noMana, HEAD, measure);
    expect(layout.mode).toBe('list');
    expect(layout.commanders.map((slot) => slot.card.display_name)).toEqual(['Ygra, Eater of All']);
    expect(layout.commanders[0].rect.w).toBeGreaterThanOrEqual(240);
    expect(layout.headings.map((heading) => heading.text)).toEqual([
      'Creatures (33)',
      'Planeswalkers (2)',
      'Instants (8)',
      'Sorceries (8)',
      'Artifacts (4)',
      'Enchantments (6)',
      'Lands (38)',
    ]);
    // Rows tall enough to read and columns wide enough for a name.
    for (const row of layout.rows) {
      expect(row.rect.h).toBeGreaterThanOrEqual(22);
      expect(row.px).toBeGreaterThanOrEqual(12);
      expect(row.rect.w).toBeGreaterThanOrEqual(row.rect.h * 8);
    }
    expect(drawnCards(layout)).toEqual(BRAWL.map((row) => row.display_name).sort());
    expectClean(layout);
  });

  it('keeps a group whole in a new column when it fits one', () => {
    const layout = pictureLayout(BRAWL, noMana, HEAD, measure);
    const columnOf = (name: string) => layout.rows.find((row) => row.card.display_name === name)!.rect.x;
    for (const names of [BRAWL_NAMES.Instant, BRAWL_NAMES.Enchantment, BRAWL_NAMES.Artifact]) {
      expect(new Set(names.split('|').map(columnOf)).size).toBe(1);
    }
  });

  it('fits a draft deck with its whole pool in the sideboard', () => {
    const layout = pictureLayout(DRAFT, noMana, HEAD, measure);
    expect(drawnCards(layout)).toEqual(DRAFT.map((row) => row.display_name).sort());
    expectClean(layout);
  });

  it('fits a deck of a few cards without blowing them up', () => {
    const layout = pictureLayout([card('Island', 'Land', 20), card('Opt', 'Instant', 40)], noMana, HEAD, measure);
    expect(layout.mode).toBe('stacks');
    expect(Math.max(...layout.stacks.map((box) => box.cardWidth))).toBeLessThanOrEqual(236);
    expectClean(layout);
  });

  it('says so when the deck has no list', () => {
    const layout = pictureLayout([], noMana, HEAD, measure);
    expect(layout.empty?.text).toBe('No decklist was saved for this deck.');
    expect(layout.stacks).toEqual([]);
    expectClean(layout);
  });

  it('cuts a long deck name so it never reaches the pips or the product line', () => {
    const name = 'Golgari Midrange With Every Removal Spell We Could Find In The Format Ladder Build';
    const layout = pictureLayout(SIXTY, noMana, { ...HEAD, name }, measure);
    const { header } = layout;
    expect(header.name.text.endsWith('…')).toBe(true);
    expect(measure(header.name.text, header.name.px, 800)).toBeLessThanOrEqual(header.name.rect.w);
    const lastPip = header.pips[header.pips.length - 1];
    expect(lastPip.x + lastPip.w).toBeLessThan(header.brand.rect.x - 20);
    expect(header.pips[0].x).toBeGreaterThan(header.name.rect.x + header.name.rect.w);
    expectClean(layout);
  });
});

describe('picture helpers', () => {
  it('cuts text at the width with "…"', () => {
    expect(fitText(measure, 'Opt', 20, 500, 1000)).toBe('Opt');
    const cut = fitText(measure, 'Craterhoof Behemoth', 20, 500, 100);
    expect(cut.endsWith('…')).toBe(true);
    expect(measure(cut, 20, 500)).toBeLessThanOrEqual(100);
  });

  it('reads a cost into symbols', () => {
    expect(costSymbols('{1}{R/G}{R/G}')).toEqual(['1', 'R/G', 'R/G']);
    expect(costSymbols('')).toEqual([]);
    expect(costSymbols(null)).toEqual([]);
  });

  it('names the file after the deck and its list day', () => {
    expect(deckPictureFileBase({ deck: 'Gearwright Artifacts (X)', date: '2026-11-23T21:40:00' })).toBe('gearwright-artifacts-x-deck-2026-11-23');
    expect(deckPictureFileBase({ deck: 'Café Combo', date: '2026-11-23' })).toBe('cafe-combo-deck-2026-11-23');
    expect(deckPictureFileBase({ deck: '', date: null })).toBe('my-deck-deck');
  });
});
