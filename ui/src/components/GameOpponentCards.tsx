import { useMemo, useState } from 'react';
import { Layers } from 'lucide-react';
import type { GameParticipant, GameTimelineRow, OpponentVisibleCardRow } from '../api';
import { scryfallNamedUrl } from '../cardImageBatch';
import { isLandCard, opponentDeckDisplay, opponentDecklist } from '../gameDeck';
import type { CardManaInfo } from '../manaCosts';
import { useBatchedCardImage } from '../useBatchedCardImage';
import { CardLink } from './CardLink';
import { ColorPips } from './ColorPips';
import { CopyDeckButton } from './CopyDeckButton';
import { ManaCost } from './ManaCost';
import { Section } from './Section';
import { SortableTable, type Column } from './SortableTable';
import { TypeChip } from './TypeChip';
import './gameOpponentCards.css';

type Card = OpponentVisibleCardRow & { cost: CardManaInfo | null; reveals: string; returnHash: string };
const revealKinds = [
  ['drawn_count', 'drawn'],
  ['discarded_count', 'discarded'],
  ['exiled_count', 'exiled'],
  ['milled_count', 'milled'],
] as const;
function reveals(cards: OpponentVisibleCardRow[]) {
  return revealKinds
    .flatMap(([key, verb]) => {
      const count = cards.reduce((sum, card) => sum + (card[key] ?? 0), 0);
      return count > 0 ? [count + ' ' + verb] : [];
    })
    .join(' · ');
}

function firstSeen(card: Card) {
  return card.first_seen_turn == null ? '—' : 'T' + card.first_seen_turn;
}

function turns(card: Card) {
  return card.turns_played?.map((turn) => 'T' + turn).join(', ');
}

function KnownCard({ card }: { card: Card }) {
  const [failed, setFailed] = useState<string | null>(null);
  const name = card.display_name;
  const art = useBatchedCardImage(
    { name, size: 'art_crop', single: false },
    { fallback: scryfallNamedUrl(name, 'art_crop') },
  );
  return (
    <span className="known-card">
      {art && art !== failed ? (
        <img loading="lazy" alt="" src={art} onError={() => setFailed(art)} />
      ) : (
        <span className="no-art">
          <Layers size={16} aria-hidden />
        </span>
      )}
      <span>
        <CardLink cardName={name} returnHash={card.returnHash} />
        <small>
          {card.type_category} · {firstSeen(card)} {card.cost?.mana_cost && <ManaCost info={card.cost} />}
        </small>
      </span>
    </span>
  );
}

const columns: Column<Card>[] = [
  { key: 'display_name', header: 'Card', render: (card) => <KnownCard card={card} /> },
  {
    key: 'cost',
    header: 'Mana',
    render: (card) => <ManaCost info={card.cost} />,
    sortValue: (card) => card.cost?.cmc,
  },
  { key: 'type_category', header: 'Type', render: (card) => <TypeChip type={card.type_category} compact /> },
  {
    key: 'first_seen_turn',
    header: 'First seen',
    center: true,
    render: firstSeen,
    sortValue: (card) => card.first_seen_turn ?? Infinity,
  },
  {
    key: 'played_count',
    header: 'Plays',
    center: true,
    render: (card) =>
      card.played_count ? (
        <>
          {card.played_count}
          <span className="compact-times">{turns(card)}</span>
        </>
      ) : (
        '—'
      ),
  },
  {
    key: 'turns_played',
    header: 'Turns played',
    sortValue: (card) => card.turns_played?.[0] ?? Infinity,
    render: (card) => turns(card) || '—',
  },
  {
    key: 'reveals',
    header: 'Other reveals',
    render: (card) =>
      card.reveals ? <span className={card.played_count ? '' : 'reveal-only'}>{card.reveals}</span> : '—',
  },
];

const filters = ['All', 'Played', 'Revealed only'] as const;
interface Props {
  cards: OpponentVisibleCardRow[];
  timeline: GameTimelineRow[];
  opponent: GameParticipant;
  mana: Map<string, CardManaInfo | null>;
  returnHash: string;
}
export function GameOpponentCards({ cards, timeline, opponent, mana, returnHash }: Props) {
  const [filter, setFilter] = useState<(typeof filters)[number]>('All');
  const [hideLands, setHideLands] = useState(false);
  const { colors, label } = opponentDeckDisplay(opponent);
  const decklist = useMemo(
    () => opponentDecklist(cards, opponent.commanders, timeline),
    [cards, opponent.commanders, timeline],
  );
  const observed = cards
    .map((card) => ({
      ...card,
      returnHash,
      cost: mana.get(card.display_name) ?? null,
      reveals: reveals([card]),
    }))
    .filter((card) => card.played_count > 0 || card.reveals);
  const eligible = observed.filter((card) => !hideLands || !isLandCard(card));
  const groups = {
    All: eligible,
    Played: eligible.filter((card) => card.played_count > 0),
    'Revealed only': eligible.filter((card) => !card.played_count),
  };
  const visible = groups[filter];
  const onlyReveals = filter === 'Revealed only';
  const copyButton = (
    <CopyDeckButton
      text={decklist}
      label="Copy Opponent Decklist"
      title={
        decklist
          ? 'Copy all cards seen this game in Arena format, including filtered cards. Quantities are estimates.'
          : 'No known opponent cards to copy'
      }
    />
  );
  return (
    <Section id="game-opponent-cards" title="Opponent Deck">
      {observed.length === 0 ? (
        <div className="opponent-toolbar">
          <span className="opponent-archetype">
            {decklist ? 'No plays or zone changes recorded for these cards.' : 'No opponent cards seen in this game.'}
          </span>
          {copyButton}
        </div>
      ) : (
        <>
          <div className="opponent-toolbar">
            <div className="opponent-archetype">
              <ColorPips colors={colors} size={17} />
              <b>{label ?? opponent.matchup_name ?? 'Unknown'}</b>
              <span>·</span>
              {observed.length} distinct {observed.length === 1 ? 'card' : 'cards'} seen
            </div>
            <div className="opponent-filters">
              <label>
                <input type="checkbox" checked={hideLands} onChange={(e) => setHideLands(e.target.checked)} />{' '}
                Hide lands
              </label>
              <div className="opponent-switch" role="group" aria-label="Opponent card filter">
                {filters.map((name) => (
                  <button
                    type="button"
                    aria-pressed={filter === name}
                    key={name}
                    onClick={() => setFilter(name)}
                  >
                    {name} <b>{groups[name].length}</b>
                  </button>
                ))}
              </div>
              {copyButton}
            </div>
          </div>
          <SortableTable
            caption="Observed opponent cards"
            columns={columns}
            rows={visible}
            getRowKey={(row) => row.display_name}
            initialSort={{ key: 'first_seen_turn', direction: 'asc' }}
            emptyMessage="No cards match these filters."
            footerCells={{
              display_name: onlyReveals ? 'Total reveals' : 'Total plays',
              played_count: onlyReveals ? null : visible.reduce((sum, card) => sum + card.played_count, 0),
              reveals: reveals(visible),
            }}
          />
        </>
      )}
    </Section>
  );
}
