/**
 * The saved second opinions: page 1's teaser (the newest), and the pages that
 * print each one in full: the deck's losses review first, then each game's.
 * Every one is marked AI and says what it is an opinion from (the game log,
 * or game summaries), with its model and date.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { MARGIN } from '../../share/pdf/layout';
import type { ReportTheme } from '../../share/pdf/theme';
import { CoachChrome, FOOTER_SPACE, RUNNING_TOP } from './chrome';
import type { CoachLossesReviewRow, CoachReportModel, CoachReviewRow } from './model';

const OPINION_NOTE =
  "An opinion written from the game log, not a ruling: it cannot see the opponent's hand, the library or the player's reasons, and it can misread a card.";
const OPINION_NOTE_WITH_LOSSES =
  "Opinions written from the game logs (the losses review from a short summary of each loss), not rulings: they cannot see the opponent's hand, the library or the player's reasons, and they can misread a card.";

export function AiMark({ t }: { t: ReportTheme }) {
  return (
    <Text
      style={{
        fontSize: 6.5,
        fontWeight: 800,
        letterSpacing: 0.6,
        color: t.you,
        borderWidth: 0.75,
        borderColor: t.you,
        borderRadius: 6,
        paddingHorizontal: 4,
        paddingVertical: 1,
        marginRight: 5,
      }}
    >
      AI
    </Text>
  );
}

function Heading({ t, row }: { t: ReportTheme; row: Pick<CoachReviewRow, 'heading' | 'label'> }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
      <AiMark t={t} />
      <Text style={{ fontSize: 9, fontWeight: 700, color: t.text, marginRight: 6 }}>{row.heading}</Text>
      <Text style={{ fontSize: 7.5, color: t.subtle }}>{row.label}</Text>
    </View>
  );
}

/** Page 1: the newest saved second opinion (else the losses review), cut short, with where the rest are. */
export function ReviewTeaser({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const losses = m.lossesReview;
  const row = m.reviewTeaser ?? (losses ? { heading: losses.heading, label: losses.label } : null);
  if (!row) return null;
  const lead = m.reviewTeaser ? (m.reviewTeaser.verdict ?? m.reviewTeaser.text ?? '') : (losses?.summary ?? losses?.text ?? '');
  const count = m.reviews.length + (losses ? 1 : 0);
  return (
    <View
      wrap={false}
      style={{ borderWidth: 0.75, borderColor: t.border, borderLeftWidth: 2.5, borderLeftColor: t.you, borderRadius: 5, backgroundColor: t.youTint, paddingVertical: 6, paddingHorizontal: 8 }}
    >
      <Heading t={t} row={row} />
      <Text style={{ fontSize: 9, color: t.text, lineHeight: 1.4, marginTop: 3, maxLines: 3, textOverflow: 'ellipsis' }}>{lead}</Text>
      <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 2 }}>
        {count > 1 ? `${count} second opinions in full after the losses.` : 'In full after the losses.'}
      </Text>
    </View>
  );
}

function Review({ t, row }: { t: ReportTheme; row: CoachReviewRow }) {
  return (
    <View style={{ borderTopWidth: 0.75, borderTopColor: t.border, paddingTop: 8, marginBottom: 12 }}>
      <View wrap={false} minPresenceAhead={60}>
        <Heading t={t} row={row} />
        {row.question ? (
          <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 3 }}>
            <Text style={{ fontWeight: 700 }}>Asked: </Text>
            {row.question}
          </Text>
        ) : null}
        {row.verdict ? <Text style={{ fontSize: 10, fontWeight: 600, color: t.text, lineHeight: 1.4, marginTop: 4 }}>{row.verdict}</Text> : null}
        {row.answer ? <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.4, marginTop: 3 }}>{row.answer}</Text> : null}
      </View>
      {row.text ? <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.45, marginTop: 4 }}>{row.text}</Text> : null}
      {row.moments.map((moment, index) => (
        <View key={index} wrap={false} style={{ flexDirection: 'row', marginTop: 5 }}>
          <Text style={{ width: 26, fontSize: 8.5, fontWeight: 800, color: t.text }}>{moment.turn}</Text>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.text }}>
              {moment.title}
              <Text style={{ fontSize: 7, fontWeight: 800, color: moment.assessment === 'Mistake' ? t.danger : moment.assessment === 'Good' ? t.success : t.muted }}>
                {`  ${moment.assessment.toUpperCase()}`}
              </Text>
            </Text>
            <Text style={{ fontSize: 8.5, color: t.muted, lineHeight: 1.4 }}>{moment.text}</Text>
          </View>
        </View>
      ))}
      {row.takeaways.length ? (
        <View wrap={false} style={{ marginTop: 6 }}>
          <Text style={{ fontSize: 7, fontWeight: 800, letterSpacing: 0.8, color: t.muted }}>TAKE AWAY</Text>
          {row.takeaways.map((item, index) => (
            <Text key={index} style={{ fontSize: 8.5, color: t.text, lineHeight: 1.4, marginTop: 1.5 }}>{`${index + 1}. ${item}`}</Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Small({ t, children }: { t: ReportTheme; children: string }) {
  return <Text style={{ fontSize: 7, fontWeight: 800, letterSpacing: 0.8, color: t.muted }}>{children}</Text>;
}

/** The deck's losses review: its short version, the patterns with their games, luck, next steps and the key to the letters. */
function LossesReview({ t, row }: { t: ReportTheme; row: CoachLossesReviewRow }) {
  return (
    <View style={{ borderTopWidth: 0.75, borderTopColor: t.border, paddingTop: 8, marginBottom: 12 }}>
      <View wrap={false} minPresenceAhead={60}>
        <Heading t={t} row={row} />
        {row.summary ? <Text style={{ fontSize: 10, fontWeight: 600, color: t.text, lineHeight: 1.4, marginTop: 4 }}>{row.summary}</Text> : null}
      </View>
      {row.text ? <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.45, marginTop: 4 }}>{row.text}</Text> : null}
      {row.patterns.map((pattern, index) => (
        <View key={index} wrap={false} style={{ flexDirection: 'row', marginTop: 5 }}>
          <Text style={{ width: 54, fontSize: 8.5, fontWeight: 800, color: t.text }}>{pattern.games || '–'}</Text>
          <View style={{ flexGrow: 1, flexBasis: 0 }}>
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.text }}>
              {pattern.title}
              {pattern.kind ? (
                <Text style={{ fontSize: 7, fontWeight: 800, color: t.muted }}>{`  ${pattern.kind.toUpperCase()}`}</Text>
              ) : null}
            </Text>
            <Text style={{ fontSize: 8.5, color: t.muted, lineHeight: 1.4 }}>{pattern.text}</Text>
          </View>
        </View>
      ))}
      {row.luck ? (
        <View wrap={false} style={{ marginTop: 6 }}>
          <Small t={t}>LUCK · DRAWS AND MANA</Small>
          <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.4, marginTop: 1.5 }}>{row.luck}</Text>
        </View>
      ) : null}
      {row.nextSteps.length ? (
        <View wrap={false} style={{ marginTop: 6 }}>
          <Small t={t}>NEXT STEPS</Small>
          {row.nextSteps.map((item, index) => (
            <Text key={index} style={{ fontSize: 8.5, color: t.text, lineHeight: 1.4, marginTop: 1.5 }}>{`${index + 1}. ${item}`}</Text>
          ))}
        </View>
      ) : null}
      {row.key.length ? (
        <View wrap={false} style={{ marginTop: 6 }}>
          <Small t={t}>THE LOSSES IT READ</Small>
          {row.key.map((item) => (
            <Text key={item.letter} style={{ fontSize: 7.5, color: t.muted, lineHeight: 1.35 }}>
              <Text style={{ fontWeight: 800, color: t.text }}>{`${item.letter}  `}</Text>
              {item.text}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Every saved second opinion in full, on pages of their own: the losses review, then the games' newest first. */
export function CoachReviews({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const count = m.reviews.length + (m.lossesReview ? 1 : 0);
  if (!count) return null;
  return (
    <Page
      size="LETTER"
      style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: RUNNING_TOP, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 4 }}>
        <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>Second opinions</Text>
        <Text style={{ fontSize: 8, color: t.muted }}>{`${count} saved · newest first`}</Text>
      </View>
      <Text style={{ fontSize: 7.5, color: t.subtle, marginBottom: 10 }}>
        {m.lossesReview ? OPINION_NOTE_WITH_LOSSES : OPINION_NOTE}
      </Text>
      {m.lossesReview ? <LossesReview t={t} row={m.lossesReview} /> : null}
      {m.reviews.map((row) => (
        <Review key={row.gameId} t={t} row={row} />
      ))}
      <CoachChrome t={t} m={m} />
    </Page>
  );
}
