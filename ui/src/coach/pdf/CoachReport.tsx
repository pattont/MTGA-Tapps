/**
 * The deck report document: page 1, the deck list and Combat & Resources when
 * asked, every listed game, the saved AI Coach answers, then each listed game
 * turn by turn when asked.
 */
import { Document } from '@react-pdf/renderer';
import type { ReportModel } from '../../share/pdf/model';
import { reportTheme } from '../../share/pdf/theme';
import { TurnPages } from '../../share/pdf/TurnPages';
import { CoachChrome, RUNNING_TOP } from './chrome';
import { CoachDeckPages } from './CoachDeckPages';
import { CoachLosses } from './CoachLosses';
import { CoachPageOne } from './CoachPageOne';
import { CoachReviews } from './CoachReviews';
import type { CoachReportModel } from './model';

/** One listed game's turn table: the game report's model for it, under its own heading. */
export interface CoachTurnTable {
  heading: string;
  report: ReportModel;
}

export function CoachReport({ model, turnTables = [] }: { model: CoachReportModel; turnTables?: CoachTurnTable[] }) {
  const t = reportTheme(model.theme, model.palette);
  return (
    <Document title={model.title} author="Tapps Tracker" creator="Tapps Tracker" producer="Tapps Tracker" language="en">
      <CoachPageOne t={t} m={model} />
      <CoachDeckPages t={t} m={model} />
      <CoachLosses t={t} m={model} />
      <CoachReviews t={t} m={model} />
      {turnTables
        .filter((table) => table.report.turns.length > 0)
        .map((table) => (
          <TurnPages
            key={table.heading}
            t={t}
            m={table.report}
            heading={table.heading}
            top={RUNNING_TOP}
            chrome={<CoachChrome t={t} m={model} />}
          />
        ))}
    </Document>
  );
}
