/**
 * Page 1 of the games report: the view and its span, the tiles, the form
 * strip of the newest games, then the breakdowns by deck, format and
 * opponent colors with their win bars, and draw quality. Under the tiles,
 * when the report holds Best-of-3 games, the matches' record. A wins- or
 * losses-only report has no form strip, and its breakdowns and draw quality
 * show each row's share of the games instead of a record and win rate.
 */
import { Page, Rect, Svg, Text, View } from '@react-pdf/renderer';
import { CoachFooter, Label, PAGE_ONE_TOP } from '../../coach/pdf/chrome';
import { CONTENT_W } from '../../share/pdf/layout';
import { ColorPips, Wordmark } from '../../share/pdf/parts';
import type { ReportTheme } from '../../share/pdf/theme';
import type { Breakdown, DrawQualityCell, GamesReportModel, MatchRecord, ResultLetter } from '../gamesReportModel';
import { pageStyle } from './pageStyle';

/** The win bar's empty track, per theme (a red that reads as losses), as the deck report's. */
const BAR_TRACK = { light: '#f3d3d4', dark: '#4a2c2d' } as const;
const COLUMN_GAP = 16;
const COLUMN_W = (CONTENT_W - COLUMN_GAP) / 2;

/** The report's title block: page 1, or the game list's first page when there is no summary. */
export function Title({ t, m }: { t: ReportTheme; m: GamesReportModel }) {
  const dark = t.name === 'dark';
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        paddingBottom: 10,
        borderBottomWidth: 1.5,
        borderBottomColor: dark ? t.border : t.text,
      }}
    >
      <View style={{ flex: 1, paddingRight: 16 }}>
        <Text style={{ fontSize: 7.5, fontWeight: 800, letterSpacing: 1.5, color: t.accent }}>GAMES REPORT</Text>
        <Text style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.4, color: dark ? t.accentStrong : t.text, marginTop: 3, maxLines: 1, textOverflow: 'ellipsis' }}>
          {m.heading}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
          {m.headingColors ? (
            <View style={{ marginRight: 6 }}>
              <ColorPips colors={m.headingColors} size={10} gap={2} />
            </View>
          ) : null}
          <Text style={{ fontSize: 9, color: t.muted, flexShrink: 1 }}>{m.subLine}</Text>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Wordmark t={t} size={14} />
        <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 2 }}>{m.madeLine}</Text>
      </View>
    </View>
  );
}

function Tiles({ t, m }: { t: ReportTheme; m: GamesReportModel }) {
  const tiles = m.summary?.tiles ?? [];
  const gap = 6;
  const width = (CONTENT_W - gap * (tiles.length - 1)) / tiles.length;
  return (
    <View wrap={false} style={{ flexDirection: 'row' }}>
      {tiles.map((tile, index) => {
        const tone = tile.tone === 'play' ? t.onPlay : tile.tone === 'draw' ? t.onDraw : t.muted;
        return (
          <View
            key={tile.label}
            style={{
              width,
              marginLeft: index ? gap : 0,
              paddingVertical: 7,
              paddingHorizontal: 8,
              borderWidth: 0.75,
              borderColor: t.border,
              borderRadius: 6,
              backgroundColor: t.surface,
            }}
          >
            <Text style={{ fontSize: 6.5, fontWeight: 700, letterSpacing: 0.5, color: tone }}>{tile.label.toUpperCase()}</Text>
            <Text style={{ fontSize: 14.5, fontWeight: 800, color: t.text, marginTop: 3, letterSpacing: -0.2, maxLines: 1 }}>{tile.value}</Text>
            <Text style={{ fontSize: 6.8, color: t.subtle, marginTop: 2, maxLines: 1, textOverflow: 'ellipsis' }}>{tile.extra}</Text>
          </View>
        );
      })}
    </View>
  );
}

/** The Best-of-3 matches, a match counted once, on one line under the tiles (every figure above counts games). */
function Matches({ t, record }: { t: ReportTheme; record: MatchRecord }) {
  return (
    <View wrap={false} style={{ marginTop: -4 }}>
      <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.35 }}>
        <Text style={{ fontWeight: 700 }}>{record.text}</Text>
        <Text style={{ color: t.muted }}>{record.detail ? ` · ${record.detail}` : ''}</Text>
      </Text>
    </View>
  );
}

function resultFill(t: ReportTheme, result: ResultLetter): string {
  if (result === 'W') return t.success;
  if (result === 'L') return t.danger;
  if (result === 'D') return t.muted;
  return t.faint;
}

/** The newest games as one strip of marks, oldest on the left. */
function Form({ t, form }: { t: ReportTheme; form: ResultLetter[] }) {
  if (form.length < 2) return null;
  const height = 16;
  const slot = CONTENT_W / Math.max(form.length, 40);
  const gap = Math.min(1.2, slot * 0.25);
  const wins = form.filter((result) => result === 'W').length;
  const losses = form.filter((result) => result === 'L').length;
  return (
    <View wrap={false}>
      <Label t={t} right={`${wins}–${losses} · oldest on the left, newest on the right`}>
        {`Form · the newest ${form.length} games`}
      </Label>
      <Svg style={{ width: CONTENT_W, height }} viewBox={`0 0 ${CONTENT_W} ${height}`}>
        {form.map((result, index) => {
          // A win stands up, a loss hangs down, a draw or unknown sits in the middle.
          const y = result === 'W' ? 0 : result === 'L' ? height / 2 : height / 2 - 2;
          const h = result === 'W' || result === 'L' ? height / 2 : 4;
          return <Rect key={index} x={index * slot} y={y} width={slot - gap} height={h} rx={0.8} ry={0.8} fill={resultFill(t, result)} />;
        })}
      </Svg>
    </View>
  );
}

/** A row's share of a one-sided report's games, in that side's colour over a plain track. */
function ShareBar({ t, share, side, width }: { t: ReportTheme; share: number; side: 'win' | 'loss'; width: number }) {
  const height = 5;
  return (
    <Svg style={{ width, height }} viewBox={`0 0 ${width} ${height}`}>
      <Rect x={0} y={0} width={width} height={height} rx={2.5} ry={2.5} fill={t.rowLine} />
      {share > 0 ? (
        <Rect x={0} y={0} width={Math.max(height, width * share)} height={height} rx={2.5} ry={2.5} fill={side === 'win' ? t.success : t.danger} />
      ) : null}
    </Svg>
  );
}

function WinBar({ t, share, width }: { t: ReportTheme; share: number | null; width: number }) {
  const height = 5;
  return (
    <Svg style={{ width, height }} viewBox={`0 0 ${width} ${height}`}>
      <Rect x={0} y={0} width={width} height={height} rx={2.5} ry={2.5} fill={share === null ? t.rowLine : BAR_TRACK[t.name]} />
      {share ? <Rect x={0} y={0} width={Math.max(height, width * share)} height={height} rx={2.5} ry={2.5} fill={t.success} /> : null}
    </Svg>
  );
}

const BREAKDOWN_COLS = { games: 30, record: 40, rate: 28, share: 34, bar: 48 };

function BreakdownTable({
  t,
  title,
  nameHead,
  data,
  empty,
  side,
}: {
  t: ReportTheme;
  title: string;
  nameHead: string;
  data: Breakdown;
  empty: string;
  side: 'win' | 'loss' | null;
}) {
  const head = { fontSize: 6.8, fontWeight: 700, color: t.muted } as const;
  const cell = { fontSize: 8.2, color: t.text } as const;
  return (
    <View wrap={false}>
      <Label t={t}>{title}</Label>
      {data.rows.length ? (
        <View style={{ borderWidth: 0.75, borderColor: t.border, borderRadius: 5 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: t.surface,
              borderBottomWidth: 0.75,
              borderBottomColor: t.border,
              borderTopLeftRadius: 5,
              borderTopRightRadius: 5,
              paddingVertical: 4,
              paddingHorizontal: 7,
            }}
          >
            <Text style={{ ...head, flex: 1 }}>{nameHead}</Text>
            <Text style={{ ...head, width: BREAKDOWN_COLS.games, textAlign: 'right', paddingRight: 7 }}>Games</Text>
            {side ? null : <Text style={{ ...head, width: BREAKDOWN_COLS.record }}>W–L</Text>}
            <Text style={{ ...head, width: side ? BREAKDOWN_COLS.share : BREAKDOWN_COLS.rate, textAlign: 'right', paddingRight: 6 }}>{side ? 'Share' : 'Win'}</Text>
            <View style={{ width: BREAKDOWN_COLS.bar }} />
          </View>
          {data.rows.map((row, index) => (
            <View
              key={`${row.name}-${index}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 3.8,
                paddingHorizontal: 7,
                borderTopWidth: index ? 0.75 : 0,
                borderTopColor: t.rowLine,
              }}
            >
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingRight: 6 }}>
                {row.colors ? (
                  <View style={{ marginRight: 4 }}>
                    <ColorPips colors={row.colors} size={7.5} gap={1} />
                  </View>
                ) : null}
                <Text style={{ ...cell, flexShrink: 1, color: row.muted ? t.muted : t.text, maxLines: 1, textOverflow: 'ellipsis' }}>{row.name}</Text>
              </View>
              <Text style={{ ...cell, width: BREAKDOWN_COLS.games, textAlign: 'right', paddingRight: 7 }}>{String(row.games)}</Text>
              {side ? null : <Text style={{ ...cell, width: BREAKDOWN_COLS.record, fontWeight: 700 }}>{row.record}</Text>}
              <Text style={{ ...cell, width: side ? BREAKDOWN_COLS.share : BREAKDOWN_COLS.rate, textAlign: 'right', paddingRight: 6, color: t.muted }}>
                {row.rate}
              </Text>
              {side ? (
                <ShareBar t={t} share={row.share} side={side} width={BREAKDOWN_COLS.bar} />
              ) : (
                <WinBar t={t} share={row.winShare} width={BREAKDOWN_COLS.bar} />
              )}
            </View>
          ))}
          {data.rest ? (
            <Text style={{ fontSize: 7.5, color: t.subtle, paddingVertical: 4, paddingHorizontal: 7, borderTopWidth: 0.75, borderTopColor: t.rowLine }}>
              {data.rest}
            </Text>
          ) : null}
        </View>
      ) : (
        <Text style={{ fontSize: 8.5, color: t.muted }}>{empty}</Text>
      )}
    </View>
  );
}

function statusColor(t: ReportTheme, status: DrawQualityCell['status']): string {
  if (status === 'flood') return t.you;
  if (status === 'screw') return t.drawScrew;
  if (status === 'streak') return t.accent;
  return t.subtle;
}

/** Four cards, two by two: each status's games, its share of them and the win rate in it. */
function DrawQuality({ t, cells, side }: { t: ReportTheme; cells: DrawQualityCell[]; side: 'win' | 'loss' | null }) {
  const gap = 6;
  const width = (COLUMN_W - gap) / 2;
  return (
    <View wrap={false}>
      <Label t={t}>Draw quality</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((cell, index) => (
          <View
            key={cell.status}
            style={{
              width,
              marginLeft: index % 2 ? gap : 0,
              marginTop: index > 1 ? gap : 0,
              paddingVertical: 6,
              paddingHorizontal: 8,
              borderWidth: 0.75,
              borderColor: t.border,
              borderLeftWidth: 2.5,
              borderLeftColor: statusColor(t, cell.status),
              borderRadius: 5,
              backgroundColor: t.surface,
            }}
          >
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
              <Text style={{ fontSize: 6.5, fontWeight: 700, letterSpacing: 0.5, color: statusColor(t, cell.status) }}>{cell.label.toUpperCase()}</Text>
              {side ? null : <Text style={{ fontSize: 6.8, color: t.subtle }}>{`${cell.share} of games`}</Text>}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 3 }}>
              <Text style={{ fontSize: 13, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>{String(cell.games)}</Text>
              <Text style={{ fontSize: 7, color: t.muted, marginLeft: 4, marginBottom: 1.5 }}>{cell.games === 1 ? 'game' : 'games'}</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
              {side ? (
                <>
                  <Text style={{ fontSize: 7.5, color: t.text }}>{cell.detail}</Text>
                  <ShareBar t={t} share={cell.portion} side={side} width={44} />
                </>
              ) : (
                <>
                  <Text style={{ fontSize: 7.5, color: t.text }}>
                    <Text style={{ fontWeight: 700 }}>{cell.record}</Text>
                    {cell.winShare === null ? '' : ` · ${cell.rate} won`}
                  </Text>
                  <WinBar t={t} share={cell.winShare} width={44} />
                </>
              )}
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

export function SummaryPage({ t, m }: { t: ReportTheme; m: GamesReportModel }) {
  const summary = m.summary;
  if (!summary) return null;
  return (
    <Page size="LETTER" style={pageStyle(t, PAGE_ONE_TOP)}>
      <Title t={t} m={m} />
      <View style={{ marginTop: 13, gap: 13 }}>
        {m.cutNote ? (
          <Text style={{ fontSize: 8, fontWeight: 600, color: t.accent, marginBottom: -5 }}>{m.cutNote}</Text>
        ) : null}
        <Tiles t={t} m={m} />
        {summary.matches ? <Matches t={t} record={summary.matches} /> : null}
        <Form t={t} form={summary.form} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View style={{ width: COLUMN_W, gap: 13 }}>
            <BreakdownTable t={t} title="By your deck" nameHead="Your deck" data={summary.decks} empty="No deck named in these games." side={summary.side} />
            <BreakdownTable t={t} title="By format" nameHead="Format" data={summary.formats} empty="No format in these games." side={summary.side} />
          </View>
          <View style={{ width: COLUMN_W, gap: 13 }}>
            <BreakdownTable
              t={t}
              title="Against opponent colors"
              nameHead="Their colors"
              data={summary.colors}
              empty="No opponent color seen in these games."
              side={summary.side}
            />
            <DrawQuality t={t} cells={summary.drawQuality} side={summary.side} />
            <Text style={{ fontSize: 7.5, color: t.subtle, lineHeight: 1.45 }}>
              {`Draw quality reads the lands seen in each game against what its deck's land count makes likely. ${summary.note}`}
            </Text>
          </View>
        </View>
        {m.pages.length ? (
          <Text style={{ fontSize: 7.5, color: t.subtle }}>{m.followLine}</Text>
        ) : null}
      </View>
      <CoachFooter t={t} m={m} />
    </Page>
  );
}
