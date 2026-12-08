// @vitest-environment node
/**
 * The report's own width table against the embedded font itself (fontkit,
 * which react-pdf draws with): the estimate is close, and every line the deck
 * pages draw fits the room the layout gave it, so react-pdf never breaks a
 * label on its own (which could leave one word on a line).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { interactionGroups } from '../../combatResources';
import { coachReportModel } from './model';
import { COMBAT_EXTRA_SIZE, COMBAT_LABEL_SIZE } from './deckPages';
import { coachDeckData, interactionProfile } from './testData';
import { labelLines, textWidth } from './textWidth';

interface Font {
  unitsPerEm: number;
  layout(text: string): { advanceWidth: number };
}
type Fontkit = { openSync(path: string): Font };
const fontFile = (weight: number) => decodeURIComponent(new URL(`../../share/pdf/fonts/inter-${weight}.woff`, import.meta.url).pathname);
const fonts = new Map<number, Font>();

beforeAll(async () => {
  // fontkit comes with @react-pdf (it draws the PDF's text); it has no types of its own.
  const name: string = 'fontkit';
  const loaded = (await import(/* @vite-ignore */ name)) as Fontkit & { default?: Fontkit };
  const fontkit = typeof loaded.openSync === 'function' ? loaded : loaded.default!;
  for (const weight of [400, 600, 700, 800]) fonts.set(weight, fontkit.openSync(fontFile(weight)));
});
/** The real width of `text` at `size` in Inter of `weight`. */
const real = (text: string, size: number, weight = 400) => {
  const font = fonts.get(weight)!;
  return (font.layout(text).advanceWidth / font.unitsPerEm) * size;
};

describe('the report’s text widths', () => {
  it('estimates within a few percent of the font', () => {
    const labels = interactionGroups('new').flatMap((group) => group.rows.map((row) => row.label));
    for (const text of [...labels, 'Hidetsugu Consumes All // Vessel of the All-Consuming', '(2.31 drawn)', 'Kodama’s Reach']) {
      expect(Math.abs(textWidth(text, 10) - real(text, 10)) / real(text, 10)).toBeLessThan(0.03);
    }
  });

  it('breaks a long label in two, never leaving one word alone when another break would not', () => {
    expect(labelLines('Damage dealt', 100, 7.2)).toEqual(['Damage dealt']);
    expect(labelLines('Damage to creatures & planeswalkers', 100, 7.2)).toEqual(['Damage to creatures', '& planeswalkers']);
    expect(labelLines('Non-creatures bounced to hand', 80, 7.2)).toEqual(['Non-creatures bounced', 'to hand']);
  });

  it('fits every Combat & Resources line in its column, both damage counts', () => {
    for (const basis of ['new', 'old'] as const) {
      const combat = coachReportModel(coachDeckData(undefined, { interaction: interactionProfile(basis) }), {
        theme: 'light',
        hideNames: true,
        include: { summary: true, losses: 'none', turnTables: false, combat: true },
        fileBase: 'x',
      }).combat!;
      for (const group of combat.columns.flat()) {
        expect(real(group.title, 7, 800) + real('You', 7, 700) + real('Opp', 7, 700)).toBeLessThan(group.labelW + group.youW + group.oppW);
        for (const row of group.rows) {
          for (const line of row.label) expect(real(line, COMBAT_LABEL_SIZE)).toBeLessThanOrEqual(group.labelW);
          if (row.label.length > 1) for (const line of row.label) expect(line.split(' ').length).toBeGreaterThan(1);
          for (const [text, width] of [
            [row.you, group.youW],
            [row.opp, group.oppW],
          ] as const) {
            if (!text) continue;
            expect(real(text.value, COMBAT_LABEL_SIZE, 600)).toBeLessThanOrEqual(width);
            if (text.drawn) expect(real(`(${text.drawn} drawn)`, COMBAT_EXTRA_SIZE)).toBeLessThanOrEqual(width);
            if (text.share) expect(real(`(${text.share})`, COMBAT_EXTRA_SIZE)).toBeLessThanOrEqual(width);
          }
        }
      }
    }
  });

  it('fits the type tiles’ words and the Draws column’s', () => {
    // A tile: a quarter of the tiles' share of the row, less its padding and border.
    const tile = ((540 - 14) * 0.54 - 6 * 3) / 4 - 16 - 1.5;
    for (const label of ['Creatures', 'Instants', 'Sorceries', 'Artifacts', 'Enchantments', 'Planeswalkers', 'Lands']) {
      expect(real(label, 7, 600)).toBeLessThanOrEqual(tile);
    }
    // The Draws column is 66 points wide.
    expect(real('Land streak', 8, 700)).toBeLessThan(66);
  });
});
