/**
 * A saved game review (AI Coach) drawn for a PDF: the AI mark, the
 * verdict card, the question and its answer, one card per key moment (turn
 * chip, coloured assessment tag), the takeaways and what it could not see.
 * The game report's AI Coach page and the deck report's AI Coach pages
 * both draw a review with these, so it reads the same in
 * both. Every card keeps its content clear of its border.
 */
import type { ReactNode } from 'react';
import { Text, View } from '@react-pdf/renderer';
import { CONTENT_W } from './layout';
import { confidenceWord, toneOf, type GameReviewRow, type ReviewAssessment, type ReviewMomentRow } from './review';
import type { ReportTheme } from './theme';

/** The small "AI" pill every AI answer carries. */
export function AiMark({ t }: { t: ReportTheme }) {
  return (
    <Text
      style={{
        fontSize: 6.5,
        fontWeight: 800,
        letterSpacing: 0.6,
        color: t.ai,
        backgroundColor: t.aiTint,
        borderWidth: 0.75,
        borderColor: t.ai,
        borderRadius: 6,
        paddingHorizontal: 5,
        paddingTop: 1.5,
        paddingBottom: 1,
        marginRight: 6,
      }}
    >
      AI
    </Text>
  );
}

/** A small capital heading inside a card ("TAKE AWAY"). */
export function Kicker({ color, children, top = 0 }: { color: string; children: string; top?: number }) {
  return <Text style={{ fontSize: 6.8, fontWeight: 800, letterSpacing: 0.9, color, marginTop: top }}>{children}</Text>;
}

/** "MISTAKE" in the assessment's colour, on its tint, inside a rounded border. */
export function AssessmentTag({ t, assessment, label }: { t: ReportTheme; assessment: ReviewAssessment; label: string }) {
  const tone = toneOf(t, assessment);
  return (
    <Text
      style={{
        fontSize: 6.5,
        fontWeight: 800,
        letterSpacing: 0.6,
        color: tone.fg,
        backgroundColor: tone.bg,
        borderWidth: 0.75,
        borderColor: tone.fg,
        borderRadius: 7,
        paddingHorizontal: 6,
        paddingTop: 2,
        paddingBottom: 1.5,
      }}
    >
      {label.toUpperCase()}
    </Text>
  );
}

/** A card: a border, a radius and room inside it. */
export function Card({
  t,
  children,
  accent,
  fill,
  border,
  width,
  wrap = false,
}: {
  t: ReportTheme;
  children: ReactNode;
  accent?: string;
  fill?: string;
  border?: string;
  width?: number;
  wrap?: boolean;
}) {
  return (
    <View
      wrap={wrap}
      style={{
        width,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: 0.75,
        borderColor: border ?? t.border,
        ...(accent ? { borderLeftWidth: 3, borderLeftColor: accent } : {}),
        borderRadius: 7,
        backgroundColor: fill ?? t.surface,
      }}
    >
      {children}
    </View>
  );
}

const CONFIDENCE_SHARE: Record<string, number> = { high: 0.9, medium: 0.6, low: 0.3 };

/** The short version: the verdict, the confidence meter and the count of moments. */
export function VerdictCard({ t, row }: { t: ReportTheme; row: GameReviewRow }) {
  if (!row.verdict) return null;
  const confidence = confidenceWord(row.confidence);
  const moments = row.moments.length;
  const meta = [confidence, moments ? `${moments} key ${moments === 1 ? 'moment' : 'moments'}` : null].filter(Boolean);
  return (
    <Card t={t} accent={t.ai} fill={t.aiTint} border={t.aiBorder}>
      <Kicker color={t.ai}>THE SHORT VERSION</Kicker>
      <Text style={{ fontSize: 12, fontWeight: 700, color: t.text, lineHeight: 1.35, marginTop: 4 }}>{row.verdict}</Text>
      {meta.length ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 7 }}>
          {row.confidence ? (
            <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: t.border, marginRight: 6 }}>
              <View style={{ width: 40 * (CONFIDENCE_SHARE[row.confidence] ?? 0.3), height: 4, borderRadius: 2, backgroundColor: t.ai }} />
            </View>
          ) : null}
          <Text style={{ fontSize: 8, color: t.muted }}>{meta.join('  ·  ')}</Text>
        </View>
      ) : null}
    </Card>
  );
}

/** What the player wrote when asking (the note, sent as the question), and its answer. */
export function QuestionCard({ t, row }: { t: ReportTheme; row: GameReviewRow }) {
  if (!row.question) return null;
  const structured = row.text === null;
  return (
    <Card t={t}>
      <Kicker color={t.muted}>YOU WROTE</Kicker>
      <Text style={{ fontSize: 9.5, fontWeight: 600, color: t.text, lineHeight: 1.4, marginTop: 3 }}>{row.question}</Text>
      {structured ? (
        <>
          <View style={{ height: 0.75, backgroundColor: t.rowLine, marginVertical: 7 }} />
          <Kicker color={t.ai}>THE ANSWER</Kicker>
          <Text style={{ fontSize: 9, color: row.answer ? t.text : t.muted, lineHeight: 1.45, marginTop: 3 }}>
            {row.answer ?? 'The model did not answer the question directly; see the moments below.'}
          </Text>
        </>
      ) : null}
    </Card>
  );
}

/** One key moment: the turn chip, the title with its tag, what happened and what to try. */
export function MomentCard({ t, moment, index }: { t: ReportTheme; moment: ReviewMomentRow; index: number }) {
  const tone = toneOf(t, moment.assessment);
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: 0.75,
        borderColor: t.border,
        borderLeftWidth: 3,
        borderLeftColor: tone.fg,
        borderRadius: 7,
        backgroundColor: t.panel,
      }}
    >
      <View style={{ width: 46, alignItems: 'center' }}>
        <View
          style={{
            width: 38,
            height: 30,
            borderRadius: 7,
            borderWidth: 0.75,
            borderColor: t.border,
            backgroundColor: t.surface,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ fontSize: 11.5, fontWeight: 800, color: t.text }}>{`T${moment.turn}`}</Text>
        </View>
        {moment.owner ? (
          <Text style={{ fontSize: 6.5, color: t.subtle, marginTop: 3, textAlign: 'center' }}>
            {moment.owner === 'you' ? 'your turn' : 'their turn'}
          </Text>
        ) : null}
      </View>
      <View style={{ flexGrow: 1, flexBasis: 0, marginLeft: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
          <Text style={{ flexGrow: 1, flexBasis: 0, fontSize: 10, fontWeight: 700, color: t.text, lineHeight: 1.3, paddingRight: 8 }}>
            <Text style={{ color: t.subtle }}>{`${index + 1}.  `}</Text>
            {moment.title}
          </Text>
          <AssessmentTag t={t} assessment={moment.assessment} label={moment.tag} />
        </View>
        {moment.whatHappened ? (
          <Text style={{ fontSize: 9, color: t.text, lineHeight: 1.45, marginTop: 4 }}>{moment.whatHappened}</Text>
        ) : null}
        {moment.advice ? (
          <View style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 0.75, borderTopColor: t.rowLine }}>
            <Text style={{ fontSize: 9, color: t.muted, lineHeight: 1.45 }}>
              <Text style={{ fontWeight: 700, color: tone.fg }}>Try: </Text>
              {moment.advice}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The moments, one card each, a little apart. */
export function Moments({ t, row }: { t: ReportTheme; row: GameReviewRow }) {
  return (
    <View style={{ gap: 7 }}>
      {row.moments.map((moment, index) => (
        <MomentCard key={`${moment.turn}-${index}`} t={t} moment={moment} index={index} />
      ))}
    </View>
  );
}

/** The takeaways as a numbered list. */
export function TakeawaysCard({ t, items, width }: { t: ReportTheme; items: string[]; width?: number }) {
  if (!items.length) return null;
  return (
    <Card t={t} width={width}>
      <Kicker color={t.muted}>TAKE AWAY</Kicker>
      {items.map((item, index) => (
        <View key={index} style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 6 }}>
          <View
            style={{
              width: 15,
              height: 15,
              borderRadius: 7.5,
              borderWidth: 0.75,
              borderColor: t.aiBorder,
              backgroundColor: t.aiTint,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ fontSize: 7.5, fontWeight: 800, color: t.ai }}>{String(index + 1)}</Text>
          </View>
          <Text style={{ flexGrow: 1, flexBasis: 0, marginLeft: 7, fontSize: 9, color: t.text, lineHeight: 1.4, paddingTop: 1 }}>{item}</Text>
        </View>
      ))}
    </Card>
  );
}

/** What it could not see: the model's own words, the standing limits, and what the checks left out. */
export function LimitsCard({ t, row, standing, width }: { t: ReportTheme; row: GameReviewRow; standing: string; width?: number }) {
  return (
    <Card t={t} width={width}>
      <Kicker color={t.muted}>WHAT IT COULD NOT SEE</Kicker>
      {row.limits ? <Text style={{ fontSize: 9, color: t.text, lineHeight: 1.4, marginTop: 5 }}>{row.limits}</Text> : null}
      <Text style={{ fontSize: 8.5, color: t.muted, lineHeight: 1.4, marginTop: 5 }}>{standing}</Text>
      {row.dropped.length ? (
        <Text style={{ fontSize: 8, color: t.subtle, lineHeight: 1.4, marginTop: 5 }}>
          <Text style={{ fontWeight: 700 }}>Left out of this answer: </Text>
          {`${row.dropped.join('; ')}.`}
        </Text>
      ) : null}
    </Card>
  );
}

/** Takeaways and limits side by side; limits alone across the page when there are no takeaways. */
export function TakeawaysAndLimits({ t, row, standing }: { t: ReportTheme; row: GameReviewRow; standing: string }) {
  const gap = 10;
  const half = (CONTENT_W - gap) / 2;
  if (!row.takeaways.length) return <LimitsCard t={t} row={row} standing={standing} />;
  return (
    <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'stretch' }}>
      <TakeawaysCard t={t} items={row.takeaways} width={half} />
      <LimitsCard t={t} row={row} standing={standing} width={half} />
    </View>
  );
}

/**
 * A reply that was not in the asked format, as written. It may run onto the
 * next page: the space at the top of the box repeats there, and the space at
 * the bottom belongs to the last paragraph (as the report's notes do).
 */
export function PlainAnswer({ t, paragraphs }: { t: ReportTheme; paragraphs: string[] }) {
  return (
    <View
      style={{
        paddingHorizontal: 12,
        borderWidth: 0.75,
        borderColor: t.aiBorder,
        borderLeftWidth: 3,
        borderLeftColor: t.ai,
        borderRadius: 7,
        backgroundColor: t.aiTint,
      }}
    >
      <View fixed style={{ height: 11 }} />
      <Kicker color={t.ai}>THE ANSWER, AS WRITTEN</Kicker>
      {paragraphs.map((paragraph, index) => (
        <Text
          key={index}
          orphans={2}
          widows={2}
          style={{
            fontSize: 9.5,
            lineHeight: 1.5,
            color: t.text,
            marginTop: 5,
            paddingBottom: index === paragraphs.length - 1 ? 11 : 0,
          }}
        >
          {paragraph}
        </Text>
      ))}
    </View>
  );
}
