/** The losses: page 1's table of the newest, and page 2 onward, every loss with its notes. */
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { MARGIN } from '../../share/pdf/layout';
import { ColorPips } from '../../share/pdf/parts';
import type { ReportTheme } from '../../share/pdf/theme';
import { CoachChrome, FOOTER_SPACE, RUNNING_TOP } from './chrome';
import type { CoachLossRow, CoachReportModel } from './model';

/** Fixed column widths; the opponent deck takes what is left. */
const COLS = { date: 38, order: 32, mull: 26, turns: 28, ending: 74, life: 38, lands: 50, flags: 66 };

function Head({ t, flags }: { t: ReportTheme; flags: boolean }) {
  const cell = { fontSize: 7, fontWeight: 700, color: t.muted, letterSpacing: 0.3 } as const;
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderBottomWidth: 0.75, borderBottomColor: t.border, paddingVertical: 4, paddingHorizontal: 5 }}>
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

function Row({ t, row, flags, withNote, tint }: { t: ReportTheme; row: CoachLossRow; flags: boolean; withNote: boolean; tint: boolean }) {
  const cell = { fontSize: 8, color: t.text } as const;
  const noted = withNote && (row.note || row.tags.length);
  return (
    <View
      wrap={false}
      style={{
        borderBottomWidth: 0.75,
        borderBottomColor: t.rowLine,
        paddingVertical: 3.4,
        paddingHorizontal: 5,
        backgroundColor: noted && tint ? t.dangerBg : undefined,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ ...cell, width: COLS.date, color: t.muted }}>{row.date}</Text>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
          <Text style={{ ...cell, fontWeight: 600, maxLines: 1, textOverflow: 'ellipsis', flexShrink: 1, marginRight: 4 }}>{row.opponent}</Text>
          <ColorPips colors={row.colors} size={7.5} gap={1} />
        </View>
        <Text style={{ ...cell, width: COLS.order, fontWeight: 700, color: row.order === 'Play' ? t.onPlay : row.order === 'Draw' ? t.onDraw : t.faint }}>
          {row.order ?? '–'}
        </Text>
        <Text style={{ ...cell, width: COLS.mull, textAlign: 'right', paddingRight: 6 }}>{row.mulligans}</Text>
        <Text style={{ ...cell, width: COLS.turns, textAlign: 'right', paddingRight: 6 }}>{row.turns}</Text>
        <Text style={{ ...cell, width: COLS.ending, maxLines: 1, textOverflow: 'ellipsis' }}>{row.ending}</Text>
        <Text style={{ ...cell, width: COLS.life }}>{row.life}</Text>
        <Text style={{ ...cell, width: COLS.lands }}>{row.lands}</Text>
        {flags ? (
          <Text style={{ ...cell, width: COLS.flags, fontWeight: 700, color: row.flags.length ? t.danger : t.faint }}>
            {row.flags.length ? row.flags.join(', ') : '–'}
          </Text>
        ) : null}
      </View>
      {noted ? (
        <View style={{ marginLeft: COLS.date, marginTop: 2.5, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
          {row.note ? <Text style={{ fontSize: 8, color: t.text, lineHeight: 1.35, marginRight: 6 }}>{`“${row.note}”`}</Text> : null}
          {row.tags.map((tag) => (
            <Tag key={tag} t={t} text={tag} />
          ))}
        </View>
      ) : null}
    </View>
  );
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

/**
 * A table of losses: page 1's newest in a framed box, or page 2's every loss
 * with its note under it, running over pages with its head on each.
 */
export function LossTable({ t, rows, withNotes, runsOn = false }: { t: ReportTheme; rows: CoachLossRow[]; withNotes: boolean; runsOn?: boolean }) {
  const flags = rows.some((row) => row.flags.length);
  // A noted loss is tinted among the others; a list of noted losses only is not.
  const tint = rows.some((row) => !row.note && !row.tags.length);
  const frame = runsOn ? { borderTopWidth: 0.75, borderTopColor: t.border } : { borderWidth: 0.75, borderColor: t.border, borderRadius: 5 };
  return (
    <View style={frame}>
      <View fixed={runsOn}>
        <Head t={t} flags={flags} />
      </View>
      {rows.map((row) => (
        <Row key={row.gameId} t={t} row={row} flags={flags} withNote={withNotes} tint={tint} />
      ))}
    </View>
  );
}

/** Page 2 onward: every loss the report lists, newest first. */
export function CoachLosses({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  if (!m.losses.length) return null;
  const allListed = m.losses.length === m.lossCount;
  const title = allListed ? 'Every loss' : 'Losses with your notes';
  const right = allListed
    ? `${m.losses.length} loss${m.losses.length === 1 ? '' : 'es'} · newest first`
    : `${m.losses.length} of ${m.lossCount} losses · newest first`;
  return (
    <Page
      size="LETTER"
      style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: RUNNING_TOP, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 8 }}>
        <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>{title}</Text>
        <Text style={{ fontSize: 8, color: t.muted }}>{right}</Text>
      </View>
      <LossTable t={t} rows={m.losses} withNotes runsOn />
      <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 6 }}>
        Life is yours, then your opponent&apos;s, when the game ended. Lands are the lands seen against the number the deck&apos;s land count makes
        likely. Streak is a run of land draws long enough to be unlikely.
      </Text>
      <CoachChrome t={t} m={m} />
    </Page>
  );
}
