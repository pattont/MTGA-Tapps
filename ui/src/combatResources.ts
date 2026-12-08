/**
 * Combat & Resources over a deck's games: the groups, their labels, how a
 * value reads and which Life rows show for which damage count. One
 * definition, shared by the deck page (`components/DeckDetailPage.tsx`,
 * section `deck-interaction`) and the deck report's PDF (`coach/pdf/model.ts`),
 * so the two never disagree. Pure: no React.
 *
 * The values are `dashboard._interaction_deck_profile`'s per-game averages
 * (`DeckInteractionProfile`). The two mana rows the deck page adds under
 * Cards are not here: the page works them out from its mana-cost cache, which
 * fills gaps from Scryfall.
 */
import type { DeckInteractionProfile, DeckInteractionSide } from './api';
import { damageBasisOf, type DamageBasis } from './damageCount';

export type InteractionKey = keyof DeckInteractionSide;

/** One row: its label, the value's key and, for a played count, the key of its drawn average. */
export interface InteractionRow {
  label: string;
  key: InteractionKey;
  drawnKey?: InteractionKey;
}

export interface InteractionGroup {
  title: string;
  rows: InteractionRow[];
}

/** What a dash reads as: never tracked, or not known. */
export const NO_VALUE = '—';

/** Life rows that average one kind of game only (`damage_basis`). */
export const DAMAGE_KEYS: ReadonlySet<InteractionKey> = new Set<InteractionKey>([
  'damage_dealt',
  'damage_to_permanents',
  'damage_taken',
  'self_damage',
  'life_paid',
]);

const row = (label: string, key: InteractionKey, drawnKey?: InteractionKey): InteractionRow =>
  drawnKey ? { label, key, drawnKey } : { label, key };

/**
 * The groups in the deck page's order. The Life group's damage rows average
 * one kind of game only (`basis`); the new kind also has damage to creatures
 * and planeswalkers and life paid.
 */
export function interactionGroups(basis: DamageBasis): InteractionGroup[] {
  return [
    {
      title: 'Attack',
      rows: [row('Attack steps', 'attack_steps'), row('Attacking creatures', 'attacking_creatures'), row('Attackers lost', 'attackers_lost')],
    },
    { title: 'Block', rows: [row('Blocking creatures', 'blocking_creatures'), row('Blockers lost', 'blockers_lost')] },
    {
      title: 'Life',
      rows:
        basis === 'new'
          ? [
              row('Damage dealt', 'damage_dealt'),
              row('Damage to creatures & planeswalkers', 'damage_to_permanents'),
              row('Damage taken', 'damage_taken'),
              row('Life lost', 'life_lost'),
              row('Self damage', 'self_damage'),
              row('Life paid', 'life_paid'),
              row('Life gained', 'life_gained'),
              row('Poison counters added', 'poison_added'),
            ]
          : [
              row('Damage dealt', 'damage_dealt'),
              row('Damage taken', 'damage_taken'),
              row('Life lost', 'life_lost'),
              row('Self damage', 'self_damage'),
              row('Life gained', 'life_gained'),
              row('Poison counters added', 'poison_added'),
            ],
    },
    {
      title: 'Cards',
      rows: [
        row('Played', 'cards_played'),
        row('Drawn', 'cards_drawn'),
        row('Discarded', 'cards_discarded'),
        row('Milled', 'cards_milled'),
        row('Exiled', 'cards_exiled'),
        row('Library left at the end', 'library_remaining'),
      ],
    },
    {
      title: 'Scry',
      rows: [row('Scried', 'scries'), row('Cards scried', 'scry_cards'), row('Scried Top', 'scry_top'), row('Scried Bottom', 'scry_bottom')],
    },
    {
      title: 'Removal',
      rows: [
        row('Removal played', 'removal_played', 'removal_drawn'),
        row('Board wipes played', 'wipes_played', 'wipes_drawn'),
        row('Creatures lost to removal', 'creatures_removed'),
        row('Non-creatures lost to removal', 'noncreatures_removed'),
      ],
    },
    {
      title: 'Bounce',
      rows: [
        row('Bounce cards played', 'bounces_played', 'bounces_drawn'),
        row('Creatures bounced to hand', 'creatures_bounced'),
        row('Non-creatures bounced to hand', 'noncreatures_bounced'),
      ],
    },
    {
      title: 'Land Destruction',
      rows: [
        row('Lands Destroyed', 'lands_lost'),
        row('Lands Successfully Replaced', 'lands_replaced'),
        row('Lands Lost To Destruction', 'lands_unreplaced'),
        row('Land Replacement Rate', 'land_replacement_pct'),
      ],
    },
    {
      title: 'Counter Magic',
      rows: [
        row('Counters played', 'counters_played', 'counters_drawn'),
        row('Counters successful', 'counters_landed'),
        row('Counters failed', 'counters_failed'),
      ],
    },
    {
      title: 'Tokens',
      rows: [row('Created', 'tokens_created'), row('Destroyed', 'tokens_destroyed'), row('Sacrificed', 'tokens_sacrificed'), row('Exiled', 'tokens_exiled')],
    },
  ];
}

/** The groups for a profile (its basis; an older server's is old). */
export function profileGroups(profile: DeckInteractionProfile | null | undefined): InteractionGroup[] {
  return interactionGroups(damageBasisOf(profile));
}

/**
 * A scried-to-top or scried-to-bottom count's share of everything scried, a
 * whole percent; null until anything has been scried. Works on per-game totals
 * and averages alike (a ratio of averages over the same games is the ratio of
 * the sums).
 */
export function scryShare(value: number | null | undefined, top: number | null | undefined, bottom: number | null | undefined): number | null {
  if (value == null) return null;
  const total = (top ?? 0) + (bottom ?? 0);
  return total > 0 ? Math.round((100 * value) / total) : null;
}

/**
 * How one cell reads: the value, and what follows it in small muted type, a
 * played count's drawn average ("2.3", printed "(2.3 drawn)") or a scry
 * row's share ("33%", printed "(33%)"). Null is a dash.
 */
export interface InteractionText {
  value: string;
  drawn: string | null;
  share: string | null;
}

/** One side's cell for a row; `withDrawn` false leaves the drawn average out (the opponent's draws are hidden). */
export function interactionText(side: DeckInteractionSide | null | undefined, item: InteractionRow, withDrawn = true): InteractionText | null {
  const value = side?.[item.key];
  if (value == null) return null;
  if (item.key === 'scry_top' || item.key === 'scry_bottom') {
    const share = scryShare(value, side?.scry_top, side?.scry_bottom);
    return { value: String(value), drawn: null, share: share === null ? null : `${share}%` };
  }
  if (item.key === 'land_replacement_pct') return { value: `${value}%`, drawn: null, share: null };
  const drawn = withDrawn && item.drawnKey ? side?.[item.drawnKey] : null;
  return { value: String(value), drawn: drawn == null ? null : String(drawn), share: null };
}

/** The one line under figures counted the old way (the page's note, the report's too). */
export function oldDamageText(profile: DeckInteractionProfile): string {
  return `Damage figures average ${profile.damage_games ?? profile.games_tracked} games counted the old way.`;
}
