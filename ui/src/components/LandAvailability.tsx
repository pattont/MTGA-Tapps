import type { DeckExport, DeckLandProfile, LandSplit, ManaReadinessRow } from '../api';
import { ManaReadinessTable } from './ManaReadinessTable';
import { ManaOdds } from './ManaOdds';
import { Section } from './Section';
import './landAvailability.css';

function games(count: number) {
  return `${count.toLocaleString()} ${count === 1 ? 'game' : 'games'}`;
}

function LandDistribution({ profile, total }: { profile: LandSplit; total: number }) {
  const parts = [
    { label: 'Normal', tone: 'normal', count: profile.normal_games },
    { label: 'Flood', tone: 'flood', count: profile.flood_games },
    { label: 'Mana screw', tone: 'screw', count: profile.screw_games },
  ];
  return (
    <section className="land-distribution" aria-label="Land draw profile">
      <div className="land-legend">
        {parts.map(({ label, tone, count }) => (
          <div key={tone} className={`land-stat-${tone}`}>
            <span className="land-label">{label}</span>
            <strong>{((100 * count) / total).toFixed(1)}%</strong>
            <span>{games(count)}</span>
          </div>
        ))}
      </div>
      <div className="land-split" aria-hidden="true">
        {parts.filter(part => part.count > 0).map(({ tone, count }) => (
          <span key={tone} className={`land-stat-${tone}`} style={{ flex: count }} />
        ))}
      </div>
    </section>
  );
}

interface Props {
  deck?: DeckExport;
  profile?: DeckLandProfile | null;
  rows: ManaReadinessRow[];
}

export function LandAvailability({ deck, profile, rows }: Props) {
  // The curve includes commanders. Only cards in the library can be drawn.
  let size = 0;
  let lands = 0;
  if (deck?.available) {
    for (const card of deck.main_deck) {
      size += card.quantity;
      if (card.type_category === 'Land') lands += card.quantity;
    }
  }
  const canCompare = size >= 7 && size <= 250;
  const total = rows[0]?.games ?? 0;
  // A running older tracker can still serve a broader split after a UI rebuild.
  const split = profile?.with_turns ?? profile;
  const matches = split && split.normal_games + split.flood_games + split.screw_games === total;
  const explanation = rows.length > 0 && (
    <p>
      On time means you saw enough lands in your opening hand and draws by that Arena turn.
      Arena counts both players’ turns.{deck && ' Results cover all versions in view.'}
    </p>
  );
  return (
    <Section
      id={deck ? 'deck-lands' : 'land-drops'}
      title="Land Statistics"
      badge={
        <>
          {total > 0 && <span className="land-count">{games(total)} with turn data</span>}
          {deck && profile?.lands != null && !!profile.deck_size && (
            <span className="land-count">
              {profile.lands} lands / {profile.deck_size} cards ({Math.round(100 * profile.lands / profile.deck_size)}%)
            </span>
          )}
        </>
      }
    >
      <div className="land-availability">
        {total > 0 && split && (matches
          ? <LandDistribution profile={split} total={total} />
          : <p>Restart the updated tracker to see the draw breakdown for these games.</p>
        )}
        <div className={canCompare ? 'land-comparison' : undefined}>
          <div className="land-history">
            <div className="land-heading">
              <h4>Land Availability</h4>
            </div>
            {!canCompare && explanation}
            <ManaReadinessTable caption={deck ? 'Deck land availability' : 'Land availability on curve'} rows={rows} />
            {canCompare && explanation}
          </div>
          {canCompare && <ManaOdds key={`${size}-${lands}`} size={size} lands={lands} />}
        </div>
      </div>
    </Section>
  );
}
