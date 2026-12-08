/**
 * "Share this deck": a post for X with the deck's picture and list to copy,
 * and the deck's PDF report. The words come from the deck page's own payload
 * (`deckFacts.ts`), the picture from `/api/deck/share`. Nothing is sent
 * anywhere: Open X is a link to X's composer with the text in the address.
 * Lazy-loaded by the deck page, so none of this is in the main bundle. Built
 * like the game's Share dialog (`share/ShareDialog.tsx`), whose X composer it
 * shares (`share/XPostField.tsx`).
 */
import { FileText } from 'lucide-react';
import { use, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { DeckDetail, DeckShare, SnapshotFilters } from '../api';
import { PRODUCT_DOMAIN, PRODUCT_NAME } from '../branding';
import { DeckModal } from '../components/DeckModal';
import { readGrouping } from '../opponentGrid';
import { deckPictureFileBase } from '../share/fileName';
import { loadSharePref, saveSharePref } from '../share/sharePrefs';
import { useCopied } from '../share/useCopied';
import { XGlyph, XPostField } from '../share/XPostField';
import { composePost, postCore, type PostOptions } from '../share/xPost';
import { deckShareFacts } from './deckFacts';
import { deckSuggestions, deckSummaryParts } from './deckTemplates';
import { DeckPictureBlock } from './DeckPictureBlock';
import { DeckReportTab } from './DeckReportTab';
import '../share/share.css';
import './deckShare.css';

type Tab = 'x' | 'pdf';
const TABS: readonly Tab[] = ['x', 'pdf'];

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

  const [tab, setTab] = useState<Tab>('x');
  // The report's choices are read from the tracker: only once the PDF tab is opened.
  const [reportOpened, setReportOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  // The page's filters, as the Deck Report dialog starts from them.
  const [reportStart] = useState(() => ({ deck: detail.deck_name, format: filters.format, days: filters.days, since: filters.since, until: filters.until }));

  function openTab(next: Tab) {
    if (busy) return;
    setTab(next);
    if (next === 'pdf') setReportOpened(true);
  }
  const list = useMemo(() => deckSuggestions(facts), [facts]);
  const [brandLine, setBrandLine] = useState(() => loadSharePref('brandLine'));
  const [hashtag, setHashtag] = useState(() => loadSharePref('hashtag'));
  const options: PostOptions = { link: '', brandLine, hashtag };
  const [pick, setPick] = useState(0);
  const [xText, setXText] = useState(() => composePost(list[0]?.text ?? '', options));
  const xTextRef = useRef<HTMLTextAreaElement>(null);
  const [copied, copy] = useCopied();

  const summary = deckSummaryParts(facts);
  const header = useMemo(
    () => ({ name: facts.deck, colors: facts.colors, line: summary.join(' · '), brand: PICTURE_BRAND_LINE }),
    // The facts are read once; the summary follows them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [facts],
  );
  const fileBase = deckPictureFileBase({ deck: detail.deck_name, date: stored?.list_date ?? todayIso() });

  function choose(index: number) {
    setPick(index);
    setXText(composePost(list[index]?.text ?? '', options));
  }

  function onXText(value: string) {
    setXText(value);
    if (pick >= 0 && postCore(value, '') !== list[pick]?.text) setPick(-1);
  }

  function setPostOption(name: 'brandLine' | 'hashtag', on: boolean) {
    const next = { ...options, [name]: on };
    if (name === 'brandLine') setBrandLine(on);
    else setHashtag(on);
    saveSharePref(name, on);
    setXText(composePost(postCore(xText, ''), next));
  }

  function selectTab(next: Tab, focus = false) {
    openTab(next);
    if (focus) document.getElementById(`deck-share-tab-${next}`)?.focus();
  }

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.indexOf(tab);
    const next =
      event.key === 'ArrowRight'
        ? TABS[(i + 1) % TABS.length]
        : event.key === 'ArrowLeft'
          ? TABS[(i + TABS.length - 1) % TABS.length]
          : event.key === 'Home'
            ? TABS[0]
            : event.key === 'End'
              ? TABS[TABS.length - 1]
              : null;
    if (next) {
      event.preventDefault();
      selectTab(next, true);
    }
  }

  const tabProps = (id: Tab) => ({
    id: `deck-share-tab-${id}`,
    role: 'tab' as const,
    type: 'button' as const,
    'aria-selected': tab === id,
    'aria-controls': `deck-share-panel-${id}`,
    tabIndex: tab === id ? 0 : -1,
    className: 'share-tab',
    disabled: busy && tab !== id,
    onClick: () => openTab(id),
  });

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
      <div className="share-tabs deck-share-tabs" role="tablist" aria-label="Share to" onKeyDown={onTabKey}>
        <button {...tabProps('x')} aria-label="X" title="X">
          <XGlyph className="share-tab-x" />
        </button>
        <button {...tabProps('pdf')}>
          <FileText aria-hidden="true" />
          PDF
        </button>
      </div>

      <div className="share-panels">
        <section className="share-panel share-panel-fill deck-share-x-panel" id="deck-share-panel-x" role="tabpanel" aria-labelledby="deck-share-tab-x" hidden={tab !== 'x'}>
          <XPostField
            idPrefix="deck-share"
            list={list}
            pick={pick}
            onChoose={choose}
            text={xText}
            textRef={xTextRef}
            onText={onXText}
            brandLine={brandLine}
            hashtag={hashtag}
            onOption={setPostOption}
            copied={copied === 'x'}
            onCopy={() => copy('x', xText, xTextRef.current)}
          />
          <DeckPictureBlock share={stored} header={header} fileBase={fileBase} deckListText={deckList} />
        </section>

        <section className="share-panel deck-share-report-panel" id="deck-share-panel-pdf" role="tabpanel" aria-labelledby="deck-share-tab-pdf" hidden={tab !== 'pdf'}>
          {reportOpened ? <DeckReportTab deck={detail.deck_name} start={reportStart} onBusyChange={setBusy} /> : null}
        </section>
      </div>
    </DeckModal>
  );
}
