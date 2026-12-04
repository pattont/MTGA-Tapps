/** Small pieces every page of the game report uses. */
import type { ReactNode } from 'react';
import { Circle, Defs, Line, Link, LinearGradient, Path, Rect, Stop, Svg, Text, View } from '@react-pdf/renderer';
import { Text as SvgText } from '@react-pdf/renderer';
import { BRAND_ICONS } from './brandIcons';
import { MANA_FONT, MANA_GLYPHS, TEXT_FONT } from './fonts';
import { MARGIN } from './layout';
import { MANA_BG, type ReportTheme } from './theme';

/** One W/U/B/R/G/C vector from the sidebar. */
export function ColorPip({ color, size }: { color: string; size: number }) {
  const shapes = BRAND_ICONS[color];
  if (!shapes) return null;
  return (
    <Svg viewBox="0 0 100 100" style={{ width: size, height: size }}>
      {shapes.map((shape, index) =>
        shape.kind === 'circle' ? (
          <Circle key={index} cx={50} cy={50} r={50} fill={shape.fill} />
        ) : (
          <Path key={index} d={shape.d ?? ''} fill={shape.fill} fillRule={shape.fillRule} />
        ),
      )}
    </Svg>
  );
}

export function ColorPips({ colors, size, gap = 1.5 }: { colors: string; size: number; gap?: number }) {
  if (!colors) return null;
  return (
    <View style={{ flexDirection: 'row' }}>
      {[...colors].map((color, index) => (
        <View key={`${color}${index}`} style={{ marginLeft: index ? gap : 0 }}>
          <ColorPip color={color} size={size} />
        </View>
      ))}
    </View>
  );
}

export function BrandPips({ size, gap }: { size: number; gap: number }) {
  return <ColorPips colors="WUBRG" size={size} gap={gap} />;
}

function glyph(key: string): string | null {
  const code = MANA_GLYPHS[key];
  return code === undefined ? null : String.fromCodePoint(code);
}

/** One cost symbol, drawn like mana-font's `.ms-cost`: the glyph on its colour's disc. */
function ManaPip({ symbol, size }: { symbol: string; size: number }) {
  const parts = symbol.toLowerCase().split('/');
  const disc = { width: size, height: size, borderRadius: size / 2, marginRight: 1 };
  const glyphStyle = { fontFamily: MANA_FONT, color: '#111111', lineHeight: 1 };
  if (parts.length === 2 && parts[1] !== 'p') {
    // Hybrid ({W/U}, {2/G}): the disc split corner to corner, a small glyph in each half.
    const [first, second] = parts;
    const a = glyph(first);
    const b = glyph(second);
    if (!a || !b) return null;
    // The split runs from the bottom-left to the top-right of the disc, like
    // mana-font's 135° gradient: the first symbol's colour above it.
    const r = size / 2;
    const d = r / Math.SQRT2;
    const from = `${(r - d).toFixed(2)},${(r + d).toFixed(2)}`;
    const to = `${(r + d).toFixed(2)},${(r - d).toFixed(2)}`;
    return (
      <View style={{ ...disc, position: 'relative' }}>
        <Svg viewBox={`0 0 ${size} ${size}`} style={{ position: 'absolute', left: 0, top: 0, width: size, height: size }}>
          <Path d={`M${from} A${r},${r} 0 0 1 ${to} Z`} fill={MANA_BG[first] ?? MANA_BG.c} />
          <Path d={`M${from} A${r},${r} 0 0 0 ${to} Z`} fill={MANA_BG[second] ?? MANA_BG.c} />
        </Svg>
        <Text style={{ ...glyphStyle, position: 'absolute', left: size * 0.12, top: size * 0.08, fontSize: size * 0.42 }}>{a}</Text>
        <Text style={{ ...glyphStyle, position: 'absolute', left: size * 0.5, top: size * 0.48, fontSize: size * 0.42 }}>{b}</Text>
      </View>
    );
  }
  // Phyrexian ({W/P}) is the Phyrexian glyph on the colour's disc.
  const key = parts.length === 2 ? 'p' : parts[0];
  const colour = parts[0];
  const mark = glyph(key);
  if (!mark) {
    return (
      <View style={{ ...disc, backgroundColor: MANA_BG.c, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ fontFamily: TEXT_FONT, fontSize: size * 0.55, fontWeight: 700, color: '#111111' }}>{symbol}</Text>
      </View>
    );
  }
  return (
    <View style={{ ...disc, backgroundColor: MANA_BG[colour] ?? MANA_BG.c, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ ...glyphStyle, fontSize: size * 0.72 }}>{mark}</Text>
    </View>
  );
}

/** A printed cost ("{1}{U}{U}") as pips; nothing for a land or an unknown cost. */
export function ManaCost({ cost, size }: { cost: string | undefined; size: number }) {
  const symbols = [...String(cost ?? '').matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
  if (!symbols.length) return null;
  return (
    <View style={{ flexDirection: 'row', marginRight: 2.5 }}>
      {symbols.map((symbol, index) => (
        <ManaPip key={index} symbol={symbol} size={size} />
      ))}
    </View>
  );
}

/** "Tapps Tracker" with the sidebar's gradient, as real (selectable) text. */
export function Wordmark({ t, size }: { t: ReportTheme; size: number }) {
  const width = size * 7.3;
  const height = size * 1.3;
  const id = `wordmark-${t.name}`;
  return (
    <Svg style={{ width, height }} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={t.wordmark[0]} />
          <Stop offset="0.55" stopColor={t.wordmark[1]} />
          <Stop offset="1" stopColor={t.wordmark[2]} />
        </LinearGradient>
      </Defs>
      <SvgText x="0" y={size * 1.0} fill={`url(#${id})`} style={{ fontFamily: TEXT_FONT, fontSize: size, fontWeight: 800 }}>
        Tapps Tracker
      </SvgText>
    </Svg>
  );
}

/**
 * The brand header, drawn on every page: the wordmark and the five mana
 * symbols, then "GAME REPORT" (`label`: "MATCH REPORT" in a whole match's
 * file), the date and "Page x of y", counted through the whole file. Fixed
 * and placed absolutely, so a page that runs on (a long note, a long game)
 * keeps it.
 */
export function Header({
  t,
  dateText,
  overArt = false,
  label = 'GAME REPORT',
}: {
  t: ReportTheme;
  dateText: string;
  overArt?: boolean;
  label?: string;
}) {
  return (
    <>
      {/* The rule under the header; not over the dark theme's card art on a game's page 1. */}
      <View
        fixed
        style={{ position: 'absolute', left: MARGIN, right: MARGIN, top: 80 }}
        render={({ subPageNumber }) =>
          overArt && subPageNumber === 1 ? null : <View style={{ height: 0.75, backgroundColor: t.border }} />
        }
      />
      <View
        fixed
        style={{
          position: 'absolute',
          left: MARGIN,
          right: MARGIN,
          top: 26,
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
        }}
      >
        <View>
          <Wordmark t={t} size={19} />
          <View style={{ marginTop: 5 }}>
            <BrandPips size={13.5} gap={5} />
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: 7.5, fontWeight: 700, letterSpacing: 1.1, color: t.label }}>{label}</Text>
          {dateText ? <Text style={{ fontSize: 11, fontWeight: 600, color: t.text, marginTop: 3 }}>{dateText}</Text> : null}
          <Text
            style={{ fontSize: 8, color: t.name === 'dark' ? '#bfc8d2' : t.subtle, marginTop: 3 }}
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
          />
        </View>
      </View>
    </>
  );
}

/** The brand footer on every page, with tappstracker.com as a real link. */
export function Footer({ t }: { t: ReportTheme }) {
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        left: MARGIN,
        right: MARGIN,
        bottom: 22,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 7,
        borderWidth: 0.75,
        borderColor: t.border,
        backgroundColor: t.footer,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <BrandPips size={10} gap={2.5} />
        <Text style={{ marginLeft: 8, fontSize: 9.5, fontWeight: 800, color: t.accentStrong }}>Tapps Tracker</Text>
        <Text style={{ marginLeft: 8, fontSize: 9.5, color: t.muted }}>Free MTG Arena tracker</Text>
      </View>
      <Link
        src="https://tappstracker.com"
        style={{
          fontSize: 9.5,
          fontWeight: 700,
          color: t.linkText,
          textDecoration: 'none',
          paddingVertical: 3.5,
          paddingHorizontal: 10,
          borderRadius: 10,
          borderWidth: 0.75,
          borderColor: t.linkBorder,
          backgroundColor: t.linkBg,
        }}
      >
        tappstracker.com
      </Link>
    </View>
  );
}

export function SectionHead({ t, title, right }: { t: ReportTheme; title: string; right?: string | null }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 6 }} minPresenceAhead={60}>
      <Text style={{ fontSize: 11, fontWeight: 700, color: t.text }}>{title}</Text>
      {right ? <Text style={{ fontSize: 9, fontWeight: 600, color: t.muted, maxWidth: 360, textAlign: 'right' }}>{right}</Text> : null}
    </View>
  );
}

export function Box({ t, width, children }: { t: ReportTheme; width: number | string; children: ReactNode }) {
  return (
    <View style={{ width, padding: 10, borderWidth: 0.75, borderColor: t.border, borderRadius: 7, backgroundColor: t.panel }}>
      {children}
    </View>
  );
}

export function LegendLine({ color, dashed, label, t }: { color: string; dashed: boolean; label: string; t: ReportTheme }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 10 }}>
      <Svg style={{ width: 13, height: 3 }} viewBox="0 0 13 3">
        <Line x1={0} x2={13} y1={1.5} y2={1.5} stroke={color} strokeWidth={2} strokeDasharray={dashed ? '4 2.5' : undefined} />
      </Svg>
      <Text style={{ fontSize: 8, color: t.muted, marginLeft: 4, maxWidth: 110, maxLines: 1, textOverflow: 'ellipsis' }}>{label}</Text>
    </View>
  );
}

/**
 * A soft fade in vector shapes, in place of a CSS mask. react-pdf's SVG
 * gradients drew nothing once a stop had stopOpacity, so the fade is a stack
 * of rectangles that all reach the solid edge: each adds a little opacity and
 * the stack sums to the target curve, with no two edges meeting (no seams).
 * Clear layers are skipped because react-pdf reads fillOpacity={0} as unset,
 * that is, opaque.
 */
export function Fade({
  width,
  height,
  x = 0,
  y = 0,
  w,
  h,
  axis,
  solidAt,
  curve,
  color,
  steps = 40,
}: {
  width: number;
  height: number;
  x?: number;
  y?: number;
  w: number;
  h: number;
  axis: 'x' | 'y';
  solidAt: 'start' | 'end';
  curve: (u: number) => number;
  color: string;
  steps?: number;
}) {
  const rects: ReactNode[] = [];
  let previous = 0;
  for (let k = 1; k <= steps; k += 1) {
    const u = (k - 0.5) / steps;
    const target = Math.min(1, Math.max(0, curve(u)));
    if (target <= previous) continue;
    const alpha = previous >= 1 ? 0 : 1 - (1 - target) / (1 - previous);
    previous = target;
    if (alpha < 0.004) continue;
    const from = (k - 1) / steps;
    if (axis === 'x') {
      const span = w * (1 - from);
      const rx = solidAt === 'end' ? x + w * from : x;
      rects.push(<Rect key={k} x={rx} y={y} width={span} height={h} fill={color} fillOpacity={alpha} />);
    } else {
      const span = h * (1 - from);
      const ry = solidAt === 'end' ? y + h * from : y;
      rects.push(<Rect key={k} x={x} y={ry} width={w} height={span} fill={color} fillOpacity={alpha} />);
    }
  }
  return (
    <Svg style={{ position: 'absolute', left: 0, top: 0, width, height }} viewBox={`0 0 ${width} ${height}`}>
      {rects}
    </Svg>
  );
}

