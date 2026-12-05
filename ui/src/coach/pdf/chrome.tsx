/**
 * What every page of the deck report carries: the footer (names hidden or
 * not, and "Tapps Tracker · tappstracker.com · n / N") and, after page 1, a
 * short running header. No links: the dashboard is on this computer only, so
 * the report cites dates and turns instead.
 */
import { Text, View } from '@react-pdf/renderer';
import { MARGIN } from '../../share/pdf/layout';
import { ColorPips, Wordmark } from '../../share/pdf/parts';
import type { ReportTheme } from '../../share/pdf/theme';
import type { CoachReportModel } from './model';

/** Space page 2 onward keeps for the running header, and every page for the footer. */
export const RUNNING_TOP = 62;
export const PAGE_ONE_TOP = 34;
export const FOOTER_SPACE = 48;

/** What the chrome reads from a report's model (the games report passes its own). */
export type ChromeFacts = Pick<CoachReportModel, 'footerNote' | 'deckTitle' | 'deckColors'>;

export function CoachFooter({ t, m }: { t: ReportTheme; m: Pick<ChromeFacts, 'footerNote'> }) {
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        left: MARGIN,
        right: MARGIN,
        bottom: 20,
        flexDirection: 'row',
        justifyContent: 'space-between',
        borderTopWidth: 0.75,
        borderTopColor: t.rowLine,
        paddingTop: 6,
      }}
    >
      <Text style={{ fontSize: 7.5, color: t.subtle }}>{m.footerNote}</Text>
      <Text
        style={{ fontSize: 7.5, color: t.subtle }}
        render={({ pageNumber, totalPages }) => `Tapps Tracker · tappstracker.com · ${pageNumber} / ${totalPages}`}
      />
    </View>
  );
}

/** `label` is the report's kind over every page ("DECK REPORT", "GAMES REPORT"). */
export function RunningHeader({ t, m, label = 'DECK REPORT' }: { t: ReportTheme; m: ChromeFacts; label?: string }) {
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        left: MARGIN,
        right: MARGIN,
        top: 22,
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingBottom: 6,
        borderBottomWidth: 0.75,
        borderBottomColor: t.rowLine,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1 }}>
        <Text style={{ fontSize: 7, fontWeight: 800, letterSpacing: 1.2, color: t.accent }}>{label}</Text>
        <Text style={{ fontSize: 8.5, fontWeight: 700, color: t.text, marginLeft: 8, marginRight: 5, maxLines: 1, textOverflow: 'ellipsis' }}>
          {m.deckTitle}
        </Text>
        <ColorPips colors={m.deckColors} size={8} />
      </View>
      <Wordmark t={t} size={11} />
    </View>
  );
}

/** The running header and the footer, for the pages after page 1. */
export function CoachChrome({ t, m, label }: { t: ReportTheme; m: ChromeFacts; label?: string }) {
  return (
    <>
      <CoachFooter t={t} m={m} />
      <RunningHeader t={t} m={m} label={label} />
    </>
  );
}

/** A section's small capital heading ("MATCHUPS (MOST FACED)"). */
export function Label({ t, children, right }: { t: ReportTheme; children: string; right?: string | null }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: 5 }} minPresenceAhead={40}>
      <Text style={{ fontSize: 7.5, fontWeight: 800, letterSpacing: 0.9, color: t.muted }}>{children.toUpperCase()}</Text>
      {right ? <Text style={{ fontSize: 7.5, color: t.subtle }}>{right}</Text> : null}
    </View>
  );
}
