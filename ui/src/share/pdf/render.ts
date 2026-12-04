/** Draws a report model into PDF bytes. */
import { createElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import type { ReactElement } from 'react';
import { registerReportFonts, type FontSources } from './fonts';
import type { ReportImages } from './images';
import { MatchReport } from './MatchReport';
import type { MatchReportModel } from './matchModel';
import type { ReportModel } from './model';
import { GameReport } from './Report';

export function documentOf(model: ReportModel, images: ReportImages): ReactElement<DocumentProps> {
  return createElement(GameReport, { model, images }) as unknown as ReactElement<DocumentProps>;
}

export function matchDocumentOf(model: MatchReportModel, images: ReportImages): ReactElement<DocumentProps> {
  return createElement(MatchReport, { model, images }) as unknown as ReactElement<DocumentProps>;
}

export async function renderReportBlob(model: ReportModel, images: ReportImages, fonts: FontSources): Promise<Blob> {
  registerReportFonts(fonts);
  return pdf(documentOf(model, images)).toBlob();
}

export async function renderMatchBlob(model: MatchReportModel, images: ReportImages, fonts: FontSources): Promise<Blob> {
  registerReportFonts(fonts);
  return pdf(matchDocumentOf(model, images)).toBlob();
}
