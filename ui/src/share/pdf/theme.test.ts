import { describe, expect, it } from 'vitest';
import { THEMES, reportTheme, type ReportTheme } from './theme';

/** The dashboard's `--win-colorblind` (styles.css), per theme. */
const WIN_BLUE = { light: '#1259c3', dark: '#6db3ff' } as const;

/** The fields of two themes that differ. */
function changed(a: ReportTheme, b: ReportTheme): string[] {
  return (Object.keys(a) as Array<keyof ReportTheme>).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort();
}

describe('reportTheme', () => {
  for (const name of ['light', 'dark'] as const) {
    it(`keeps orange for Mana Screw in both ${name} palettes`, () => {
      const orange = name === 'dark' ? '#f5a052' : '#a34700';
      expect(reportTheme(name).drawScrew).toBe(orange);
      expect(reportTheme(name, 'colorblind').drawScrew).toBe(orange);
    });

    it(`is THEMES.${name} itself for standard, and by default`, () => {
      expect(reportTheme(name, 'standard')).toBe(THEMES[name]);
      expect(reportTheme(name)).toBe(THEMES[name]);
    });

    it(`shows ${name} wins in the dashboard's colorblind blue and changes nothing else that means something`, () => {
      const t = reportTheme(name, 'colorblind');
      expect(t).not.toBe(THEMES[name]);
      // The win colour, its tint and edge; and "unlucky", the draw blue the win blue would match.
      expect(changed(THEMES[name], t)).toEqual(['chartYou', 'successBg', 'successBorder', 'success', 'unlucky', 'unluckyBg'].sort());
      expect(t.success).toBe(WIN_BLUE[name]);
      // Unlucky turns the theme's neutral grey, as the dashboard's AI Coach tag does.
      expect(t.unlucky).toBe(THEMES[name].muted);
      // Losses stay red; play and draw, the AI and the Draw Status words keep their colours.
      for (const key of ['danger', 'dangerBg', 'dangerBorder', 'onPlay', 'onDraw', 'ai', 'drawFlood', 'chartOpp'] as const) {
        expect(t[key]).toBe(THEMES[name][key]);
      }
      // THEMES itself is never changed.
      expect(THEMES[name].success).not.toBe(WIN_BLUE[name]);
    });
  }

  it('mixes the blue tint and edge as the green ones are mixed', () => {
    // Light: 7% and 50% of the colour over white; dark: 17% and 55% of it over black.
    expect(reportTheme('light', 'colorblind')).toMatchObject({ successBg: '#eef3fb', successBorder: '#88ace1' });
    expect(reportTheme('dark', 'colorblind')).toMatchObject({ successBg: '#121e2b', successBorder: '#3c628c' });
  });
});
