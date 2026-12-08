import { CoachReportForm, type CoachDialogStart } from '../coach/CoachReportDialog';

/**
 * The deck Share dialog's PDF tab: the Deck Report's own choices and Download
 * row (`CoachReportForm`), for this deck alone, so the PDF is the one the Deck
 * Report button on All Decks and All Games makes. The choices scroll; the
 * Download row stays at the dialog's foot.
 */
export function DeckReportTab({ deck, start, onBusyChange }: { deck: string; start: CoachDialogStart; onBusyChange: (busy: boolean) => void }) {
  return (
    <div className="coach-host deck-share-report">
      <CoachReportForm decks={[deck]} start={start} fixedDeck onBusyChange={onBusyChange} />
    </div>
  );
}
