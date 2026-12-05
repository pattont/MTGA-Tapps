/**
 * Every game, newest first: one page per slice the model cut, each with the
 * table's head, so a row never splits and the head is on every page. Rows
 * have one line and a fixed height, which is what lets the model count them.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { CoachChrome, CoachFooter, PAGE_ONE_TOP, RUNNING_TOP } from '../../coach/pdf/chrome';
import { MANA_BG, type ReportTheme } from '../../share/pdf/theme';
import type { GameLine, GamesReportModel } from '../gamesReportModel';
import { pageStyle } from './pageStyle';
import { Title } from './SummaryPage';

const ROW_H = 13;
const HEAD_H = 15;

/** Fixed widths; your deck (and the opponent, when shown) take what is left. */
const COLS = { result: 18, date: 84, dots: 22, format: 88, opp: 36, order: 27, mull: 22, draws: 48, lands: 42, turns: 25, length: 30 };

/** The format column gives way to the opponent's name when names are shown (its game number is never cut). */
function formatW(names: boolean): number {
  return names ? COLS.format - 12 : COLS.format;
}

/** With names shown the draw column takes one word, and your deck's colours give way, to make room. */
const DRAW_SHORT: Record<GameLine['drawStatus'], string> = { flood: 'Flood', screw: 'Screw', streak: 'Streak', normal: 'Normal' };
const DRAWS_SHORT_W = 34;

/** A colour as a plain disc in its mana colour: light to draw a thousand times over. */
function Dots({ t, colors, width, size = 5.2 }: { t: ReportTheme; colors: string; width: number; size?: number }) {
  return (
    <View style={{ width, flexDirection: 'row' }}>
      {[...colors].map((color, index) => (
        <View
          key={`${color}${index}`}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            marginLeft: index ? 1 : 0,
            backgroundColor: MANA_BG[color.toLowerCase()] ?? MANA_BG.c,
            borderWidth: 0.4,
            borderColor: t.faint,
          }}
        />
      ))}
    </View>
  );
}

function Head({ t, names }: { t: ReportTheme; names: boolean }) {
  const cell = { fontSize: 6.6, fontWeight: 700, color: t.muted, letterSpacing: 0.2 } as const;
  const right = { textAlign: 'right', paddingRight: 6 } as const;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        height: HEAD_H,
        backgroundColor: t.surface,
        borderBottomWidth: 0.75,
        borderBottomColor: t.border,
        borderTopLeftRadius: 4,
        borderTopRightRadius: 4,
        paddingHorizontal: 5,
      }}
    >
      <Text style={{ ...cell, width: COLS.result }} />
      <Text style={{ ...cell, width: COLS.date }}>Date</Text>
      {names ? null : <Text style={{ ...cell, width: COLS.dots }} />}
      <Text style={{ ...cell, flex: names ? 1 : 1.25, marginRight: 6 }}>Your deck</Text>
      <Text style={{ ...cell, width: formatW(names) }}>Format</Text>
      <Text style={{ ...cell, width: COLS.opp }}>Opp.</Text>
      {names ? <Text style={{ ...cell, flex: 1.1, marginRight: 6 }}>Opponent</Text> : null}
      <Text style={{ ...cell, width: COLS.order }}>Order</Text>
      <Text style={{ ...cell, width: COLS.mull, ...right }}>Mull.</Text>
      <Text style={{ ...cell, width: names ? DRAWS_SHORT_W : COLS.draws }}>Draws</Text>
      <Text style={{ ...cell, width: COLS.lands, ...right }}>Lands</Text>
      <Text style={{ ...cell, width: COLS.turns, ...right }}>Turns</Text>
      <Text style={{ ...cell, width: COLS.length, ...right, paddingRight: 0 }}>Time</Text>
    </View>
  );
}

function ResultMark({ t, result }: { t: ReportTheme; result: GameLine['result'] }) {
  const tone =
    result === 'W'
      ? { color: t.success, backgroundColor: t.successBg, borderColor: t.successBorder }
      : result === 'L'
        ? { color: t.danger, backgroundColor: t.dangerBg, borderColor: t.dangerBorder }
        : { color: t.muted, backgroundColor: t.surface, borderColor: t.border };
  return (
    <Text
        style={{
          width: 12,
          marginRight: COLS.result - 12,
          height: 10,
          paddingTop: 1.3,
          fontSize: 6.8,
          fontWeight: 800,
          textAlign: 'center',
          borderWidth: 0.6,
          borderRadius: 2.5,
          ...tone,
        }}
      >
        {result}
      </Text>
  );
}

function drawColor(t: ReportTheme, status: GameLine['drawStatus']): string {
  if (status === 'flood') return t.you;
  if (status === 'screw') return t.opp;
  if (status === 'streak') return t.accent;
  return t.faint;
}

function Row({ t, line, names, shade }: { t: ReportTheme; line: GameLine; names: boolean; shade: boolean }) {
  const cell = { fontSize: 7.3, color: t.text, maxLines: 1, textOverflow: 'ellipsis' } as const;
  const right = { textAlign: 'right', paddingRight: 6 } as const;
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        height: ROW_H,
        paddingHorizontal: 5,
        borderBottomWidth: 0.5,
        borderBottomColor: t.rowLine,
        backgroundColor: shade ? t.surface : undefined,
      }}
    >
      <ResultMark t={t} result={line.result} />
      <View style={{ width: COLS.date - 4, marginRight: 4, overflow: 'hidden' }}>
        <Text style={cell}>
          {line.date}
          <Text style={{ color: t.subtle }}>{line.time ? ` ${line.time}` : ''}</Text>
        </Text>
      </View>
      {names ? null : <Dots t={t} colors={line.deckColors} width={COLS.dots} />}
      <View style={{ flex: names ? 1 : 1.25, overflow: 'hidden', marginRight: 6 }}>
        <Text style={{ ...cell, fontWeight: 600 }}>{line.deck}</Text>
      </View>
      <View style={{ width: formatW(names) - 5, marginRight: 5, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' }}>
        <View style={{ flex: 1, overflow: 'hidden' }}>
          <Text style={{ ...cell, color: t.muted }}>{line.format}</Text>
        </View>
        {line.gameNumber ? <Text style={{ ...cell, width: 14, marginLeft: 3, fontWeight: 700, color: t.text }}>{line.gameNumber}</Text> : null}
      </View>
      {line.oppColors ? (
        <Dots t={t} colors={line.oppColors} width={COLS.opp} />
      ) : (
        <Text style={{ ...cell, width: COLS.opp, color: t.faint }}>–</Text>
      )}
      {names ? (
        <View style={{ flex: 1.1, overflow: 'hidden', marginRight: 6 }}>
          <Text style={cell}>{line.opponent ?? '–'}</Text>
        </View>
      ) : null}
      <Text style={{ ...cell, width: COLS.order, fontWeight: 700, color: line.order === 'Play' ? t.onPlay : line.order === 'Draw' ? t.onDraw : t.faint }}>
        {line.order ?? '–'}
      </Text>
      <Text style={{ ...cell, width: COLS.mull, ...right }}>{line.mulligans}</Text>
      <Text
        style={{ ...cell, width: names ? DRAWS_SHORT_W : COLS.draws, fontWeight: line.drawStatus === 'normal' ? 400 : 700, color: drawColor(t, line.drawStatus) }}
      >
        {names ? DRAW_SHORT[line.drawStatus] : line.draws}
      </Text>
      <Text style={{ ...cell, width: COLS.lands, ...right }}>{line.lands}</Text>
      <Text style={{ ...cell, width: COLS.turns, ...right }}>{line.turns}</Text>
      <Text style={{ ...cell, width: COLS.length, ...right, paddingRight: 0 }}>{line.length}</Text>
    </View>
  );
}

export function GameListPages({ t, m }: { t: ReportTheme; m: GamesReportModel }) {
  const names = m.namesShown;
  const total = m.gameCount.toLocaleString('en-US');
  return (
    <>
      {m.pages.map((lines, index) => {
        const first = index === 0;
        const titled = first && m.listTitled;
        return (
          <Page key={index} size="LETTER" style={pageStyle(t, titled ? PAGE_ONE_TOP : RUNNING_TOP)}>
            {titled ? (
              <View style={{ marginBottom: 12 }}>
                <Title t={t} m={m} />
              </View>
            ) : null}
            {first ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>Every game</Text>
                <Text style={{ fontSize: 8, color: t.muted }}>{`${total} ${m.gameCount === 1 ? 'game' : 'games'} · newest first`}</Text>
              </View>
            ) : null}
            <View style={{ borderWidth: 0.75, borderColor: t.border, borderRadius: 4 }}>
              <Head t={t} names={names} />
              {lines.map((line, row) => (
                <Row key={line.key} t={t} line={line} names={names} shade={row % 2 === 1} />
              ))}
            </View>
            {titled ? <CoachFooter t={t} m={m} /> : <CoachChrome t={t} m={{ ...m, deckTitle: m.heading, deckColors: m.headingColors }} label="GAMES REPORT" />}
          </Page>
        );
      })}
    </>
  );
}
