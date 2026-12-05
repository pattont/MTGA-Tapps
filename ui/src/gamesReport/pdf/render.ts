/** Draws a games report model into PDF bytes. */
import { createElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import type { ReactElement } from 'react';
import { registerReportFonts, type FontSources } from '../../share/pdf/fonts';
import type { GamesReportModel } from '../gamesReportModel';
import { GamesReport } from './GamesReport';

export function gamesDocumentOf(model: GamesReportModel): ReactElement<DocumentProps> {
  return createElement(GamesReport, { model }) as unknown as ReactElement<DocumentProps>;
}

export async function renderGamesBlob(model: GamesReportModel, fonts: FontSources): Promise<Blob> {
  registerReportFonts(fonts);
  return pdf(gamesDocumentOf(model)).toBlob();
}
