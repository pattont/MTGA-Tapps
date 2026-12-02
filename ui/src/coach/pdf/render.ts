/** Draws a coach report model into PDF bytes. */
import { createElement } from 'react';
import { pdf, type DocumentProps } from '@react-pdf/renderer';
import type { ReactElement } from 'react';
import { registerReportFonts, type FontSources } from '../../share/pdf/fonts';
import { CoachReport, type CoachTurnTable } from './CoachReport';
import type { CoachReportModel } from './model';

export function coachDocumentOf(model: CoachReportModel, turnTables: CoachTurnTable[] = []): ReactElement<DocumentProps> {
  return createElement(CoachReport, { model, turnTables }) as unknown as ReactElement<DocumentProps>;
}

export async function renderCoachBlob(model: CoachReportModel, turnTables: CoachTurnTable[], fonts: FontSources): Promise<Blob> {
  registerReportFonts(fonts);
  return pdf(coachDocumentOf(model, turnTables)).toBlob();
}
