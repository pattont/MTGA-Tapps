/** Draws a selected-games report model into PDF bytes. */
import { createElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import type { ReactElement } from 'react';
import { registerReportFonts, type FontSources } from '../../share/pdf/fonts';
import type { ReportImages } from '../../share/pdf/images';
import { SelectedGamesReport } from './SelectedGamesReport';
import type { SelectedReportModel } from './selectedModel';

export function selectedDocumentOf(model: SelectedReportModel, images: ReportImages): ReactElement<DocumentProps> {
  return createElement(SelectedGamesReport, { model, images }) as unknown as ReactElement<DocumentProps>;
}

export async function renderSelectedBlob(model: SelectedReportModel, images: ReportImages, fonts: FontSources): Promise<Blob> {
  registerReportFonts(fonts);
  return pdf(selectedDocumentOf(model, images)).toBlob();
}
