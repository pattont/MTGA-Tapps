/** The deck's posts and picture share the page's filters. The report has its own choices. */
import { use, useEffect, useMemo, useState } from 'react';
import type { DeckDetail, DeckShare, SnapshotFilters } from '../api';
import { PRODUCT_DOMAIN, PRODUCT_NAME } from '../branding';
import { DeckModal } from '../components/DeckModal';
import { readGrouping } from '../opponentGrid';
import { deckPictureFileBase } from '../share/fileName';
import { shareTabs, type ShareTab } from '../share/sharePrefs';
import { ShareTabs } from '../share/ShareTabs';
import { usePostDrafts } from '../share/usePostDrafts';
import { PostField } from '../share/PostField';
import { deckShareFacts } from './deckFacts';
import { deckSuggestions, deckSummaryParts } from './deckTemplates';
import { DeckPictureBlock } from './DeckPictureBlock';
import { DeckReportTab } from './DeckReportTab';
import '../share/share.css';
import './deckShare.css';

/** The picture's top right line. */
export const PICTURE_BRAND_LINE = `${PRODUCT_NAME} · ${PRODUCT_DOMAIN}`;

function todayIso(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export default function DeckShareDialog({
  detail,
  filters,
  share,
  returnFocus,
  onClose,
  onReady,
}: {
  detail: DeckDetail;
  filters: SnapshotFilters;
  /** The picture's list (`/api/deck/share`), started when Share was clicked; null when it could not be read. */
  share: Promise<DeckShare | null>;
  returnFocus: HTMLElement | null;
  onClose: () => void;
  /** Called once the dialog is on screen (the page's Share button stops showing it is busy). */
  onReady?: () => void;
}) {
  const stored = use(share);
  // Read once: the page refreshes its payload while the dialog is open.
  const [facts] = useState(() => deckShareFacts(detail, filters, readGrouping()));
  const [deckList] = useState(() => (detail.deck_export.available ? detail.deck_export.text : null));
  useEffect(() => {
    onReady?.();
  }, [onReady]);

  const [tabs] = useState(() => shareTabs('deck'));
  const [tab, setTab] = useState(tabs[0]);
  // The report's choices are read from the tracker: only once the PDF tab is opened.
  const [reportOpened, setReportOpened] = useState(tab === 'pdf');
  const [busy, setBusy] = useState(false);
  // The page's filters, as the Deck Report dialog starts from them.
  const [reportStart] = useState(() => ({ deck: detail.deck_name, format: filters.format, days: filters.days, since: filters.since, until: filters.until }));

  function openTab(next: ShareTab) {
    if (busy) return;
    setTab(next);
    if (next === 'pdf') setReportOpened(true);
  }
  const list = useMemo(() => deckSuggestions(facts), [facts]);
  const { post } = usePostDrafts(tab, list);

  const summary = deckSummaryParts(facts);
  const header = useMemo(
    () => ({ name: facts.deck, colors: facts.colors, line: summary.join(' · '), brand: PICTURE_BRAND_LINE }),
    // The facts are read once; the summary follows them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [facts],
  );
  const fileBase = deckPictureFileBase({ deck: detail.deck_name, date: stored?.list_date ?? todayIso() });

  const subtitle = (
    <p className="share-summary deck-share-summary">
      <span className="deck-share-summary-deck">{facts.deck}</span>
      {summary.map((part) => (
        <span key={part} className="deck-share-summary-part">
          <span className="share-sep" aria-hidden="true">
            ·
          </span>
          {part}
        </span>
      ))}
    </p>
  );

  return (
    <DeckModal title="Share this deck" subtitle={subtitle} busy={busy} onClose={onClose} returnFocus={returnFocus} className="share-modal deck-share-modal">
      <ShareTabs prefix="deck-share" tabs={tabs} tab={tab} onChange={openTab} busy={busy} />

      <div className="share-panels">
        {tabs.length > 1 && (
          <section className="share-panel share-panel-fill deck-share-x-panel" id="deck-share-panel-post"
            role="tabpanel" aria-labelledby={post ? `deck-share-tab-${tab}` : undefined} hidden={!post}>
            {post && <PostField key={post.id} idPrefix="deck-share" {...post} />}
            <DeckPictureBlock share={stored} header={header} fileBase={fileBase} deckListText={deckList} destination={post?.id} />
          </section>
        )}

        <section className="share-panel deck-share-report-panel" id="deck-share-panel-pdf" role="tabpanel" aria-labelledby="deck-share-tab-pdf" hidden={tab !== 'pdf'}>
          {reportOpened ? <DeckReportTab deck={detail.deck_name} start={reportStart} onBusyChange={setBusy} /> : null}
        </section>
      </div>
    </DeckModal>
  );
}
