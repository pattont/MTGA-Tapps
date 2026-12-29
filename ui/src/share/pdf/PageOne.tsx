/** Page 1 of the game report: who played what, the opening hand, life, numbers and the notes. */
import { Image, Line, Page, Path, Rect, Svg, Text, View } from '@react-pdf/renderer';
import { Text as SvgText } from '@react-pdf/renderer';
import type { ReportImages } from './images';
import { ART_RATIO, CARD_RATIO, CONTENT_W, HERO_H, MARGIN, PAGE_BOTTOM, PAGE_TOP, PAGE_W, num } from './layout';
import type { ReportModel } from './model';
import { Box, ColorPips, Fade, Footer, Header, LegendLine, SectionHead } from './parts';
import { TEXT_FONT } from './fonts';
import type { ReportTheme } from './theme';
import { EndingBand, TurnNote } from './TurnPages';

function OutcomeTile({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const { result, tileWord, tileLine } = m.ending;
  const tone = result === 'win' ? t.success : result === 'loss' ? t.danger : t.muted;
  const border = result === 'win' ? t.successBorder : result === 'loss' ? t.dangerBorder : t.border;
  const fill = result === 'win' ? t.successBg : result === 'loss' ? t.dangerBg : t.surface;
  const long = tileWord.length > 4;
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
      <Text style={{ fontSize: long ? 17 : 27, fontWeight: 800, color: tone, letterSpacing: long ? 0 : -0.5, lineHeight: 1 }}>{tileWord}</Text>
      {tileLine ? (
        <Text style={{ fontSize: 7.5, fontWeight: 600, color: tone, marginTop: 5, textAlign: 'center', lineHeight: 1.25 }}>{tileLine}</Text>
      ) : null}
    </View>
  );
}

function PlayDrawBadge({ t, order }: { t: ReportTheme; order: 'play' | 'draw' }) {
  const fg = order === 'play' ? t.onPlay : t.onDraw;
  return (
    <Text
      style={{
        fontSize: 8.5,
        fontWeight: 700,
        color: fg,
        backgroundColor: order === 'play' ? t.onPlayBg : t.onDrawBg,
        borderWidth: 0.75,
        borderColor: fg,
        borderRadius: 8,
        paddingVertical: 2,
        paddingHorizontal: 7,
      }}
    >
      {order === 'play' ? 'On the play' : 'On the draw'}
    </Text>
  );
}

function Title({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const dark = t.name === 'dark';
  const sep = <View style={{ width: 0.75, height: 9, backgroundColor: t.border, marginHorizontal: 9 }} />;
  const commanders = m.oppCommanders.filter((name) => !(m.oppDeck ?? '').includes(name.split(',')[0]));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <OutcomeTile t={t} m={m} />
      <View style={{ marginLeft: 15, flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={{ fontSize: 18.5, fontWeight: 800, color: dark ? t.accentStrong : t.text, letterSpacing: -0.3, marginRight: 6 }}>{m.myDeck}</Text>
          <ColorPips colors={m.myColors} size={12} />
        </View>
        {m.myCommanders.length ? (
          <Text style={{ fontSize: 9, color: t.muted, marginTop: 2 }}>
            Commander: <Text style={{ fontWeight: 600, color: t.text }}>{m.myCommanders.join(' & ')}</Text>
          </Text>
        ) : null}
        {m.myCurve ? <Text style={{ fontSize: 8.5, color: t.muted, marginTop: 2 }}>{m.myCurve}</Text> : null}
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
        {commanders.length ? (
          <Text style={{ fontSize: 9, color: t.muted, marginTop: 2 }}>
            Their commander: <Text style={{ fontWeight: 600, color: t.text }}>{commanders.join(' & ')}</Text>
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          {m.formatText ? <Text style={{ fontSize: 9.5, fontWeight: 600, color: t.text }}>{m.formatText}</Text> : null}
          {m.turnOrder ? (
            <>
              {m.formatText ? sep : null}
              <PlayDrawBadge t={t} order={m.turnOrder} />
            </>
          ) : null}
          {m.lengthText ? (
            <>
              {m.formatText || m.turnOrder ? sep : null}
              <Text style={{ fontSize: 9.5, color: t.muted }}>{m.lengthText}</Text>
            </>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function CardPlaceholder({ t, name, width }: { t: ReportTheme; name: string; width: number }) {
  return (
    <View
      style={{
        width,
        height: width * CARD_RATIO,
        borderRadius: 4,
        borderWidth: 0.75,
        borderColor: t.border,
        backgroundColor: t.placeholder,
        padding: 5,
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: 7.5, fontWeight: 600, color: t.muted, textAlign: 'center', lineHeight: 1.25 }}>{name}</Text>
    </View>
  );
}

function OpeningHand({ t, m, images }: { t: ReportTheme; m: ReportModel; images: ReportImages }) {
  if (!m.hand) return null;
  const gap = 6;
  // Every hand is drawn at a seven-card hand's size, so a smaller hand keeps its cards' size.
  const slots = Math.max(7, m.hand.cards.length);
  const width = (CONTENT_W - gap * (slots - 1)) / slots;
  return (
    <View wrap={false}>
      <SectionHead t={t} title="Opening Hand" right={m.hand.label} />
      <View style={{ flexDirection: 'row' }}>
        {m.hand.cards.map((name, index) => (
          <View key={`${name}-${index}`} style={{ marginLeft: index ? gap : 0 }}>
            {images.cards[name] ? (
              <Image src={images.cards[name]} style={{ width, height: width * CARD_RATIO, borderRadius: 4 }} />
            ) : (
              <CardPlaceholder t={t} name={name} width={width} />
            )}
          </View>
        ))}
      </View>
    </View>
  );
}

function niceTop(max: number): { top: number; step: number } {
  const step = max > 60 ? 20 : 10;
  return { top: Math.max(20, Math.ceil(max / step) * step), step };
}

function LifeChart({ t, m, width, height }: { t: ReportTheme; m: ReportModel; width: number; height: number }) {
  const points = m.lifePoints ?? [];
  const left = 18;
  const right = 24;
  const top = 6;
  const bottom = 16;
  const w = width - left - right;
  const h = height - top - bottom;
  const n = Math.max(1, points.length - 1);
  const { top: maxLife, step } = niceTop(Math.max(...points.flat(), ...m.startingLife));
  const x = (i: number) => left + (w * i) / n;
  const y = (value: number) => top + h - (h * Math.min(Math.max(value, 0), maxLife)) / maxLife;
  const path = (side: 0 | 1) => {
    let d = `M${x(0).toFixed(1)},${y(points[0][side]).toFixed(1)}`;
    for (let i = 1; i < points.length; i += 1) d += ` H${x(i).toFixed(1)} V${y(points[i][side]).toFixed(1)}`;
    return d;
  };
  const ticks: number[] = [];
  for (let value = 0; value <= maxLife; value += step) ticks.push(value);
  const labelEvery = Math.ceil(m.turns.length / 20);
  const last = points[points.length - 1];
  let youY = y(last[0]) + 3;
  let oppY = y(last[1]) + 3;
  if (Math.abs(youY - oppY) < 8) {
    // Keep the two end labels apart when the totals finish close together.
    const mid = (youY + oppY) / 2;
    const youFirst = last[0] >= last[1];
    youY = mid + (youFirst ? -4.5 : 4.5);
    oppY = mid + (youFirst ? 4.5 : -4.5);
  }
  const label = { fontFamily: TEXT_FONT, fontSize: 6.5 };
  return (
    <Svg style={{ width, height }} viewBox={`0 0 ${width} ${height}`}>
      {m.turns.map((row, i) =>
        row.active === 'player' ? <Rect key={`band${i}`} x={x(i)} y={top} width={w / n} height={h} fill={t.chartBand} /> : null,
      )}
      {ticks.map((value) => (
        <Line key={`grid${value}`} x1={left} x2={left + w} y1={y(value)} y2={y(value)} stroke={t.chartGrid} strokeWidth={0.75} />
      ))}
      {ticks.map((value) => (
        <SvgText key={`tick${value}`} x={left - 4} y={y(value) + 2.3} textAnchor="end" fill={t.subtle} style={label}>
          {String(value)}
        </SvgText>
      ))}
      {m.turns.map((row, i) =>
        // Every turn while they fit, else every few turns and the last one, never crowding it.
        i === m.turns.length - 1 || (i % labelEvery === 0 && m.turns.length - 1 - i >= labelEvery) ? (
          <SvgText key={`turn${i}`} x={x(i) + w / n / 2} y={height - 4} textAnchor="middle" fill={t.subtle} style={label}>
            {String(row.turn)}
          </SvgText>
        ) : null,
      )}
      <Path d={path(1)} stroke={t.chartOpp} strokeWidth={1.8} strokeDasharray="4 3" fill="none" />
      <Path d={path(0)} stroke={t.chartYou} strokeWidth={1.8} fill="none" />
      <SvgText x={left + w + 4} y={youY} fill={t.chartYou} style={{ ...label, fontSize: 8, fontWeight: 700 }}>
        {num(last[0])}
      </SvgText>
      <SvgText x={left + w + 4} y={oppY} fill={t.chartOpp} style={{ ...label, fontSize: 8, fontWeight: 700 }}>
        {num(last[1])}
      </SvgText>
    </Svg>
  );
}

function CompareTable({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const head = { fontSize: 7.5, fontWeight: 700, letterSpacing: 0.6 } as const;
  return (
    <>
      <View style={{ flexDirection: 'row', paddingBottom: 4 }}>
        <Text style={{ ...head, flex: 1, color: t.accent }}>THIS GAME</Text>
        <Text style={{ ...head, width: 50, textAlign: 'right', color: t.you }}>YOU</Text>
        <Text style={{ ...head, width: 50, textAlign: 'right', color: t.opp }}>OPP</Text>
      </View>
      {m.compare.map(([label, you, opp]) => (
        <View key={label} style={{ flexDirection: 'row', borderTopWidth: 0.75, borderTopColor: t.rowLine, paddingVertical: 3.4 }}>
          <Text style={{ flex: 1, fontSize: 9, color: t.muted }}>{label}</Text>
          <Text style={{ width: 50, textAlign: 'right', fontSize: 9, fontWeight: 600, color: t.text }}>{you}</Text>
          <Text style={{ width: 50, textAlign: 'right', fontSize: 9, fontWeight: 600, color: t.text }}>{opp}</Text>
        </View>
      ))}
    </>
  );
}

function ChartAndTable({ t, m }: { t: ReportTheme; m: ReportModel }) {
  const hasChart = Boolean(m.lifePoints && m.lifePoints.length > 1);
  if (!hasChart && !m.compare.length) return null;
  const leftW = CONTENT_W * 0.565;
  if (!hasChart) {
    return (
      <View wrap={false}>
        <Box t={t} width={CONTENT_W}>
          <CompareTable t={t} m={m} />
        </Box>
      </View>
    );
  }
  return (
    <View wrap={false} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Box t={t} width={m.compare.length ? leftW : CONTENT_W}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
          <Text style={{ fontSize: 10, fontWeight: 700, color: t.text }}>Life Totals by Turn</Text>
          <View style={{ flexDirection: 'row' }}>
            <LegendLine t={t} color={t.chartYou} dashed={false} label="You" />
            <LegendLine t={t} color={t.chartOpp} dashed label={m.opponentName} />
          </View>
        </View>
        <LifeChart t={t} m={m} width={(m.compare.length ? leftW : CONTENT_W) - 21.5} height={150} />
      </Box>
      {m.compare.length ? (
        <Box t={t} width={CONTENT_W - leftW - 12}>
          <CompareTable t={t} m={m} />
        </Box>
      ) : null}
    </View>
  );
}

function Tiles({ t, m }: { t: ReportTheme; m: ReportModel }) {
  if (!m.tiles.length) return null;
  const gap = 8;
  const width = (CONTENT_W - gap * 3) / 4;
  return (
    <View wrap={false} style={{ flexDirection: 'row' }}>
      {m.tiles.map((tile, index) => (
        <View
          key={tile.label}
          style={{
            width: m.tiles.length === 4 ? width : (CONTENT_W - gap * (m.tiles.length - 1)) / m.tiles.length,
            marginLeft: index ? gap : 0,
            paddingVertical: 8,
            paddingHorizontal: 11,
            borderWidth: 0.75,
            borderColor: t.border,
            borderRadius: 7,
            backgroundColor: t.surface,
          }}
        >
          <Text style={{ fontSize: 8, color: t.muted }}>{tile.label}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 4 }}>
            <Text style={{ fontSize: 16, fontWeight: 700, color: t[tile.tone ?? 'text'], lineHeight: 1 }}>{tile.value}</Text>
            {tile.extra ? (
              <Text style={{ fontSize: 8, color: t.muted, marginLeft: 4, marginBottom: 1, flexShrink: 1, maxLines: 1, textOverflow: 'ellipsis' }}>
                {tile.extra}
              </Text>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/** The notes run on to the next page when they are long, a line at a time. */
function Notes({ t, m }: { t: ReportTheme; m: ReportModel }) {
  if (!m.note) return null;
  const { paragraphs, tags } = m.note;
  return (
    <View>
      {/* Beside the note, what decided it: the reasons picked on the game. Alone, they are the block. */}
      <SectionHead t={t} title={paragraphs.length ? 'Notes' : 'What decided it'} right={tags.length ? tags.join(' · ') : null} />
      {paragraphs.length ? (
        <View
          style={{
            paddingHorizontal: 13,
            borderWidth: 0.75,
            borderColor: t.border,
            borderLeftWidth: 3,
            borderLeftColor: t.accent,
            borderRadius: 6,
            backgroundColor: t.noteBg,
          }}
        >
          {/* The space at the top of the box repeats on every page the note
              runs onto; the space at the bottom belongs to the last paragraph,
              so a note splits between lines and never leaves an empty strip
              of box on the next page. */}
          <View fixed style={{ height: 8 }} />
          {paragraphs.map((paragraph, index) => (
            <Text
              key={index}
              orphans={2}
              widows={2}
              style={{
                fontSize: 9.5,
                lineHeight: 1.45,
                color: t.text,
                marginTop: index ? 4 : 0,
                paddingBottom: index === paragraphs.length - 1 ? 8 : 0,
              }}
            >
              {paragraph}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Dark theme: card art across the top of page 1, fading into the page. */
function Hero({ t, m, images }: { t: ReportTheme; m: ReportModel; images: ReportImages }) {
  const artW = PAGE_W / 2;
  const artH = artW / ART_RATIO;
  const artTop = -(artH - HERO_H) * 0.3;
  const art = (src: string | undefined, side: 'left' | 'right') =>
    src ? (
      <View style={{ position: 'absolute', top: 0, [side]: 0, width: artW, height: HERO_H, overflow: 'hidden' }}>
        <Image src={src} style={{ position: 'absolute', left: 0, top: artTop, width: artW, height: artH, opacity: 0.62 }} />
      </View>
    ) : null;
  const you = m.art.player ? images.art[m.art.player] : undefined;
  const opp = m.art.opponent ? images.art[m.art.opponent] : undefined;
  const edge = (u: number) => Math.pow(Math.max(0, (u - 0.3) / 0.7), 1.4);
  return (
    <View style={{ position: 'relative', width: PAGE_W, height: HERO_H, marginTop: -PAGE_TOP, marginHorizontal: -MARGIN }}>
      <View style={{ position: 'absolute', left: 0, top: 0, width: PAGE_W, height: HERO_H, backgroundColor: t.heroBase }} />
      {art(you, 'left')}
      {art(opp, 'right')}
      {/* Each art clears at its outer edge and reaches the backdrop at the centre line. */}
      <Fade width={PAGE_W} height={HERO_H} x={0} w={artW} h={HERO_H} axis="x" solidAt="end" color={t.heroBase} curve={edge} />
      <Fade width={PAGE_W} height={HERO_H} x={artW} w={artW} h={HERO_H} axis="x" solidAt="start" color={t.heroBase} curve={edge} />
      {/* Shade under the brand header so the wordmark and the date read clearly, then down into the page. */}
      <Fade width={PAGE_W} height={HERO_H} x={0} y={0} w={PAGE_W} h={HERO_H * 0.46} axis="y" solidAt="start" color={t.heroBase} curve={(u) => 0.86 * Math.pow(u, 0.7)} />
      <Fade width={PAGE_W} height={HERO_H} x={0} y={HERO_H * 0.42} w={PAGE_W} h={HERO_H * 0.58} axis="y" solidAt="end" color={t.bg} curve={(u) => Math.pow(u, 1.5)} />
      <View style={{ position: 'absolute', left: MARGIN, right: MARGIN, bottom: 10 }}>
        <Title t={t} m={m} />
      </View>
    </View>
  );
}

export function PageOne({
  t,
  m,
  images,
  withEnding,
  label,
}: {
  t: ReportTheme;
  m: ReportModel;
  images: ReportImages;
  withEnding: boolean;
  /** The header's label; "GAME REPORT" when left out. */
  label?: string;
}) {
  const dark = t.name === 'dark';
  return (
    <Page size="LETTER" style={{ backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: PAGE_TOP, paddingBottom: PAGE_BOTTOM, paddingHorizontal: MARGIN }}>
      {dark ? <Hero t={t} m={m} images={images} /> : <Title t={t} m={m} />}
      <View style={{ marginTop: dark ? 10 : 16, gap: 13 }}>
        <OpeningHand t={t} m={m} images={images} />
        <ChartAndTable t={t} m={m} />
        <Tiles t={t} m={m} />
        {withEnding ? <EndingBand t={t} m={m} standalone /> : null}
        {withEnding && m.turnNote ? <TurnNote t={t} text={m.turnNote} /> : null}
        <Notes t={t} m={m} />
      </View>
      <Footer t={t} />
      <Header t={t} dateText={m.dateText} overArt={dark} label={label} />
    </Page>
  );
}
