/** Every page of the games report: the theme's background, Inter, and room for the chrome. */
import { FOOTER_SPACE } from '../../coach/pdf/chrome';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { MARGIN } from '../../share/pdf/layout';
import type { ReportTheme } from '../../share/pdf/theme';

export function pageStyle(t: ReportTheme, top: number) {
  return { backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: top, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN };
}
