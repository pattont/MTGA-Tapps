/**
 * Page 1 of the deck report: the deck and period, six tiles, what stands
 * out, the matchups with their bars, draw quality, the listed games with
 * notes and the newest listed games (losses, wins or both).
 */
import { Page, Rect, Svg, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { CONTENT_W, MARGIN } from '../../share/pdf/layout';
import { ColorPips, Wordmark } from '../../share/pdf/parts';
import type { ReportTheme } from '../../share/pdf/theme';
import { CoachFooter, FOOTER_SPACE, Label, PAGE_ONE_TOP } from './chrome';
import { GameTable, Tag } from './CoachLosses';
import { ReviewTeaser } from './CoachReviews';
import type { CoachMatchupRow, CoachReportModel } from './model';
import { NOTED_ON_PAGE_ONE } from './model';

/** The win bar's empty track, per theme (a red that reads as losses). */
const BAR_TRACK = { light: '#f3d3d4', dark: '#4a2c2d' } as const;

function Title({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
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
        <Text style={{ fontSize: 7.5, fontWeight: 800, letterSpacing: 1.5, color: t.accent }}>DECK REPORT</Text>
        <Text style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.4, color: dark ? t.accentStrong : t.text, marginTop: 3 }}>{m.deckTitle}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
          {m.deckColors ? (
            <View style={{ marginRight: 6 }}>
              <ColorPips colors={m.deckColors} size={10} gap={2} />
            </View>
          ) : null}
          <Text style={{ fontSize: 9, color: t.muted }}>{m.subLine}</Text>
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Wordmark t={t} size={14} />
        <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 2 }}>{m.madeLine}</Text>
      </View>
    </View>
  );
}

function Tiles({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const tiles = m.summary?.tiles ?? [];
  if (!tiles.length) return null;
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
            <Text style={{ fontSize: 14.5, fontWeight: 800, color: t.text, marginTop: 3, letterSpacing: -0.2 }}>
              {typeof tile.value === 'string' ? tile.value : (
                <Text><Text style={{ color: t.drawFlood }}>{tile.value.flood}</Text> · <Text style={{ color: t.drawScrew }}>{tile.value.screw}</Text></Text>
              )}
            </Text>
            <Text style={{ fontSize: 6.8, color: t.subtle, marginTop: 2, maxLines: 1, textOverflow: 'ellipsis' }}>{tile.extra}</Text>
          </View>
        );
      })}
    </View>
  );
}

function Standouts({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const items = m.summary?.standouts ?? [];
  if (!items.length) return null;
  const gap = 7;
  const width = (CONTENT_W - gap * 2) / 3;
  return (
    <View wrap={false}>
      <Label t={t}>What stands out</Label>
      <View style={{ flexDirection: 'row' }}>
        {items.map((item, index) => (
          <View
            key={index}
            style={{
              width,
              marginLeft: index ? gap : 0,
              paddingVertical: 5,
              paddingHorizontal: 8,
              borderLeftWidth: 2.5,
              borderLeftColor: t.accent,
              borderTopRightRadius: 5,
              borderBottomRightRadius: 5,
              backgroundColor: t.noteBg,
            }}
          >
            <Text style={{ fontSize: 8.5, lineHeight: 1.4, color: t.text }}>
              <Text style={{ fontWeight: 700 }}>{item.title}</Text> {item.text}
            </Text>
          </View>
        ))}
      </View>
    </View>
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

function Matchups({ t, rows, rest, width, inScope }: { t: ReportTheme; rows: CoachMatchupRow[]; rest: string | null; width: number; inScope: string }) {
  const head = { fontSize: 7, fontWeight: 700, color: t.muted } as const;
  const bar = 60;
  return (
    <View>
      <Label t={t}>Matchups (most faced)</Label>
      {rows.length ? (
        <View style={{ borderWidth: 0.75, borderColor: t.border, borderRadius: 5, width }}>
          <View style={{ flexDirection: 'row', backgroundColor: t.surface, borderBottomWidth: 0.75, borderBottomColor: t.border, paddingVertical: 4, paddingHorizontal: 6 }}>
            <Text style={{ ...head, flex: 1 }}>Opponent deck</Text>
            <Text style={{ ...head, width: 34, textAlign: 'right', paddingRight: 8 }}>Games</Text>
            <Text style={{ ...head, width: 34 }}>W–L</Text>
            <View style={{ width: bar }} />
          </View>
          {rows.map((row, index) => (
            <View
              key={`${row.name}-${index}`}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 3.6,
                paddingHorizontal: 6,
                borderTopWidth: index ? 0.75 : 0,
                borderTopColor: t.rowLine,
              }}
            >
              <Text style={{ flex: 1, fontSize: 8.5, color: row.unnamed ? t.muted : t.text, maxLines: 1, textOverflow: 'ellipsis', paddingRight: 6 }}>{row.name}</Text>
              <Text style={{ width: 34, textAlign: 'right', paddingRight: 8, fontSize: 8.5, color: t.text }}>{String(row.games)}</Text>
              <Text style={{ width: 34, fontSize: 8.5, fontWeight: 700, color: t.text }}>{row.record}</Text>
              <WinBar t={t} share={row.winShare} width={bar} />
            </View>
          ))}
          {rest ? (
            <Text style={{ fontSize: 7.5, color: t.subtle, paddingVertical: 4, paddingHorizontal: 6, borderTopWidth: 0.75, borderTopColor: t.rowLine }}>{rest}</Text>
          ) : null}
        </View>
      ) : (
        <Text style={{ fontSize: 8.5, color: t.muted }}>No constructed games with a named opponent deck {inScope}.</Text>
      )}
    </View>
  );
}

/** Page 1's cards of the listed games with notes, each in its result's colour (red a loss, green a win). */
function NotedGames({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const noted = m.notedGames;
  if (!noted) return null;
  const shown = noted.slice(0, NOTED_ON_PAGE_ONE);
  return (
    <View>
      <Label t={t}>{m.words.noted}</Label>
      {shown.length ? (
        shown.map((row) => (
          <View
            key={row.gameId}
            wrap={false}
            style={{
              borderWidth: 0.75,
              borderColor: row.result === 'win' ? t.successBorder : t.dangerBorder,
              borderRadius: 5,
              backgroundColor: row.result === 'win' ? t.successBg : t.dangerBg,
              paddingVertical: 5.5,
              paddingHorizontal: 8,
              marginBottom: 5,
            }}
          >
            <Text style={{ fontSize: 8, fontWeight: 700, color: t.text, maxLines: 1, textOverflow: 'ellipsis' }}>{row.headline}</Text>
            {row.note ? (
              <Text style={{ fontSize: 8.5, color: t.text, lineHeight: 1.35, marginTop: 2, maxLines: 3, textOverflow: 'ellipsis' }}>{`“${row.note}”`}</Text>
            ) : null}
            {row.tags.length ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 2 }}>
                {row.tags.slice(0, 5).map((tag) => (
                  <Tag key={tag} t={t} text={tag} />
                ))}
              </View>
            ) : null}
          </View>
        ))
      ) : (
        <Text style={{ fontSize: 8.5, color: t.muted, lineHeight: 1.4 }}>
          {`None of these ${m.words.many} has a note yet. A note or reason you add on a game's page shows here.`}
        </Text>
      )}
      {noted.length > shown.length ? (
        <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 1 }}>
          {`${noted.length - shown.length} more with notes on page ${m.listPage}.`}
        </Text>
      ) : null}
    </View>
  );
}

export function CoachPageOne({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const leftW = ((CONTENT_W - 16) * 1.15) / 2.15;
  const rightW = CONTENT_W - 16 - leftW;
  const summary = m.summary;
  const hasRight = Boolean(m.notedGames) || Boolean(m.pageNote);
  return (
    <Page
      size="LETTER"
      style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: PAGE_ONE_TOP, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN }}
    >
      <Title t={t} m={m} />
      <View style={{ marginTop: 13, gap: 13 }}>
        <Tiles t={t} m={m} />
        <Standouts t={t} m={m} />
        <ReviewTeaser t={t} m={m} />
        {summary || hasRight ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {summary ? (
              <View style={{ width: hasRight ? leftW : CONTENT_W }}>
                <Matchups t={t} rows={summary.matchups} rest={summary.matchupsRest} width={hasRight ? leftW : CONTENT_W} inScope={m.inScope} />
                {summary.drawText ? (
                  <View style={{ marginTop: 11 }}>
                    <Label t={t}>Draw quality</Label>
                    <Text style={{ fontSize: 8.5, color: t.muted, lineHeight: 1.45 }}>{summary.drawText}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}
            {hasRight ? (
              <View style={{ width: summary ? rightW : CONTENT_W }}>
                <NotedGames t={t} m={m} />
                {m.pageNote ? <Text style={{ fontSize: 7.5, color: t.subtle, marginTop: 5 }}>{m.pageNote}</Text> : null}
              </View>
            ) : null}
          </View>
        ) : null}
        {m.latestGames.length ? (
          <View>
            <Label t={t} right={null}>
              {m.latestGames.length < m.games.length ? `${m.words.latest} (${m.latestGames.length} of ${m.games.length})` : m.words.latest}
            </Label>
            <GameTable t={t} rows={m.latestGames} withNotes={false} marks={m.marks} />
          </View>
        ) : m.gameCount === 0 ? (
          <Text style={{ fontSize: 9, color: t.muted }}>{m.words.none}</Text>
        ) : null}
      </View>
      <CoachFooter t={t} m={m} />
    </Page>
  );
}
