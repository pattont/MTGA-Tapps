import { ClipboardList } from 'lucide-react';

/**
 * The deck Share dialog's PDF tab. For now it opens the page's Deck Report
 * dialog (closing Share first); the report's options will move in here.
 * Keep this component the tab's whole body, so that swap stays one place.
 */
export function DeckReportTab({ onOpenReport }: { onOpenReport: () => void }) {
  return (
    <div className="deck-share-report">
      <p>A PDF of this deck&apos;s results: record, matchups, every game with your notes.</p>
      <button type="button" className="deck-export-button deck-report-button" onClick={onOpenReport}>
        <ClipboardList aria-hidden="true" />
        Open Deck Report options
      </button>
    </div>
  );
}
