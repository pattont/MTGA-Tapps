import { describe, expect, it } from 'vitest';
import { normalizeQuickFilterId, quickFilterPredicate, recentGameSelection } from './quickFilters';

const STANDARD_R1 = 'standard best-of-1 (ranked)';
const STANDARD_U3 = 'standard best-of-3 (unranked)';
const HISTORIC_BRAWL = 'historic brawl';
const TIMELESS_QUALIFIER = 'qualifier play in bo1 timeless';
const CONSTRUCTED_EVENT = 'constructed event';
const TRAD_SEALED = 'traditional sealed - msh';

describe('format quick filters', () => {
  it('names the recent selection without repeating standalone queue names', () => {
    expect(recentGameSelection('brawl-standard')).toBe('Standard Brawl games');
    expect(recentGameSelection('limited-quick-draft')).toBe('Quick Draft games');
    expect(recentGameSelection('events')).toBe('events');
    expect(recentGameSelection('modern-bo1')).toBe('Modern BO1 games');
  });

  it('families match their ladder queues and nothing else', () => {
    expect(quickFilterPredicate('standard')(STANDARD_R1)).toBe(true);
    expect(quickFilterPredicate('standard')(HISTORIC_BRAWL)).toBe(false);
    // Brawl queues never leak into their base format's family.
    expect(quickFilterPredicate('historic')(HISTORIC_BRAWL)).toBe(false);
    expect(quickFilterPredicate('brawl')(HISTORIC_BRAWL)).toBe(true);
    // Events don't pollute the ladder family they mention.
    expect(quickFilterPredicate('timeless')(TIMELESS_QUALIFIER)).toBe(false);
    expect(quickFilterPredicate('events')(TIMELESS_QUALIFIER)).toBe(true);
    expect(quickFilterPredicate('events')(CONSTRUCTED_EVENT)).toBe(true);
    expect(quickFilterPredicate('standard')(CONSTRUCTED_EVENT)).toBe(false);
  });

  it('refinements narrow within the family', () => {
    expect(quickFilterPredicate('standard-bo1-ranked')(STANDARD_R1)).toBe(true);
    expect(quickFilterPredicate('standard-bo1-ranked')(STANDARD_U3)).toBe(false);
    expect(quickFilterPredicate('limited-sealed')('sealed - msh')).toBe(true);
    expect(quickFilterPredicate('limited-sealed')(TRAD_SEALED)).toBe(false);
    expect(quickFilterPredicate('limited-trad-sealed')(TRAD_SEALED)).toBe(true);
    expect(quickFilterPredicate('brawl-standard')('standard brawl')).toBe(true);
    expect(quickFilterPredicate('brawl-standard')(HISTORIC_BRAWL)).toBe(false);
    // Arena's renamed queue: plain "Brawl" is the historic one.
    expect(quickFilterPredicate('brawl-historic')('brawl')).toBe(true);
    expect(quickFilterPredicate('brawl-historic')('brawl (ranked)')).toBe(false);
    // Competitive Brawl is the tracker's "Brawl (Ranked)" label.
    expect(quickFilterPredicate('brawl-competitive')('brawl (ranked)')).toBe(true);
    expect(quickFilterPredicate('brawl-competitive')('brawl')).toBe(false);
    expect(quickFilterPredicate('brawl-competitive')('standard brawl')).toBe(false);
  });

  it('legacy bookmarked chip ids keep working', () => {
    expect(normalizeQuickFilterId('premier-draft')).toBe('limited-premier-draft');
    expect(normalizeQuickFilterId('trad-sealed')).toBe('limited-trad-sealed');
    expect(normalizeQuickFilterId('bo1')).toBe('all');
    expect(normalizeQuickFilterId('nonsense')).toBe('all');
    expect(normalizeQuickFilterId(undefined)).toBe('all');
  });
});

describe('quickFilterFormats', () => {
  const formats = [
    { raw_format: 'Ladder', format_label: 'Standard Ranked BO1' },
    { raw_format: 'Traditional_Ladder', format_label: 'Standard Ranked BO3' },
    { raw_format: 'Historic_Ladder', format_label: 'Historic Ranked BO1' },
  ];

  it('is no filter for All, and the family\'s raw formats otherwise', async () => {
    const { quickFilterFormats } = await import('./quickFilters');
    expect(quickFilterFormats('all', formats)).toBeNull();
    expect(quickFilterFormats('standard', formats)).toEqual(['Ladder', 'Traditional_Ladder']);
    expect(quickFilterFormats('historic', formats)).toEqual(['Historic_Ladder']);
  });

  it('is an empty list for a pill nothing on record belongs to', async () => {
    const { quickFilterFormats } = await import('./quickFilters');
    expect(quickFilterFormats('standard', [])).toEqual([]);
    expect(quickFilterFormats('brawl', formats)).toEqual([]);
  });
});
