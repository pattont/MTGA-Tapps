/**
 * "The deck" under the X post: the deck picture (1600×900, what X shows
 * uncropped) as a small preview, and Copy picture, Save picture and Copy deck
 * list. The preview is the same canvas the buttons export: it shows strips
 * while card pictures load and fills in as they arrive; a button draws what
 * has loaded, waiting at most `PICTURE_WAIT_MS` for the rest.
 */
import { Check, Copy, Download, Image as ImageIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DeckShare } from '../api';
import { SHARE_LABELS, type PostTab } from '../share/sharePrefs';
import { copyPlainText } from '../copyText';
import { PICTURE_WAIT_MS, PictureImages, canCopyPicture, canvasMeasure, drawPicture, pictureBlob } from './pictureComposer';
import { PICTURE_HEIGHT, PICTURE_WIDTH, pictureLayout, type Measure, type PictureHeader } from './pictureLayout';

const FEEDBACK_MS = 1800;

/** A rough measure for a browser with no canvas (tests): about half an em a character. */
const ROUGH_MEASURE: Measure = (text, px) => Array.from(text).length * px * 0.55;


type Status = { kind: 'idle' } | { kind: 'busy'; action: 'copy' | 'save' } | { kind: 'done'; action: 'copy' | 'save' | 'list' } | { kind: 'error'; text: string };

function useFonts(): boolean {
  const [ready, setReady] = useState(() => typeof document === 'undefined' || !document.fonts);
  useEffect(() => {
    if (ready || !document.fonts) return;
    let live = true;
    document.fonts.ready.then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [ready]);
  return ready;
}

export function DeckPictureBlock({
  share,
  header,
  fileBase,
  deckListText,
  destination,
}: {
  /** `/api/deck/share`, or null when it could not be read. */
  share: DeckShare | null;
  header: PictureHeader;
  /** The picture's file name without `.png`. */
  fileBase: string;
  /** The Arena export text Copy Arena Deck copies, or null without a list. */
  deckListText: string | null;
  destination?: PostTab;
}) {
  const cards = useMemo(() => share?.deck_cards ?? [], [share]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fontsReady = useFonts();
  const images = useRef<PictureImages | null>(null);
  const [drawn, setDrawn] = useState(0);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const timer = useRef<number | null>(null);
  const copyable = useMemo(() => canCopyPicture(), []);

  const costOf = useMemo(() => {
    const mana = share?.card_mana ?? {};
    return (name: string) => mana[name]?.mana_cost ?? null;
  }, [share]);

  const layout = useMemo(() => {
    const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    const mana = share?.card_mana ?? {};
    return pictureLayout(cards, (name) => mana[name]?.mana_value, header, ctx ? canvasMeasure(ctx) : ROUGH_MEASURE);
    // `fontsReady`: measure again once the font is in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, share, header, fontsReady]);

  // The pictures load once per list; each arrival redraws the preview (at most once a frame).
  useEffect(() => {
    if (cards.length === 0) return undefined;
    let frame = 0;
    const loader = new PictureImages(
      cards.map((card) => card.display_name),
      share?.deck_card_images ?? {},
      () => {
        if (frame) return;
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          setDrawn((n) => n + 1);
        });
      },
    );
    images.current = loader;
    return () => {
      loader.dispose();
      images.current = null;
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [cards, share]);

  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  // Drawn again on each picture that arrives (`drawn`) and when the layout changes.
  useEffect(() => {
    const ctx = canvasRef.current?.getContext('2d');
    const loaded = images.current;
    if (ctx) drawPicture(ctx, layout, { cards: loaded?.cards ?? new Map(), icons: loaded?.icons ?? new Map(), costOf });
  }, [layout, costOf, drawn]);

  function show(next: Status) {
    setStatus(next);
    if (timer.current !== null) window.clearTimeout(timer.current);
    if (next.kind === 'done') timer.current = window.setTimeout(() => setStatus({ kind: 'idle' }), FEEDBACK_MS);
  }

  const ready = (): Promise<Blob> => {
    const loaded = images.current;
    return (loaded ? loaded.settled(PICTURE_WAIT_MS) : Promise.resolve()).then(() =>
      pictureBlob(layout, { cards: loaded?.cards ?? new Map(), icons: loaded?.icons ?? new Map(), costOf }),
    );
  };

  function copyPicture() {
    show({ kind: 'busy', action: 'copy' });
    // The blob is handed over as a promise, so the clipboard keeps the click's permission while pictures finish.
    navigator.clipboard.write([new ClipboardItem({ 'image/png': ready() })]).then(
      () => show({ kind: 'done', action: 'copy' }),
      () => show({ kind: 'error', text: "Couldn't copy the picture. Save it instead, then add it to your post." }),
    );
  }

  function savePicture() {
    show({ kind: 'busy', action: 'save' });
    ready().then(
      (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${fileBase}.png`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        show({ kind: 'done', action: 'save' });
      },
      () => show({ kind: 'error', text: "Couldn't make the picture. Reload the page and try again." }),
    );
  }

  function copyList() {
    if (!deckListText) return;
    copyPlainText(deckListText).then(
      () => show({ kind: 'done', action: 'list' }),
      () => show({ kind: 'error', text: "Couldn't copy the deck list." }),
    );
  }

  const busy = status.kind === 'busy';
  const doneFor = (action: 'copy' | 'save' | 'list') => status.kind === 'done' && status.action === action;
  const busyFor = (action: 'copy' | 'save') => status.kind === 'busy' && status.action === action;

  if (cards.length === 0) {
    return (
      <section className="deck-share-picture" aria-labelledby="deck-share-picture-label">
        <div className="share-field-head">
          <h4 id="deck-share-picture-label">The deck</h4>
        </div>
        <p className="deck-share-picture-none">
          {share
            ? 'No decklist was saved for this deck in view, so there is no picture or list to share.'
            : "Couldn't read this deck's list. Close Share and open it again."}
        </p>
      </section>
    );
  }

  return (
    <section className="deck-share-picture" aria-labelledby="deck-share-picture-label">
      <div className="share-field-head">
        <h4 id="deck-share-picture-label">The deck</h4>
      </div>
      <div className="deck-share-picture-row">
        <canvas
          ref={canvasRef}
          className="deck-share-preview"
          width={PICTURE_WIDTH}
          height={PICTURE_HEIGHT}
          role="img"
          aria-label={`A picture of the deck: ${header.name}, every card by type${layout.sideboard || layout.divider ? ', and the sideboard' : ''}`}
        />
        <div className="deck-share-picture-actions">
          {copyable ? (
            <button type="button" className={['deck-neutral-button', 'share-copy', doneFor('copy') ? 'is-copied' : ''].filter(Boolean).join(' ')} disabled={busy} aria-busy={busyFor('copy')} onClick={copyPicture}>
              {busyFor('copy') ? <span className="share-spinner" aria-hidden="true" /> : doneFor('copy') ? <Check aria-hidden="true" /> : <ImageIcon aria-hidden="true" />}
              <span aria-live="polite">{doneFor('copy') ? 'Copied' : busyFor('copy') ? 'Copying…' : 'Copy picture'}</span>
            </button>
          ) : null}
          <button type="button" className={['deck-neutral-button', 'share-copy', doneFor('save') ? 'is-copied' : ''].filter(Boolean).join(' ')} disabled={busy} aria-busy={busyFor('save')} onClick={savePicture}>
            {busyFor('save') ? <span className="share-spinner" aria-hidden="true" /> : doneFor('save') ? <Check aria-hidden="true" /> : <Download aria-hidden="true" />}
            <span aria-live="polite">{doneFor('save') ? 'Saved' : busyFor('save') ? 'Saving…' : 'Save picture'}</span>
          </button>
          <button type="button" className={['deck-neutral-button', 'share-copy', doneFor('list') ? 'is-copied' : ''].filter(Boolean).join(' ')} disabled={!deckListText} onClick={copyList} title="The list in MTG Arena import format, as Copy Arena Deck copies it">
            {doneFor('list') ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span aria-live="polite">{doneFor('list') ? 'Copied' : 'Copy deck list'}</span>
          </button>
          <p className="deck-share-picture-note">
            {destination === 'instagram'
              ? 'Save the picture and copy your caption. Choose Create → Post on Instagram to add both.'
              : destination === 'x'
                ? `X cannot take a picture from a link. ${copyable ? 'Copy it here, then paste it into your post.' : 'Save it here, then add it to your post.'}`
                : destination && `Save the picture, then attach it to your post on ${SHARE_LABELS[destination]}.`}
          </p>
          <p className="deck-share-file">Saved as {fileBase}.png</p>
        </div>
      </div>
      {status.kind === 'error' ? (
        <p className="share-warn" role="alert">
          {status.text}
        </p>
      ) : null}
    </section>
  );
}
