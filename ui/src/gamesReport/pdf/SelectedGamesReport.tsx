/**
 * The selected-games report: the Games Report's summary page and game list
 * over exactly the picked games, then each game's own report in the list's
 * order, composed as a whole match's file composes its games (its page 1, its
 * saved AI Coach answer when included, its turn by turn when ticked), each
 * headed with its place among the picked games. The page numbers run through
 * the whole file.
 */
import type { ReactElement } from 'react';
import { Document } from '@react-pdf/renderer';
import type { ReportImages } from '../../share/pdf/images';
import { PageOne } from '../../share/pdf/PageOne';
import { Footer, Header } from '../../share/pdf/parts';
import { ReviewPages } from '../../share/pdf/ReviewPages';
import { reportTheme } from '../../share/pdf/theme';
import { TurnPages } from '../../share/pdf/TurnPages';
import { GameListPages } from './GameListPages';
import type { SelectedReportModel } from './selectedModel';
import { SummaryPage } from './SummaryPage';

export function SelectedGamesReport({ model, images }: { model: SelectedReportModel; images: ReportImages }) {
  const { list } = model;
  const t = reportTheme(list.theme, list.palette);
  const pages: ReactElement[] = [<SummaryPage key="summary" t={t} m={list} />, <GameListPages key="list" t={t} m={list} />];
  for (const { gameId, number, of, report, turns } of model.games) {
    const place = `Game ${number} of ${of}`;
    // The game's place on every one of its pages, so its page 1 and turn by turn read as one game's.
    const label = `GAMES REPORT · ${place.toUpperCase()}`;
    pages.push(<PageOne key={`${gameId}-1`} t={t} m={report} images={images} withEnding={!turns} label={label} />);
    if (report.review) pages.push(<ReviewPages key={`${gameId}-ai`} t={t} m={report} heading={`${place} · AI Coach`} label={label} />);
    if (turns) {
      pages.push(
        <TurnPages
          key={`${gameId}-turns`}
          t={t}
          m={report}
          heading={`${place} · Turn by Turn`}
          chrome={
            <>
              <Footer t={t} />
              <Header t={t} dateText={report.dateText} label={label} />
            </>
          }
        />,
      );
    }
  }
  return (
    <Document title={list.title} author="Tapps Tracker" creator="Tapps Tracker" producer="Tapps Tracker" language="en">
      {pages}
    </Document>
  );
}
