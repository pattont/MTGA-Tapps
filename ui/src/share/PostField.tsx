/** Suggested posts and captions shared by game and deck exports. */
import { Check, Copy } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import { PRODUCT_NAME } from '../branding';
import { FeatureSwitch } from '../components/FeatureSwitch';
import { ShareIcon } from './ShareTabs';
import { SHARE_LABELS, type PostTab } from './sharePrefs';
import { useCopied } from './useCopied';
import type { PostDraft } from './usePostDrafts';
import { X_POST_LIMIT, graphemes, xIntentUrl, xLength } from './xPost';

const limits = { x: X_POST_LIMIT, bluesky: 300, threads: 500, instagram: 2200 };

function destinationUrl(id: PostTab, text: string) {
  switch (id) {
    case 'x': return xIntentUrl(text);
    case 'bluesky': return `https://bsky.app/intent/compose?text=${encodeURIComponent(text)}`;
    case 'threads': return `https://www.threads.com/intent/post?text=${encodeURIComponent(text)}`;
    case 'instagram': return 'https://www.instagram.com/';
  }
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
type PostFieldProps = PostDraft & { idPrefix?: string };

export function PostField({
  idPrefix = 'share', id, list, pick, onChoose, text, onText, brandLine, hashtag, onOption,
}: PostFieldProps) {
  const [copied, copy] = useCopied();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const caption = id === 'instagram';
  const label = SHARE_LABELS[id];
  const brandLabel = id === 'x' ? '@tappstracker line' : `${PRODUCT_NAME} line`;
  const limit = limits[id];
  const count = id === 'x' ? xLength(text) : id === 'bluesky' ? graphemes(text).length : Array.from(text).length;
  const pickRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const labelId = `${idPrefix}-post-label`;
  const overId = `${idPrefix}-post-over`;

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
        <h4 id={labelId}>{caption ? 'Caption' : 'Post'}</h4>
        <span className="share-field-right">
          <Counter count={count} limit={limit} ring />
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
        aria-describedby={count > limit ? overId : undefined}
        value={text}
        onChange={(event) => onText(event.target.value)}
      />
      <div className="share-x-row">
        <div className="share-x-options">
          <FeatureSwitch label={brandLabel} checked={brandLine} busy={false} onChange={(on) => onOption('brandLine', on)} text={brandLabel} />
          <FeatureSwitch label="#MTGArena" checked={hashtag} busy={false} onChange={(on) => onOption('hashtag', on)} text="#MTGArena" />
        </div>
        <div className="share-x-buttons">
          <CopyButton copied={copied === id} label={caption ? 'Copy caption' : 'Copy text'} onClick={() => copy(id, text, textRef.current)} />
          <a className="share-open-x" href={destinationUrl(id, text)} target="_blank" rel="noopener noreferrer">
            <ShareIcon id={id} />
            <span>Open {label}</span>
          </a>
        </div>
      </div>
      <FieldWarning
        id={overId}
        // The same words for as long as it is over, so it is announced once, not on every key.
        text={count <= limit ? '' : id === 'x'
          ? "Over X's 280-character limit. Shorten the text before posting."
          : `Over ${label}’s ${limit.toLocaleString('en-US')}-character limit. Shorten your ${caption ? 'caption' : 'post'} before sharing.`}
      />
    </div>
  );
}
