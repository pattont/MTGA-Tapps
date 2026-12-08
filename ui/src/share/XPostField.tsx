/**
 * The X post composer both Share dialogs use (a game's and a deck's): the
 * suggested posts, the text box with X's weighted counter, the product line
 * and hashtag switches, Copy text and Open X. The dialog owns the text and
 * the choices; this draws them. Nothing is sent anywhere: Open X is a link to
 * X's composer with the text in the address, opened only by the click.
 */
import { Check, Copy } from 'lucide-react';
import { useRef, type KeyboardEvent, type RefObject } from 'react';
import { FeatureSwitch } from '../components/FeatureSwitch';
import { X_POST_LIMIT, xIntentUrl, xLength } from './xPost';

/** A suggested post: its tag ("Recap", "Record") and its words. */
export interface PostSuggestion {
  tag: string;
  text: string;
}

const X_PATH =
  'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z';

export function XGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d={X_PATH} fill="currentColor" />
    </svg>
  );
}

/** A count against a limit, with X's ring when `ring` is set. Not a live region. */
export function Counter({ count, limit, ring = false }: { count: number; limit: number; ring?: boolean }) {
  const over = count > limit;
  const warn = !over && count > limit - 20;
  const fmt = (n: number) => n.toLocaleString('en-US');
  return (
    <span className={['share-count', over ? 'is-over' : '', warn ? 'is-warn' : ''].filter(Boolean).join(' ')}>
      {ring ? (
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle className="share-count-track" cx="10" cy="10" r="8" fill="none" strokeWidth="2.5" />
          <circle
            className="share-count-ring"
            cx="10"
            cy="10"
            r="8"
            fill="none"
            strokeWidth="2.5"
            strokeDasharray="50.27"
            strokeDashoffset={50.27 * (1 - Math.min(1, count / limit))}
          />
        </svg>
      ) : null}
      <span>
        {fmt(count)} / {fmt(limit)}
      </span>
    </span>
  );
}

export function CopyButton({ copied, label, onClick, small = false }: { copied: boolean; label: string; onClick: () => void; small?: boolean }) {
  return (
    <button type="button" className={['deck-neutral-button', 'share-copy', small ? 'share-copy-small' : '', copied ? 'is-copied' : ''].filter(Boolean).join(' ')} onClick={onClick}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function FieldWarning({ id, text }: { id: string; text: string }) {
  return text ? (
    <p className="share-warn" id={id} role="alert">
      {text}
    </p>
  ) : null;
}

/**
 * The Post field: the suggestions as a radio group (arrow keys move and
 * pick), the text box, the switches and the buttons. `idPrefix` keeps two
 * dialogs' ids apart ("share" is the game's).
 */
export function XPostField({
  idPrefix = 'share',
  list,
  pick,
  onChoose,
  text,
  textRef,
  onText,
  brandLine,
  hashtag,
  onOption,
  copied,
  onCopy,
}: {
  idPrefix?: string;
  list: readonly PostSuggestion[];
  /** The suggestion the text is, or -1 once it was edited. */
  pick: number;
  onChoose: (index: number) => void;
  text: string;
  textRef: RefObject<HTMLTextAreaElement | null>;
  onText: (value: string) => void;
  brandLine: boolean;
  hashtag: boolean;
  onOption: (name: 'brandLine' | 'hashtag', on: boolean) => void;
  copied: boolean;
  onCopy: () => void;
}) {
  const pickRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const count = xLength(text);
  const labelId = `${idPrefix}-post-label`;
  const overId = `${idPrefix}-x-over`;

  function onPickKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1;
    const next = (Math.max(0, pick) + step + list.length) % list.length;
    onChoose(next);
    pickRefs.current[next]?.focus();
  }

  return (
    <div className="share-post share-grow">
      <div className="share-field-head">
        <h4 id={labelId}>Post</h4>
        <span className="share-field-right">
          <Counter count={count} limit={X_POST_LIMIT} ring />
        </span>
      </div>
      <div className="share-picks" role="radiogroup" aria-label="Suggested posts" onKeyDown={onPickKey}>
        {list.map((item, index) => (
          <button
            key={item.tag}
            ref={(node) => {
              pickRefs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={index === pick}
            tabIndex={index === Math.max(0, pick) ? 0 : -1}
            className="share-pick"
            title={item.text}
            onClick={() => onChoose(index)}
          >
            <span className="share-pick-tag">{item.tag}</span>
            <span className="share-pick-text">{item.text.replace(/\n+/g, ' ')}</span>
          </button>
        ))}
      </div>
      <textarea
        ref={textRef}
        className="share-area share-x-text"
        aria-labelledby={labelId}
        aria-describedby={count > X_POST_LIMIT ? overId : undefined}
        value={text}
        onChange={(event) => onText(event.target.value)}
      />
      <div className="share-x-row">
        <div className="share-x-options">
          <FeatureSwitch label="@tappstracker line" checked={brandLine} busy={false} onChange={(on) => onOption('brandLine', on)} text="@tappstracker line" />
          <FeatureSwitch label="#MTGArena" checked={hashtag} busy={false} onChange={(on) => onOption('hashtag', on)} text="#MTGArena" />
        </div>
        <div className="share-x-buttons">
          <CopyButton copied={copied} label="Copy text" onClick={onCopy} />
          <a className="share-open-x" href={xIntentUrl(text)} target="_blank" rel="noopener noreferrer">
            <XGlyph />
            <span>Open X</span>
          </a>
        </div>
      </div>
      <FieldWarning
        id={overId}
        // The same words for as long as it is over, so it is announced once, not on every key.
        text={count > X_POST_LIMIT ? "Over X's 280-character limit: X opens, but asks you to shorten it before posting." : ''}
      />
    </div>
  );
}
