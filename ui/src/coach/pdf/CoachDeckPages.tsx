/**
 * The deck report's deck pages, right after page 1: the deck list (type
 * tiles, the mana curve, the cards under their types in columns, then the
 * sideboard) and Combat & Resources, under the list's last page when it fits
 * there, else on a page of its own. Every line is drawn at the height
 * `deckPages.ts` cut the pages with, so nothing runs over a page.
 */
import { Page, Text, View } from '@react-pdf/renderer';
import { TEXT_FONT } from '../../share/pdf/fonts';
import { CONTENT_W, MARGIN } from '../../share/pdf/layout';
import { ColorPips, ManaCost } from '../../share/pdf/parts';
import type { ReportTheme } from '../../share/pdf/theme';
import type { InteractionText } from '../../combatResources';
import { CoachChrome, FOOTER_SPACE, RUNNING_TOP } from './chrome';
import {
  CARD_LINE_H,
  COLUMN_GAP,
  COMBAT_BORDER,
  COMBAT_COLUMN_GAP,
  COMBAT_COLUMN_W,
  COMBAT_EXTRA_SIZE,
  COMBAT_GROUP_GAP,
  COMBAT_HEAD_H,
  COMBAT_LABEL_SIZE,
  COMBAT_LINE_H,
  COMBAT_NOTE_H,
  COMBAT_PAD_X,
  COMBAT_ROW_PAD,
  COMBAT_TITLE_H,
  DECK_TITLE_H,
  DECK_TITLE_RUN_ON_H,
  DECK_TOP_GAP,
  DECK_TOP_H,
  GROUP_HEAD_H,
  SECTION_GAP,
  SECTION_HEAD_H,
  type CombatGroupBox,
  type CombatModel,
  type DeckListLine,
  type DeckListModel,
  type DeckListPage,
  type DeckListSection,
} from './deckPages';
import type { CoachReportModel } from './model';

/** The tiles take this share of the row; the mana curve the rest. */
const TILES_SHARE = 0.54;
const TOP_GAP = 14;
const TILE_GAP = 6;
const TILES_PER_ROW = 4;
const TILE_H = (DECK_TOP_H - TILE_GAP) / 2;
/** The curve's bars at most this tall. */
const BAR_MAX_H = 38;

function pageStyle(t: ReportTheme) {
  return { backgroundColor: t.bg, color: t.text, fontFamily: TEXT_FONT, paddingTop: RUNNING_TOP, paddingBottom: FOOTER_SPACE, paddingHorizontal: MARGIN } as const;
}

function DeckTitle({ t, m, deck, first }: { t: ReportTheme; m: CoachReportModel; deck: DeckListModel; first: boolean }) {
  if (!first) {
    return (
      <View style={{ height: DECK_TITLE_RUN_ON_H, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Text style={{ fontSize: 11, fontWeight: 800, color: t.text }}>Deck list (continued)</Text>
        <Text style={{ fontSize: 8, color: t.muted }}>{deck.countLine}</Text>
      </View>
    );
  }
  return (
    <View style={{ height: DECK_TITLE_H, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <View style={{ flexShrink: 1, paddingRight: 16 }}>
        <Text style={{ fontSize: 15, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>Deck list</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
          <Text style={{ fontSize: 9, fontWeight: 600, color: t.muted, maxLines: 1, textOverflow: 'ellipsis', marginRight: 5, flexShrink: 1 }}>{deck.deck}</Text>
          <ColorPips colors={m.deckColors} size={8.5} gap={1.5} />
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', marginTop: 4 }}>
        <Text style={{ fontSize: 9, fontWeight: 600, color: t.text }}>{deck.countLine}</Text>
        <SpellColors t={t} deck={deck} />
      </View>
    </View>
  );
}

/** "Colors your spells ask for" with each color's share, most first, under the count line (the deck page's figures). */
function SpellColors({ t, deck }: { t: ReportTheme; deck: DeckListModel }) {
  if (!deck.curve.colors.length) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 5 }}>
      <Text style={{ fontSize: 7.5, color: t.muted, marginRight: 4 }}>Colors your spells ask for</Text>
      {deck.curve.colors.map((entry) => (
        <View key={entry.color} style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 5 }}>
          <ColorPips colors={entry.color} size={7.5} />
          <Text style={{ fontSize: 7.5, fontWeight: 700, color: t.text, marginLeft: 2 }}>{`${entry.share}%`}</Text>
        </View>
      ))}
    </View>
  );
}

/** The copies of each type, four tiles a row. */
function TypeTiles({ t, deck, width }: { t: ReportTheme; deck: DeckListModel; width: number }) {
  const tileW = (width - TILE_GAP * (TILES_PER_ROW - 1)) / TILES_PER_ROW;
  return (
    <View style={{ width, height: DECK_TOP_H, flexDirection: 'row', flexWrap: 'wrap', alignContent: 'flex-start' }}>
      {deck.tiles.map((tile, index) => (
        <View
          key={tile.label}
          style={{
            width: tileW,
            height: TILE_H,
            marginLeft: index % TILES_PER_ROW ? TILE_GAP : 0,
            marginTop: index >= TILES_PER_ROW ? TILE_GAP : 0,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderWidth: 0.75,
            borderColor: t.border,
            borderRadius: 6,
            backgroundColor: t.surface,
          }}
        >
          <Text style={{ fontSize: 14, fontWeight: 800, color: tile.label === 'Lands' ? t.muted : t.text, letterSpacing: -0.2 }}>{String(tile.count)}</Text>
          <Text style={{ fontSize: 7, fontWeight: 600, color: t.muted, marginTop: 2, maxLines: 1 }}>{tile.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Copies by mana value, 0 to 7+, lands left out: plain rectangles under their counts. */
function ManaCurve({ t, deck, width }: { t: ReportTheme; deck: DeckListModel; width: number }) {
  const { bars, max, average, note } = deck.curve;
  const inner = width - 20;
  const gap = 5;
  const barW = (inner - gap * (bars.length - 1)) / bars.length;
  return (
    <View
      style={{
        width,
        height: DECK_TOP_H,
        paddingVertical: 6,
        paddingHorizontal: 10,
        borderWidth: 0.75,
        borderColor: t.border,
        borderRadius: 6,
        backgroundColor: t.surface,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 6.5, fontWeight: 700, letterSpacing: 0.5, color: t.muted }}>MANA CURVE</Text>
        <Text style={{ fontSize: 6.8, color: t.subtle }}>{average ?? 'Nonland cards, copies counted'}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: BAR_MAX_H + 10, marginTop: 3 }}>
        {bars.map((bar, index) => {
          const height = max ? (bar.count / max) * BAR_MAX_H : 0;
          return (
            <View key={bar.label} style={{ width: barW, marginLeft: index ? gap : 0, alignItems: 'center', justifyContent: 'flex-end', height: BAR_MAX_H + 10 }}>
              <Text style={{ fontSize: 6.8, fontWeight: 700, color: bar.count ? t.text : t.faint, marginBottom: 1.5 }}>{String(bar.count)}</Text>
              <View
                style={{
                  width: barW,
                  height: bar.count ? Math.max(2, height) : 1,
                  backgroundColor: bar.count ? t.accent : t.rowLine,
                  borderTopLeftRadius: bar.count ? 2 : 0,
                  borderTopRightRadius: bar.count ? 2 : 0,
                }}
              />
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', borderTopWidth: 0.75, borderTopColor: t.border, paddingTop: 2 }}>
        {bars.map((bar, index) => (
          <Text key={bar.label} style={{ width: barW, marginLeft: index ? gap : 0, fontSize: 6.8, color: t.muted, textAlign: 'center' }}>
            {bar.label}
          </Text>
        ))}
      </View>
      {note ? <Text style={{ fontSize: 6.5, color: t.subtle, marginTop: 1 }}>{note}</Text> : null}
    </View>
  );
}

function Line({ t, line }: { t: ReportTheme; line: DeckListLine }) {
  if (line.kind === 'heading') {
    return (
      <View style={{ height: GROUP_HEAD_H, justifyContent: 'flex-end' }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 0.75, borderBottomColor: t.border, paddingBottom: 2 }}>
          <Text style={{ fontSize: 7.5, fontWeight: 800, letterSpacing: 0.6, color: t.muted }}>
            {line.continued ? `${line.label.toUpperCase()} (CONTINUED)` : line.label.toUpperCase()}
          </Text>
          {line.continued ? null : <Text style={{ fontSize: 7.5, fontWeight: 700, color: t.subtle }}>{String(line.count)}</Text>}
        </View>
      </View>
    );
  }
  const { card } = line;
  return (
    <View style={{ height: CARD_LINE_H, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 0.5, borderBottomColor: t.rowLine }}>
      <Text style={{ width: 15, fontSize: 8, fontWeight: 700, color: t.text, textAlign: 'right', paddingRight: 5 }}>{String(card.quantity)}</Text>
      <Text style={{ flexGrow: 1, flexBasis: 0, fontSize: 8, color: t.text, maxLines: 1, textOverflow: 'ellipsis', paddingRight: 4 }}>{card.name}</Text>
      {card.cost ? (
        <View style={{ flexShrink: 0 }}>
          <ManaCost cost={card.cost} size={7.4} />
        </View>
      ) : null}
    </View>
  );
}

function Section({ t, section, columns }: { t: ReportTheme; section: DeckListSection; columns: number }) {
  const width = (CONTENT_W - COLUMN_GAP * (columns - 1)) / columns;
  return (
    <View wrap={false} style={{ height: section.height }}>
      {section.heading ? (
        <View style={{ height: SECTION_HEAD_H, flexDirection: 'row', alignItems: 'flex-end', paddingBottom: 3 }}>
          <Text style={{ fontSize: 10.5, fontWeight: 800, color: t.text }}>{section.heading}</Text>
          {section.count !== null ? <Text style={{ fontSize: 8.5, color: t.muted, marginLeft: 6 }}>{`${section.count} cards`}</Text> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: 'row' }}>
        {section.columns.map((column, index) => (
          <View key={index} style={{ width, marginLeft: index ? COLUMN_GAP : 0 }}>
            {column.map((line, row) => (
              <Line key={row} t={t} line={line} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

function Extra({ t, text, align }: { t: ReportTheme; text: InteractionText | null; align: 'right' }) {
  if (!text) {
    return <Text style={{ height: COMBAT_LINE_H, fontSize: COMBAT_LABEL_SIZE, color: t.faint, textAlign: align }}>—</Text>;
  }
  const extra = text.drawn !== null ? `(${text.drawn} drawn)` : text.share !== null ? `(${text.share})` : null;
  return (
    <>
      <Text style={{ height: COMBAT_LINE_H, fontSize: COMBAT_LABEL_SIZE, fontWeight: 600, color: t.text, textAlign: align }}>{text.value}</Text>
      {extra ? <Text style={{ height: COMBAT_LINE_H, fontSize: COMBAT_EXTRA_SIZE, color: t.subtle, textAlign: align }}>{extra}</Text> : null}
    </>
  );
}

function CombatGroup({ t, group }: { t: ReportTheme; group: CombatGroupBox }) {
  const head = { fontSize: 7, fontWeight: 700, color: t.muted } as const;
  return (
    <View
      wrap={false}
      style={{ height: group.height, borderWidth: COMBAT_BORDER, borderColor: t.border, borderRadius: 5, backgroundColor: t.panel }}
    >
      <View
        style={{
          height: COMBAT_HEAD_H,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: COMBAT_PAD_X,
          backgroundColor: t.surface,
          borderBottomWidth: 0.75,
          borderBottomColor: t.border,
          borderTopLeftRadius: 5,
          borderTopRightRadius: 5,
        }}
      >
        <Text style={{ ...head, flexGrow: 1, flexBasis: 0, color: t.text, fontWeight: 800 }}>{group.title}</Text>
        <Text style={{ ...head, width: group.youW, textAlign: 'right' }}>You</Text>
        <Text style={{ ...head, width: group.oppW, textAlign: 'right' }}>Opp</Text>
      </View>
      {group.rows.map((row, index) => (
        <View
          key={index}
          style={{
            height: row.height,
            flexDirection: 'row',
            paddingHorizontal: COMBAT_PAD_X,
            paddingTop: COMBAT_ROW_PAD / 2,
            borderTopWidth: index ? 0.5 : 0,
            borderTopColor: t.rowLine,
          }}
        >
          <View style={{ width: group.labelW, marginRight: 4 }}>
            {row.label.map((text) => (
              <Text key={text} style={{ height: COMBAT_LINE_H, fontSize: COMBAT_LABEL_SIZE, color: t.muted }}>
                {text}
              </Text>
            ))}
          </View>
          <View style={{ width: group.youW }}>
            <Extra t={t} text={row.you} align="right" />
          </View>
          <View style={{ width: group.oppW }}>
            <Extra t={t} text={row.opp} align="right" />
          </View>
        </View>
      ))}
    </View>
  );
}

/** Combat & Resources: the title and sub line, three columns of group tables, the old-count note. */
export function CombatBlock({ t, combat }: { t: ReportTheme; combat: CombatModel }) {
  return (
    <View wrap={false} style={{ height: combat.height }}>
      <View style={{ height: COMBAT_TITLE_H }}>
        <Text style={{ fontSize: 13, fontWeight: 800, color: t.text, letterSpacing: -0.2 }}>{'Combat & Resources'}</Text>
        <Text style={{ fontSize: 8, color: t.muted, marginTop: 3 }}>{combat.subLine}</Text>
      </View>
      <View style={{ flexDirection: 'row' }}>
        {combat.columns.map((column, index) => (
          <View key={index} style={{ width: COMBAT_COLUMN_W, marginLeft: index ? COMBAT_COLUMN_GAP : 0 }}>
            {column.map((group, row) => (
              <View key={group.title} style={{ marginTop: row ? COMBAT_GROUP_GAP : 0 }}>
                <CombatGroup t={t} group={group} />
              </View>
            ))}
          </View>
        ))}
      </View>
      {combat.note ? (
        <View style={{ height: COMBAT_NOTE_H, justifyContent: 'flex-end' }}>
          <Text style={{ fontSize: 7.5, color: t.subtle }}>
            <Text style={{ fontWeight: 700, color: t.muted }}>Old count </Text>
            {combat.note}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function DeckPage({ t, m, deck, page, last }: { t: ReportTheme; m: CoachReportModel; deck: DeckListModel; page: DeckListPage; last: boolean }) {
  const tilesW = (CONTENT_W - TOP_GAP) * TILES_SHARE;
  const curveW = CONTENT_W - TOP_GAP - tilesW;
  return (
    <Page size="LETTER" style={pageStyle(t)}>
      <DeckTitle t={t} m={m} deck={deck} first={page.first} />
      {page.first ? (
        <View style={{ flexDirection: 'row', marginBottom: DECK_TOP_GAP }}>
          <TypeTiles t={t} deck={deck} width={tilesW} />
          <View style={{ marginLeft: TOP_GAP }}>
            <ManaCurve t={t} deck={deck} width={curveW} />
          </View>
        </View>
      ) : null}
      {page.sections.map((section, index) => (
        <View key={index} style={{ marginTop: index ? SECTION_GAP : 0 }}>
          <Section t={t} section={section} columns={deck.columns} />
        </View>
      ))}
      {last && m.combat && !m.combatOwnPage ? (
        <View style={{ marginTop: SECTION_GAP }}>
          <CombatBlock t={t} combat={m.combat} />
        </View>
      ) : null}
      <CoachChrome t={t} m={m} />
    </Page>
  );
}

/** The deck list's pages, then Combat & Resources (under them, or on its own page). */
export function CoachDeckPages({ t, m }: { t: ReportTheme; m: CoachReportModel }) {
  const deck = m.deckList;
  return (
    <>
      {deck
        ? deck.pages.map((page, index) => <DeckPage key={index} t={t} m={m} deck={deck} page={page} last={index === deck.pages.length - 1} />)
        : null}
      {m.combat && m.combatOwnPage ? (
        <Page size="LETTER" style={pageStyle(t)}>
          <CombatBlock t={t} combat={m.combat} />
          <CoachChrome t={t} m={m} />
        </Page>
      ) : null}
    </>
  );
}
