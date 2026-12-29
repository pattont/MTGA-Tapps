/**
 * Every game, newest first: one page per slice the model cut, each with the
 * table's head, so a row never splits and the head is on every page. Rows
 * have one line and a fixed height, which is what lets the model count them.
 * A Best-of-3 match is a line of its own (what its games share and the
 * match's result) with its games under it, tied to it by a thin rule at the
 * left; the model keeps a match's lines on one page.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { CoachChrome, CoachFooter, PAGE_ONE_TOP, RUNNING_TOP } from '../../coach/pdf/chrome';
import { MANA_BG, type ReportTheme } from '../../share/pdf/theme';
import type { GameLine, GamesReportModel, ListLine, MatchLine } from '../gamesReportModel';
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

function ResultMark({ t, result, gap = COLS.result - 12 }: { t: ReportTheme; result: GameLine['result']; gap?: number }) {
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
          marginRight: gap,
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
  if (status === 'screw') return t.drawScrew;
  if (status === 'streak') return t.accent;
  return t.faint;
}

/** A row's box: one line of a fixed height; a group's rows share a shade and only its last has a rule under it. */
function rowStyle(t: ReportTheme, line: ListLine) {
  const ruled = line.kind === 'game' && (!line.inMatch || line.lastInMatch);
  return {
    flexDirection: 'row',
    alignItems: 'center',
    height: ROW_H,
    paddingHorizontal: 5,
    borderBottomWidth: ruled ? 0.5 : 0,
    borderBottomColor: t.rowLine,
    backgroundColor: line.shade ? t.surface : undefined,
  } as const;
}

/** The thin rule that ties a match's games to its line: down from the match's mark, ending in an elbow at its last game. */
function MatchRule({ t, last }: { t: ReportTheme; last: boolean }) {
  const x = 5 + 6;
  return (
    <>
      <View style={{ position: 'absolute', left: x, top: 0, width: 0.8, height: last ? ROW_H / 2 : ROW_H, backgroundColor: t.faint }} />
      <View style={{ position: 'absolute', left: x, top: ROW_H / 2 - 0.4, width: COLS.result - 6 + 2, height: 0.8, backgroundColor: t.faint }} />
    </>
  );
}

/** A Best-of-3 match: the date, your deck, format, their colours and name, then the match's result across the game columns. */
function MatchRow({ t, line, names }: { t: ReportTheme; line: MatchLine; names: boolean }) {
  const cell = { fontSize: 7.3, color: t.text, maxLines: 1, textOverflow: 'ellipsis' } as const;
  const resultW = COLS.order + COLS.mull + (names ? DRAWS_SHORT_W : COLS.draws) + COLS.lands + COLS.turns + COLS.length;
  const tone = line.result === 'W' ? t.success : line.result === 'L' ? t.danger : t.muted;
  return (
    <View wrap={false} style={rowStyle(t, line)}>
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
      <View style={{ width: formatW(names) - 5, marginRight: 5, overflow: 'hidden' }}>
        <Text style={{ ...cell, color: t.muted }}>{line.format}</Text>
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
      <View style={{ width: resultW, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexShrink: 1, overflow: 'hidden', paddingRight: 6 }}>
          <Text style={{ ...cell, fontWeight: 700, color: tone }}>{line.outcome}</Text>
        </View>
        {line.shown ? <Text style={{ ...cell, fontSize: 6.8, color: t.subtle, flexShrink: 0 }}>{line.shown}</Text> : null}
      </View>
    </View>
  );
}

function Row({ t, line, names }: { t: ReportTheme; line: GameLine; names: boolean }) {
  const cell = { fontSize: 7.3, color: t.text, maxLines: 1, textOverflow: 'ellipsis' } as const;
  if (line.inMatch) {
    // Under its match line: the game number and time, then what differs from game to game.
    return (
      <View wrap={false} style={rowStyle(t, line)}>
        <MatchRule t={t} last={line.lastInMatch} />
        <View style={{ width: COLS.result }} />
        <View style={{ width: COLS.date - 4, marginRight: 4, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' }}>
          <ResultMark t={t} result={line.result} gap={4} />
          <Text style={{ ...cell, fontWeight: 700, width: 13 }}>{line.gameNumber ?? ''}</Text>
          <Text style={{ ...cell, color: t.subtle, flex: 1 }}>{line.when}</Text>
        </View>
        {names ? null : <View style={{ width: COLS.dots }} />}
        <View style={{ flex: names ? 1 : 1.25, marginRight: 6 }} />
        <View style={{ width: formatW(names) }} />
        <View style={{ width: COLS.opp }} />
        {names ? <View style={{ flex: 1.1, marginRight: 6 }} /> : null}
        <GameCells t={t} line={line} names={names} />
      </View>
    );
  }
  return (
    <View wrap={false} style={rowStyle(t, line)}>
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
      <View style={{ width: formatW(names) - 5, marginRight: 5, overflow: 'hidden' }}>
        <Text style={{ ...cell, color: t.muted }}>{line.format}</Text>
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
      <GameCells t={t} line={line} names={names} />
    </View>
  );
}

/** A game's own columns: turn order, mulligans, draws, lands, turns and time. */
function GameCells({ t, line, names }: { t: ReportTheme; line: GameLine; names: boolean }) {
  const cell = { fontSize: 7.3, color: t.text, maxLines: 1, textOverflow: 'ellipsis' } as const;
  const right = { textAlign: 'right', paddingRight: 6 } as const;
  return (
    <>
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
    </>
  );
}

export function GameListPages({ t, m }: { t: ReportTheme; m: GamesReportModel }) {
  const names = m.namesShown;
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
                <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>{m.listHeading}</Text>
                <Text style={{ fontSize: 8, color: t.muted }}>{m.listRight}</Text>
              </View>
            ) : null}
            <View style={{ borderWidth: 0.75, borderColor: t.border, borderRadius: 4 }}>
              <Head t={t} names={names} />
              {lines.map((line) =>
                line.kind === 'match' ? (
                  <MatchRow key={line.key} t={t} line={line} names={names} />
                ) : (
                  <Row key={line.key} t={t} line={line} names={names} />
                ),
              )}
            </View>
            {titled ? <CoachFooter t={t} m={m} /> : <CoachChrome t={t} m={{ ...m, deckTitle: m.heading, deckColors: m.headingColors }} label="GAMES REPORT" />}
          </Page>
        );
      })}
    </>
  );
}
