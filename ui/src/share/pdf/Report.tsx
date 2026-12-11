/** The game report document: page 1, the saved AI Coach answer when included, then the turn by turn when the game has a timeline. */
import { Document } from '@react-pdf/renderer';
import type { ReportImages } from './images';
import type { ReportModel } from './model';
import { PageOne } from './PageOne';
import { ReviewPages } from './ReviewPages';
import { reportTheme } from './theme';
import { TurnPages } from './TurnPages';

export function GameReport({ model, images }: { model: ReportModel; images: ReportImages }) {
  const t = reportTheme(model.theme, model.palette);
  const hasTurns = model.turns.length > 0;
  return (
    <Document title={model.title} author="Tapps Tracker" creator="Tapps Tracker" producer="Tapps Tracker" language="en">
      <PageOne t={t} m={model} images={images} withEnding={!hasTurns} />
      {model.review ? <ReviewPages t={t} m={model} /> : null}
      {hasTurns ? <TurnPages t={t} m={model} /> : null}
    </Document>
  );
}
