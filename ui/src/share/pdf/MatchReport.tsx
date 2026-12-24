/**
 * The whole-match report: a summary page for the best-of-three match, then
 * every game's own report in game order (its page 1, its saved AI Coach
 * answer when included, its turn by turn), each headed with its game. The
 * page numbers run through the whole file.
 */
import type { ReactElement } from 'react';
import { Document, Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from './fonts';
import type { ReportImages } from './images';
import { CONTENT_W, MARGIN, PAGE_BOTTOM, PAGE_TOP, num } from './layout';
import type { MatchReportModel, MatchSummaryGame } from './matchModel';
import { PageOne } from './PageOne';
import { ColorPips, Footer, Header, SectionHead } from './parts';
import { ReviewPages } from './ReviewPages';
import { reportTheme, type ReportTheme } from './theme';
import { TurnPages } from './TurnPages';

const LABEL = 'MATCH REPORT';

function tones(t: ReportTheme, result: 'win' | 'loss' | 'draw' | null) {
  if (result === 'win') return { tone: t.success, fill: t.successBg, border: t.successBorder };
  if (result === 'loss') return { tone: t.danger, fill: t.dangerBg, border: t.dangerBorder };
  return { tone: t.muted, fill: t.surface, border: t.border };
}

function ScoreTile({ t, m }: { t: ReportTheme; m: MatchReportModel }) {
  const { tone, fill, border } = tones(t, m.result.result);
  const word = m.result.result ? `MATCH ${{ win: 'WON', loss: 'LOST', draw: 'DRAWN' }[m.result.result]}` : 'GAME SCORE';
  return (
    <View
      style={{
        width: 104,
        minHeight: 78,
        paddingHorizontal: 6,
        paddingVertical: 9,
        borderRadius: 8,
        borderWidth: 1.5,
        borderColor: border,
        backgroundColor: fill,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: 27, fontWeight: 800, color: tone, letterSpacing: -0.5, lineHeight: 1 }}>{m.result.score}</Text>
      <Text style={{ fontSize: 7.5, fontWeight: 700, letterSpacing: 0.6, color: tone, marginTop: 6 }}>{word}</Text>
    </View>
  );
}

function Title({ t, m }: { t: ReportTheme; m: MatchReportModel }) {
  const dark = t.name === 'dark';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <ScoreTile t={t} m={m} />
      <View style={{ marginLeft: 15, flex: 1 }}>
        <Text style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.8, color: t.subtle, marginBottom: 3 }}>BEST-OF-THREE MATCH</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 18.5, fontWeight: 800, color: dark ? t.accentStrong : t.text, letterSpacing: -0.3, marginRight: 6 }}>{m.myDeck}</Text>
          <ColorPips colors={m.myColors} size={12} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
          <Text style={{ fontSize: 9, fontWeight: 600, color: t.subtle, letterSpacing: 0.8, marginRight: 6 }}>VS</Text>
          <Text style={{ fontSize: 12, fontWeight: 600, color: t.text }}>{m.opponentName}</Text>
          {m.oppDeck ? (
            <>
              <Text style={{ fontSize: 12, color: t.muted, marginHorizontal: 5 }}>·</Text>
              <Text style={{ fontSize: 12, fontWeight: 600, color: t.text, marginRight: 5 }}>{m.oppDeck}</Text>
            </>
          ) : (
            <View style={{ width: 5 }} />
          )}
          <ColorPips colors={m.oppColors} size={11} />
          {m.oppDeckNote ? <Text style={{ fontSize: 9, color: t.muted, marginLeft: 6 }}>{m.oppDeckNote}</Text> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          {[m.formatText, m.lengthText].filter(Boolean).map((text, index) => (
            <View key={text} style={{ flexDirection: 'row', alignItems: 'center' }}>
              {index ? <View style={{ width: 0.75, height: 9, backgroundColor: t.border, marginHorizontal: 9 }} /> : null}
              <Text style={{ fontSize: 9.5, fontWeight: index ? 400 : 600, color: index ? t.muted : t.text }}>{text}</Text>
            </View>
          ))}
        </View>
        {m.result.note ? <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 4 }}>{m.result.note}</Text> : null}
      </View>
    </View>
  );
}

function SideBadge({ t, side }: { t: ReportTheme; side: 'play' | 'draw' }) {
  const fg = side === 'play' ? t.onPlay : t.onDraw;
  return (
    <Text
      style={{
        fontSize: 7.5,
        fontWeight: 700,
        color: fg,
        backgroundColor: side === 'play' ? t.onPlayBg : t.onDrawBg,
        borderWidth: 0.75,
        borderColor: fg,
        borderRadius: 7,
        paddingVertical: 1.5,
        paddingHorizontal: 6,
      }}
    >
      {side === 'play' ? 'On the play' : 'On the draw'}
    </Text>
  );
}

function GameCard({ t, game, width, left }: { t: ReportTheme; game: MatchSummaryGame; width: number; left: number }) {
  const { tone } = tones(t, game.result);
  const facts = [game.turns ? `${game.turns} turn${game.turns === 1 ? '' : 's'}` : null, game.minutes].filter(Boolean).join(' · ');
  return (
    <View
      wrap={false}
      style={{
        width,
        marginLeft: left,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderWidth: 0.75,
        borderColor: t.border,
        borderTopWidth: 3,
        borderTopColor: tone,
        borderRadius: 7,
        backgroundColor: t.panel,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 14 }}>
        <Text style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.8, color: t.subtle }}>GAME {game.number}</Text>
        {game.side ? <SideBadge t={t} side={game.side} /> : null}
      </View>
      <Text style={{ fontSize: 20, fontWeight: 800, color: tone, letterSpacing: -0.3, marginTop: 6, lineHeight: 1 }}>{game.word}</Text>
      {game.available ? (
        <>
          {facts ? <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 5 }}>{facts}</Text> : null}
          {game.sentence ? <Text style={{ fontSize: 9, color: t.text, marginTop: 6, lineHeight: 1.35 }}>{game.sentence}</Text> : null}
          {game.life ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 7 }}>
              <Text style={{ fontSize: 8, color: t.muted, marginRight: 5, marginBottom: 1 }}>Final life</Text>
              <Text style={{ fontSize: 11, fontWeight: 800, color: t.you }}>{num(game.life[0])}</Text>
              <Text style={{ fontSize: 11, color: t.subtle, marginHorizontal: 3 }}>–</Text>
              <Text style={{ fontSize: 11, fontWeight: 800, color: t.opp }}>{num(game.life[1])}</Text>
            </View>
          ) : null}
          {game.swaps.length ? (
            <Text style={{ fontSize: 8, color: t.muted, marginTop: 7, lineHeight: 1.4 }}>
              <Text style={{ fontWeight: 700, color: t.subtle }}>Sideboarded: </Text>
              {game.swaps.join(' · ')}
            </Text>
          ) : null}
        </>
      ) : (
        <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 6, lineHeight: 1.35 }}>Details not available: this game has no pages in this file.</Text>
      )}
    </View>
  );
}

function SummaryPage({ t, m }: { t: ReportTheme; m: MatchReportModel }) {
  const gap = 10;
  const count = Math.max(1, m.summary.length);
  const width = (CONTENT_W - gap * (count - 1)) / count;
  return (
    <Page size="LETTER" style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: PAGE_TOP, paddingBottom: PAGE_BOTTOM, paddingHorizontal: MARGIN }}>
      <Title t={t} m={m} />
      <View style={{ marginTop: 22 }}>
        <SectionHead t={t} title="Games" right="In the order played" />
        <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
          {m.summary.map((game, index) => (
            <GameCard key={game.number} t={t} game={game} width={width} left={index ? gap : 0} />
          ))}
        </View>
        <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 12, lineHeight: 1.4 }}>{m.contents}</Text>
      </View>
      <Footer t={t} />
      <Header t={t} dateText={m.dateText} label={LABEL} />
    </Page>
  );
}

export function MatchReport({ model, images }: { model: MatchReportModel; images: ReportImages }) {
  const t = reportTheme(model.theme, model.palette);
  // Pages, not fragments: the Document lays out its direct children.
  const pages: ReactElement[] = [<SummaryPage key="summary" t={t} m={model} />];
  if (model.matchReview) {
    const report = { ...model.games[0].report, review: model.matchReview };
    pages.push(<ReviewPages key="match-review" t={t} m={report} heading="Match review · AI Coach" label={LABEL} />);
  }
  for (const { number, report } of model.games) {
    const hasTurns = report.turns.length > 0;
    pages.push(<PageOne key={`${number}-1`} t={t} m={report} images={images} withEnding={!hasTurns} label={LABEL} />);
    if (report.review) pages.push(<ReviewPages key={`${number}-ai`} t={t} m={report} heading={`Game ${number} · AI Coach`} label={LABEL} />);
    if (hasTurns) {
      pages.push(
        <TurnPages
          key={`${number}-turns`}
          t={t}
          m={report}
          heading={`Game ${number} · Turn by Turn`}
          chrome={
            <>
              <Footer t={t} />
              <Header t={t} dateText={report.dateText} label={LABEL} />
            </>
          }
        />,
      );
    }
  }
  return (
    <Document title={model.title} author="Tapps Tracker" creator="Tapps Tracker" producer="Tapps Tracker" language="en">
      {pages}
    </Document>
  );
}
