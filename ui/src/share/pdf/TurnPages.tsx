/** Page 2 onward: the game turn by turn, closing with how it ended. */
import type { ReactNode } from 'react';
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from './fonts';
import { COLS, CONTENT_W, MARGIN, PAGE_BOTTOM, PAGE_TOP, num, shortName, signed } from './layout';
import type { ReportModel } from './model';
import { Footer, Header, ManaCost } from './parts';
import type { ReportTheme } from './theme';
import type { Side, TurnItem, TurnRow, TurnSide } from './turns';

function target(m: ReportModel, value: string): string {
  if (value === 'player') return 'you';
  if (value === 'opponent') return m.opponentName;
  return value;
}

/** One play, land or attack in a turn cell (exported for its layout test). */
export function TurnItemView({ t, m, item }: { t: ReportTheme; m: ReportModel; item: TurnItem }) {
  const box = { flexDirection: 'row', alignItems: 'center', marginRight: 7, marginBottom: 1.5 } as const;
  if (item.kind === 'land') {
    return (
      <View style={box}>
        <Text
          style={{
            fontSize: 6,
            fontWeight: 700,
            letterSpacing: 0.4,
            color: t.subtle,
            borderWidth: 0.6,
            borderColor: t.border,
            borderRadius: 2,
            paddingHorizontal: 2,
            paddingVertical: 0.5,
            marginRight: 3,
          }}
        >
          LAND
        </Text>
        <Text style={{ fontSize: 8.5, color: t.muted }}>{item.name}</Text>
      </View>
    );
  }
  if (item.kind === 'attack') {
    const shown = item.attackers.slice(0, 3).map((a) => `${shortName(a.name)}${a.pt ? ` (${a.pt})` : ''}`);
    const more = item.attackers.length - shown.length;
    return (
      <View style={box}>
        <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.accentStrong }}>
          Attacked with {shown.join(', ')}
          {more > 0 ? ` and ${more} more` : ''}
        </Text>
      </View>
    );
  }
  const targets = item.targets.map((value) => target(m, value));
  const at = targets.length ? (item.targets.every((v) => v === 'player' || v === 'opponent') ? 'at' : 'on') : null;
  // One Text with spans, so a long target wraps inside the cell. A play with a
  // target takes its own line and its text the room the cost leaves: measured
  // against the whole cell, yoga let "on <target>" run into the next column.
  return (
    <View style={{ ...box, ...(at ? { width: '100%' } : { maxWidth: '100%' }) }}>
      <ManaCost cost={m.cardMana[item.name]} size={8.5} />
      <Text style={{ fontSize: 8.5, flexShrink: 1, ...(at ? { flexGrow: 1, flexBasis: 0 } : {}) }}>
        <Text
          style={{
            fontWeight: 600,
            color: item.countered ? t.subtle : t.text,
            textDecoration: item.countered ? 'line-through' : 'none',
          }}
        >
          {item.name}
        </Text>
        {item.pt ? <Text style={{ color: t.subtle }}>{` ${item.pt}`}</Text> : null}
        {at ? <Text style={{ color: t.subtle }}>{` ${at} ${targets.join(', ')}`}</Text> : null}
        {item.countered ? (
          <Text style={{ fontSize: 6.5, fontWeight: 800, letterSpacing: 0.4, color: t.onDraw }}>{'  COUNTERED'}</Text>
        ) : null}
      </Text>
    </View>
  );
}

function metaLine(side: TurnSide): string {
  const parts: string[] = [];
  if (side.draws) parts.push(`drew ${side.draws}`);
  if (side.discards) parts.push(`discarded ${side.discards}`);
  if (side.milled.length) parts.push(side.milled.length > 3 ? `milled ${side.milled.length}` : `milled ${side.milled.join(', ')}`);
  parts.push(...side.found);
  for (const looked of side.scries) parts.push(looked ? `scry ${looked}` : 'scry');
  const text = parts.join(' · ');
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

function SideCell({ t, m, row, side, width }: { t: ReportTheme; m: ReportModel; row: TurnRow; side: Side; width: number }) {
  const cell = row[side];
  const meta = metaLine(cell);
  const active = row.active === side;
  return (
    <View
      style={{
        width,
        paddingVertical: 4.5,
        paddingHorizontal: 7,
        backgroundColor: active ? (side === 'player' ? t.youTint : t.oppTint) : undefined,
      }}
    >
      {cell.items.length || meta ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
          {cell.items.map((item, index) => (
            <TurnItemView key={index} t={t} m={m} item={item} />
          ))}
          {meta ? <Text style={{ fontSize: 7.5, color: t.subtle, marginBottom: 1.5 }}>{meta}</Text> : null}
        </View>
      ) : (
        <Text style={{ fontSize: 8.5, color: t.faint }}>—</Text>
      )}
    </View>
  );
}

function LifeCell({ t, value, change, color }: { t: ReportTheme; value: number; change: number; color: string }) {
  return (
    <View style={{ width: COLS.life, paddingVertical: 4.5, paddingRight: 7, alignItems: 'flex-end' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
        {change ? (
          <Text style={{ fontSize: 7, fontWeight: 700, color: change < 0 ? t.danger : t.success, marginRight: 2.5, marginBottom: 0.6 }}>
            {signed(change)}
          </Text>
        ) : null}
        <Text style={{ fontSize: 9.5, fontWeight: 700, color }}>{num(value)}</Text>
      </View>
    </View>
  );
}

const SIDE_W = CONTENT_W - COLS.turn - COLS.life * 2;
const YOU_W = SIDE_W * 0.55;
const OPP_W = SIDE_W - YOU_W;

function Row({ t, m, row }: { t: ReportTheme; m: ReportModel; row: TurnRow }) {
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        borderLeftWidth: 0.75,
        borderRightWidth: 0.75,
        borderBottomWidth: 0.75,
        borderLeftColor: t.border,
        borderRightColor: t.border,
        borderBottomColor: t.rowLine,
      }}
    >
      <View style={{ width: COLS.turn, paddingVertical: 4.5, paddingLeft: 7 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 10, fontWeight: 800, color: t.text, width: 17 }}>{String(row.turn)}</Text>
          {row.active ? (
            <Text style={{ fontSize: 6.5, fontWeight: 700, letterSpacing: 0.4, color: row.active === 'player' ? t.you : t.opp, marginBottom: 1 }}>
              {row.active === 'player' ? 'YOU' : 'OPP'}
            </Text>
          ) : null}
        </View>
      </View>
      <SideCell t={t} m={m} row={row} side="player" width={YOU_W} />
      <SideCell t={t} m={m} row={row} side="opponent" width={OPP_W} />
      <LifeCell t={t} value={row.life[0]} change={row.change[0]} color={t.you} />
      <LifeCell t={t} value={row.life[1]} change={row.change[1]} color={t.opp} />
    </View>
  );
}

function TableHead({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const th = { fontSize: 7, fontWeight: 700, letterSpacing: 0.6, color: t.subtle } as const;
  const deck = (name: string | null, color: string) =>
    name ? <Text style={{ fontSize: 8.5, color, marginLeft: 4, flexShrink: 1, maxLines: 1, textOverflow: 'ellipsis' }}>· {name}</Text> : null;
  return (
    <View
      fixed
      style={{
        flexDirection: 'row',
        backgroundColor: t.surface,
        borderWidth: 0.75,
        borderColor: t.border,
        borderTopLeftRadius: 6,
        borderTopRightRadius: 6,
        paddingVertical: 5,
      }}
    >
      <Text style={{ ...th, width: COLS.turn, paddingLeft: 7 }}>TURN</Text>
      <View style={{ width: YOU_W, paddingLeft: 7, paddingRight: 7, flexDirection: 'row' }}>
        <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.you }}>You</Text>
        {deck(m.myDeck, t.you)}
      </View>
      <View style={{ width: OPP_W, paddingLeft: 7, paddingRight: 7, flexDirection: 'row' }}>
        <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.opp, flexShrink: 0, maxWidth: OPP_W * 0.55, maxLines: 1, textOverflow: 'ellipsis' }}>{m.opponentName}</Text>
        {deck(m.oppDeck, t.opp)}
      </View>
      <Text style={{ ...th, width: COLS.life, textAlign: 'right', paddingRight: 7, color: t.you }}>YOU</Text>
      <Text style={{ ...th, width: COLS.life, textAlign: 'right', paddingRight: 7, color: t.opp }}>OPP</Text>
    </View>
  );
}

/** Who won, on which turn and why, with the final life totals. */
export function EndingBand({ t, m, standalone = false }: { t: ReportTheme; m: ReportModel; standalone?: boolean }) {
  const e = m.ending;
  const tone = e.result === 'win' ? t.success : e.result === 'loss' ? t.danger : t.muted;
  const fill = e.result === 'win' ? t.successBg : e.result === 'loss' ? t.dangerBg : t.surface;
  const border = e.result === 'win' ? t.successBorder : e.result === 'loss' ? t.dangerBorder : t.border;
  const radius = 6;
  const life: string[] = [];
  if (e.yourLife !== null && e.theirLife !== null) life.push(`Final life: You ${num(e.yourLife)} · ${m.opponentName} ${num(e.theirLife)}`);
  const facts = [...life, ...e.facts].join(' · ');
  return (
    <View
      wrap={false}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderWidth: 0.75,
        borderColor: border,
        borderTopLeftRadius: standalone ? radius : 0,
        borderTopRightRadius: standalone ? radius : 0,
        borderBottomLeftRadius: radius,
        borderBottomRightRadius: radius,
        backgroundColor: fill,
        paddingVertical: 9,
        paddingHorizontal: 7,
      }}
    >
      <View style={{ width: COLS.turn - 7 }}>
        <Text style={{ fontSize: 6.5, fontWeight: 700, letterSpacing: 0.6, color: tone }}>END</Text>
      </View>
      <View style={{ flex: 1, paddingRight: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 13, fontWeight: 800, color: tone, letterSpacing: -0.2, marginRight: 8 }}>{e.headline}</Text>
          <Text style={{ fontSize: 10, fontWeight: 600, color: t.text, marginBottom: 1 }}>{e.sentence}</Text>
        </View>
        {facts ? <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 3 }}>{facts}</Text> : null}
      </View>
      {e.yourLife !== null && e.theirLife !== null ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingRight: 7 }}>
          <Text style={{ fontSize: 15, fontWeight: 800, color: t.you }}>{num(e.yourLife)}</Text>
          <Text style={{ fontSize: 15, color: t.subtle, marginHorizontal: 4 }}>–</Text>
          <Text style={{ fontSize: 15, fontWeight: 800, color: t.opp }}>{num(e.theirLife)}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Legend({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const swatch = (fill: string) => (
    <View style={{ width: 8, height: 8, borderRadius: 2, borderWidth: 0.6, borderColor: t.border, backgroundColor: fill, marginRight: 4 }} />
  );
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 }}>
      <View style={{ flexDirection: 'row' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 12 }}>
          {swatch(t.youTint)}
          <Text style={{ fontSize: 7.5, color: t.muted }}>Your turn</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {swatch(t.oppTint)}
          <Text style={{ fontSize: 7.5, color: t.muted }}>{m.opponentName === 'Opponent' ? "Opponent's turn" : `${m.opponentName}'s turn`}</Text>
        </View>
      </View>
      <Text style={{ fontSize: 7.5, color: t.muted }}>Instants appear in the turn they were cast. Draws show as a count.</Text>
    </View>
  );
}

/** One plain line when the event log disagrees with the game's turns (model.turnNote). */
export function TurnNote({ t, text }: { t: ReportTheme; text: string }) {
  return <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 8 }}>{text}</Text>;
}

/**
 * The turn pages. The coach report reuses them for each loss with its own
 * `heading`, page `chrome` (header and footer) and top margin (`top`); the
 * game report keeps its brand header and footer.
 */
export function TurnPages({
  t,
  m,
  heading = 'Turn by Turn',
  chrome,
  top = PAGE_TOP,
}: {
  t: ReportTheme;
  m: ReportModel;
  heading?: string;
  chrome?: ReactNode;
  top?: number;
}) {
  const rows = m.turns;
  const last = rows[rows.length - 1];
  // The game's turns, when the log agrees with them; else no count at all.
  const sub = m.turnCount ? [`${m.turnCount} turn${m.turnCount === 1 ? '' : 's'}`] : [];
  if (m.turnOrder) sub.push(m.turnOrder === 'play' ? 'on the play' : 'on the draw');
  sub.push('life at the end of each turn');
  return (
    <Page size="LETTER" style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: top, paddingBottom: PAGE_BOTTOM, paddingHorizontal: MARGIN }}>
      <View fixed style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 9 }}>
        <Text
          style={{ fontSize: 16.5, fontWeight: 800, color: t.text, letterSpacing: -0.3, flexShrink: 1, paddingRight: 10 }}
          render={({ subPageNumber }) => (subPageNumber > 1 ? `${heading}, continued` : heading)}
        />
        <Text style={{ fontSize: 8.5, color: t.muted }}>{sub.join(' · ')}</Text>
      </View>
      <TableHead t={t} m={m} />
      {rows.slice(0, -1).map((row) => (
        <Row key={row.turn} t={t} m={m} row={row} />
      ))}
      {/* The last turn, the ending and the legend stay together on one page. */}
      <View wrap={false}>
        {last ? <Row t={t} m={m} row={last} /> : null}
        <EndingBand t={t} m={m} />
        <Legend t={t} m={m} />
        {m.turnNote ? <TurnNote t={t} text={m.turnNote} /> : null}
      </View>
      {chrome ?? (
        <>
          <Footer t={t} />
          <Header t={t} dateText={m.dateText} />
        </>
      )}
    </Page>
  );
}
