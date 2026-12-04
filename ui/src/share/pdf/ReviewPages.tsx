/**
 * The game report's AI Coach page(s), after page 1 and before the turn
 * by turn: the game's newest saved review, marked AI, with its model and date.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from './fonts';
import { MARGIN, PAGE_BOTTOM, PAGE_TOP } from './layout';
import type { ReportModel } from './model';
import { Footer, Header, SectionHead } from './parts';
import { OPINION_NOTE, STANDING_LIMITS, type GameReviewRow } from './review';
import { AiMark, LimitsCard, Moments, PlainAnswer, QuestionCard, TakeawaysAndLimits, VerdictCard } from './reviewParts';
import type { ReportTheme } from './theme';

function Body({ t, row }: { t: ReportTheme; row: GameReviewRow }) {
  if (row.text !== null) {
    return (
      <View style={{ gap: 10 }}>
        <QuestionCard t={t} row={row} />
        <PlainAnswer t={t} paragraphs={row.text} />
        <LimitsCard t={t} row={row} standing={STANDING_LIMITS} />
      </View>
    );
  }
  const moments = row.moments.length;
  return (
    <View style={{ gap: 10 }}>
      <VerdictCard t={t} row={row} />
      <QuestionCard t={t} row={row} />
      <View>
        <SectionHead t={t} title="Key Moments" right={moments ? `${moments} ${moments === 1 ? 'moment' : 'moments'}, in turn order` : null} />
        {moments ? (
          <Moments t={t} row={row} />
        ) : (
          <Text style={{ fontSize: 9, color: t.muted }}>The model named no turning moments it could back with this game.</Text>
        )}
      </View>
      <TakeawaysAndLimits t={t} row={row} standing={STANDING_LIMITS} />
    </View>
  );
}

export function ReviewPages({
  t,
  m,
  heading = 'AI Coach',
  label,
}: {
  t: ReportTheme;
  m: ReportModel;
  /** The page's title ("Game 2 · AI Coach" in a whole match's file). */
  heading?: string;
  /** The header's label; "GAME REPORT" when left out. */
  label?: string;
}) {
  const row = m.review;
  if (!row) return null;
  return (
    <Page size="LETTER" style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: PAGE_TOP, paddingBottom: PAGE_BOTTOM, paddingHorizontal: MARGIN }}>
      <View fixed style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 9 }}>
        <Text
          style={{ fontSize: 16.5, fontWeight: 800, color: t.text, letterSpacing: -0.3 }}
          render={({ subPageNumber }) => (subPageNumber > 1 ? `${heading}, continued` : heading)}
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: -3, marginBottom: 3 }}>
        <AiMark t={t} />
        <Text style={{ fontSize: 8.5, fontWeight: 600, color: t.muted }}>{row.label}</Text>
      </View>
      <Text style={{ fontSize: 7.5, color: t.subtle, lineHeight: 1.35, marginBottom: 11 }}>{OPINION_NOTE}</Text>
      <Body t={t} row={row} />
      <Footer t={t} />
      <Header t={t} dateText={m.dateText} label={label} />
    </Page>
  );
}
