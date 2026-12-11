/** The games report document: the summary page, then every game. */
import { Document } from '@react-pdf/renderer';
import { reportTheme } from '../../share/pdf/theme';
import type { GamesReportModel } from '../gamesReportModel';
import { GameListPages } from './GameListPages';
import { SummaryPage } from './SummaryPage';

export function GamesReport({ model }: { model: GamesReportModel }) {
  const t = reportTheme(model.theme, model.palette);
  return (
    <Document title={model.title} author="Tapps Tracker" creator="Tapps Tracker" producer="Tapps Tracker" language="en">
      <SummaryPage t={t} m={model} />
      <GameListPages t={t} m={model} />
    </Document>
  );
}
