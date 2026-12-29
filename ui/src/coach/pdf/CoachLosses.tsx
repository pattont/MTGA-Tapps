/**
 * The listed games (losses, wins or both): page 1's table of the newest, and
 * page 2 onward, every listed game with its notes. With both listed, each row
 * starts with a W or an L in the win / loss colour. On page 2 the listed games
 * of a Best-of-3 match sit together under one match line (the whole match's
 * result), each marked G1 / G2 / G3 behind a thin rule; page 1 tags them.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { MARGIN } from '../../share/pdf/layout';
import { ColorPips } from '../../share/pdf/parts';
import type { DrawStatus } from '../../drawStatus';
import type { ReportTheme } from '../../share/pdf/theme';
import { CoachChrome, FOOTER_SPACE, RUNNING_TOP } from './chrome';
import { GAME_COLS as COLS, ROW_PAD_X as PAD_X, type CoachGameRow, type CoachListItem, type CoachMatchLine, type CoachReportModel } from './model';
/** The rule left of a match's games, and how far its games sit in from the table's other rows. */
const RULE = 1;
const NEST = 7;

function Head({ t, flags, marks }: { t: ReportTheme; flags: boolean; marks: boolean }) {
  const cell = { fontSize: 7, fontWeight: 700, color: t.muted, letterSpacing: 0.3 } as const;
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderBottomWidth: 0.75, borderBottomColor: t.border, paddingVertical: 4, paddingHorizontal: 5 }}>
      {marks ? <Text style={{ ...cell, width: COLS.result }}>W/L</Text> : null}
      <Text style={{ ...cell, width: COLS.date }}>Date</Text>
      <Text style={{ ...cell, flex: 1 }}>Opponent deck</Text>
      <Text style={{ ...cell, width: COLS.order }}>Order</Text>
      <Text style={{ ...cell, width: COLS.mull, textAlign: 'right', paddingRight: 6 }}>Mull.</Text>
      <Text style={{ ...cell, width: COLS.turns, textAlign: 'right', paddingRight: 6 }}>Turns</Text>
      <Text style={{ ...cell, width: COLS.ending }}>Ending</Text>
      <Text style={{ ...cell, width: COLS.life }}>Life</Text>
      <Text style={{ ...cell, width: COLS.lands }}>Lands / exp.</Text>
      {flags ? <Text style={{ ...cell, width: COLS.flags }}>Draws</Text> : null}
    </View>
  );
}

function Row({
  t,
  row,
  flags,
  withNote,
  tint,
  marks,
  nested = false,
  last = true,
}: {
  t: ReportTheme;
  row: CoachGameRow;
  flags: boolean;
  withNote: boolean;
  tint: boolean;
  marks: boolean;
  /** A game under its match's line: G1 / G2 / G3 where the date is, set in behind the match's rule. */
  nested?: boolean;
  /** The last game of a match (its group draws the line under it). */
  last?: boolean;
}) {
  const cell = { fontSize: 8, color: t.text } as const;
  const noted = withNote && (row.note || row.tags.length);
  const win = row.result === 'win';
  // A nested row starts further in; its first column gives that room back, so every other column lines up.
  const shift = nested ? RULE + NEST : 0;
  const lead = (marks ? COLS.result : COLS.date) - shift;
  return (
    <View
      wrap={false}
      style={{
        borderBottomWidth: nested && last ? 0 : 0.75,
        borderBottomColor: t.rowLine,
        paddingVertical: 3.4,
        paddingLeft: nested ? NEST : PAD_X,
        paddingRight: PAD_X,
        backgroundColor: noted && tint ? (win ? t.successBg : t.dangerBg) : undefined,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {marks ? <Text style={{ ...cell, width: lead, fontWeight: 800, color: win ? t.success : t.danger }}>{win ? 'W' : 'L'}</Text> : null}
        {nested ? (
          <Text style={{ ...cell, width: marks ? COLS.date : lead, fontWeight: 700, color: t.muted }}>{row.gameTag ?? ''}</Text>
        ) : (
          <Text style={{ ...cell, width: marks ? COLS.date : lead, color: t.muted }}>{row.date}</Text>
        )}
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
          {nested ? null : (
            <>
              {row.gameTag ? (
                <Text style={{ fontSize: 6.5, fontWeight: 700, color: t.muted, marginRight: 4, flexShrink: 0 }}>{row.gameTag}</Text>
              ) : null}
              <Text style={{ ...cell, fontWeight: 600, maxLines: 1, textOverflow: 'ellipsis', flexShrink: 1, marginRight: 4 }}>{row.opponent}</Text>
              {row.opponentDeck ? (
                <Text style={{ ...cell, color: t.muted, maxLines: 1, textOverflow: 'ellipsis', flexShrink: 1, marginRight: 4 }}>{`· ${row.opponentDeck}`}</Text>
              ) : null}
              <ColorPips colors={row.colors} size={7.5} gap={1} />
            </>
          )}
        </View>
        <Text style={{ ...cell, width: COLS.order, fontWeight: 700, color: row.order === 'Play' ? t.onPlay : row.order === 'Draw' ? t.onDraw : t.faint }}>
          {row.order ?? '–'}
        </Text>
        <Text style={{ ...cell, width: COLS.mull, textAlign: 'right', paddingRight: 6 }}>{row.mulligans}</Text>
        <Text style={{ ...cell, width: COLS.turns, textAlign: 'right', paddingRight: 6 }}>{row.turns}</Text>
        <Text style={{ ...cell, width: COLS.ending, paddingRight: 6, maxLines: 1, textOverflow: 'ellipsis' }}>{row.ending}</Text>
        <Text style={{ ...cell, width: COLS.life }}>{row.life}</Text>
        <Text style={{ ...cell, width: COLS.lands }}>{row.lands}</Text>
        {flags ? (
          <Text style={{ ...cell, width: COLS.flags, fontWeight: row.draw === 'flood' || row.draw === 'screw' ? 700 : 400, color: drawColor(t, row.draw) }}>
            {row.drawWord ?? '–'}
          </Text>
        ) : null}
      </View>
      {noted ? (
        <View style={{ marginLeft: COLS.date + (marks ? COLS.result : 0) - shift, marginTop: 2.5, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
          {row.note ? <Text style={{ fontSize: 8, color: t.text, lineHeight: 1.35, marginRight: 6 }}>{`“${row.note}”`}</Text> : null}
          {row.tags.map((tag) => (
            <Tag key={tag} t={t} text={tag} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A Draw Status word's colour, the dashboard's badges': Flood blue, Mana screw
 * orange, Land streak a softer blue (in normal weight). Red and green are a
 * loss's and a win's only.
 */
function drawColor(t: ReportTheme, status: DrawStatus): string {
  if (status === 'flood') return t.drawFlood;
  if (status === 'screw') return t.drawScrew;
  if (status === 'streak') return t.drawStreak;
  return t.faint;
}

export function Tag({ t, text }: { t: ReportTheme; text: string }) {
  return (
    <Text
      style={{
        fontSize: 6.5,
        fontWeight: 700,
        color: t.muted,
        borderWidth: 0.75,
        borderColor: t.border,
        borderRadius: 6,
        paddingHorizontal: 4,
        paddingVertical: 1,
        marginRight: 3,
        marginTop: 1.5,
      }}
    >
      {text}
    </Text>
  );
}

/** The right-hand columns a match line's result spans (Order to the end). */
function resultWidth(flags: boolean): number {
  return COLS.order + COLS.mull + COLS.turns + COLS.ending + COLS.life + COLS.lands + (flags ? COLS.flags : 0);
}

/** A Best-of-3 match's line: its day, the opponent deck and colours, then the whole match's result in words. */
function MatchLineRow({ t, line, flags, marks }: { t: ReportTheme; line: CoachMatchLine; flags: boolean; marks: boolean }) {
  const cell = { fontSize: 8, color: t.text } as const;
  const tone = line.result === 'win' ? t.success : line.result === 'loss' ? t.danger : t.muted;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingTop: 3.4, paddingBottom: 1.5, paddingHorizontal: PAD_X }}>
      {marks ? <View style={{ width: COLS.result }} /> : null}
      <Text style={{ ...cell, width: COLS.date, color: t.muted }}>{line.date}</Text>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
        <Text style={{ ...cell, fontWeight: 600, maxLines: 1, textOverflow: 'ellipsis', flexShrink: 1, marginRight: 4 }}>{line.opponent}</Text>
        <ColorPips colors={line.colors} size={7.5} gap={1} />
      </View>
      <Text style={{ ...cell, width: resultWidth(flags), paddingRight: 6, maxLines: 1, textOverflow: 'ellipsis' }}>
        <Text style={{ fontWeight: 700, color: tone }}>{line.resultText}</Text>
        {line.listedText ? <Text style={{ color: t.muted }}>{`  ·  ${line.listedText}`}</Text> : null}
      </Text>
    </View>
  );
}

/** A match and its listed games, kept on one page so its line never ends a page alone. */
function MatchGroup({
  t,
  item,
  flags,
  withNote,
  tint,
  marks,
}: {
  t: ReportTheme;
  item: Extract<CoachListItem, { kind: 'match' }>;
  flags: boolean;
  withNote: boolean;
  tint: boolean;
  marks: boolean;
}) {
  return (
    <View wrap={false} style={{ borderBottomWidth: 0.75, borderBottomColor: t.rowLine }}>
      <MatchLineRow t={t} line={item.line} flags={flags} marks={marks} />
      <View style={{ marginLeft: PAD_X, marginBottom: 3, borderLeftWidth: RULE, borderLeftColor: t.faint }}>
        {item.rows.map((row, index) => (
          <Row
            key={row.gameId}
            t={t}
            row={row}
            flags={flags}
            withNote={withNote}
            tint={tint}
            marks={marks}
            nested
            last={index === item.rows.length - 1}
          />
        ))}
      </View>
    </View>
  );
}

/**
 * A table of listed games: page 1's newest in a framed box, or page 2's every
 * one with its note under it, running over pages with its head on each.
 * `marks` adds the W / L column (wins and losses listed together). With
 * `items` (page 2) a Best-of-3 match's games sit together under its line.
 */
export function GameTable({
  t,
  rows,
  items,
  withNotes,
  marks = false,
  runsOn = false,
}: {
  t: ReportTheme;
  rows: CoachGameRow[];
  items?: CoachListItem[];
  withNotes: boolean;
  marks?: boolean;
  runsOn?: boolean;
}) {
  const flags = rows.some((row) => row.drawWord);
  // A noted game is tinted among the others (in its result's colour); a list of noted games only is not.
  const tint = rows.some((row) => !row.note && !row.tags.length);
  const frame = runsOn ? { borderTopWidth: 0.75, borderTopColor: t.border } : { borderWidth: 0.75, borderColor: t.border, borderRadius: 5 };
  return (
    <View style={frame}>
      <View fixed={runsOn}>
        <Head t={t} flags={flags} marks={marks} />
      </View>
      {items
        ? items.map((item) =>
            item.kind === 'match' ? (
              <MatchGroup key={`match-${item.key}`} t={t} item={item} flags={flags} withNote={withNotes} tint={tint} marks={marks} />
            ) : (
              <Row key={item.row.gameId} t={t} row={item.row} flags={flags} withNote={withNotes} tint={tint} marks={marks} />
            ),
          )
        : rows.map((row) => <Row key={row.gameId} t={t} row={row} flags={flags} withNote={withNotes} tint={tint} marks={marks} />)}
    </View>
  );
}

/** Page 2 onward: every game the report lists (losses, wins or both), newest first. */
export function CoachLosses({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  if (!m.games.length) return null;
  const allListed = m.games.length === m.gameCount;
  const title = allListed ? m.words.every : m.words.noted;
  const count = (n: number) => `${n} ${n === 1 ? m.words.one : m.words.many}`;
  const right = allListed ? `${count(m.games.length)} · newest first` : `${m.games.length} of ${count(m.gameCount)} · newest first`;
  return (
    <Page
      size="LETTER"
      style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: RUNNING_TOP, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 8 }}>
        <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>{title}</Text>
        <Text style={{ fontSize: 8, color: t.muted }}>{right}</Text>
      </View>
      <GameTable t={t} rows={m.games} items={m.listItems} withNotes marks={m.marks} runsOn />
      <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 6 }}>
        Life is yours, then your opponent&apos;s, when the game ended. Lands are the lands seen against the number the deck&apos;s land count makes
        likely. Land streak is a run of land draws long enough to be unlikely.
        {m.listItems.some((item) => item.kind === 'match')
          ? " A best-of-three match's listed games sit under its line, G1 to G3, with the whole match's result."
          : ''}
      </Text>
      <CoachChrome t={t} m={m} />
    </Page>
  );
}
