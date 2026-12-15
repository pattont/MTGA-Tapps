import { describe, expect, it } from 'vitest';
import { deckFormatLabel } from './deckFormatLabel';

describe('deckFormatLabel', () => {
  it.each([
    ['TraditionalStandard', 'Traditional Standard'],
    ['Explorer', 'Pioneer'],
    ['TraditionalExplorer', 'Traditional Pioneer'],
    ['ExplorerWithAllowList_20260825', 'Pioneer'],
    ['Pioneer', 'Pioneer'],
    ['HistoricBrawl', 'Historic Brawl'],
    ['HistoricBrawlWithAllowList_20260825', 'Historic Brawl'],
    ['Standard', 'Standard'],
    ['Historic Pauper', 'Historic Pauper'],
    ['', ''],
    [null, ''],
  ])('%s → %s', (raw, label) => expect(deckFormatLabel(raw)).toBe(label));
});
