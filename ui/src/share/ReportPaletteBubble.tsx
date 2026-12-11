/**
 * "What Colorblind changes" for a report dialog, under its Colors choice:
 * the PDF's own colors for the look chosen (Light or Dark), on that look's
 * page color, so the bubble reads like a corner of the report.
 */
import type { CSSProperties } from 'react';
import { PaletteBubble, PaletteChange, Swatch } from '../components/PaletteBubble';
import { reportTheme, type ReportThemeName } from './pdf/theme';

export function ReportPaletteBubble({ look }: { look: ReportThemeName }) {
  const standard = reportTheme(look, 'standard');
  const colorblind = reportTheme(look, 'colorblind');
  const style = {
    '--palette-bg': standard.bg,
    '--palette-border': standard.border,
    '--palette-text': standard.text,
    '--palette-muted': standard.muted,
    '--palette-subtle': standard.subtle,
  } as CSSProperties;
  return (
    <PaletteBubble className="palette-changes-report" spoken="wins turn from green to blue, losses stay red." style={style}>
      <PaletteChange>
        Wins <Swatch color={standard.success} /> <b>→</b> <Swatch color={colorblind.success} />
      </PaletteChange>
      <PaletteChange>
        Losses stay red <Swatch color={standard.danger} />
      </PaletteChange>
    </PaletteBubble>
  );
}
