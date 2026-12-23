import { AtSign, FileText } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { SHARE_LABELS, type ShareTab } from './sharePrefs';

const X_PATH =
  'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z';

function XGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={X_PATH} fill="currentColor" />
    </svg>
  );
}

export function YouTubeGlyph({ play = 'var(--panel)' }: { play?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="currentColor" />
      <path d="m10 9 5 3-5 3z" fill={play} />
    </svg>
  );
}

export function ShareIcon({ id }: { id: ShareTab }) {
  switch (id) {
    case 'x': return <XGlyph />;
    case 'youtube': return <YouTubeGlyph />;
    case 'pdf': return <FileText aria-hidden="true" />;
    case 'threads': return <AtSign aria-hidden="true" />;
    case 'instagram': return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="6" />
        <circle cx="12" cy="12" r="4.5" />
        <circle cx="18" cy="6" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    );
    case 'bluesky': return (
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 10C9 4 1-1 1 4l.6 6c.2 1.7 2.8 2.8 6 2.4-6 1.2-5 5.2-1 8 2.2 1.5 4.3-1.6 5.4-5 1.1 3.4 3.2 6.5 5.4 5 4-2.8 5-6.8-1-8 3.2.4 5.8-.7 6-2.4l.6-6c0-5-8 0-11 6Z" />
      </svg>
    );
  }
}

export function ShareTabs({ prefix, tabs, tab, onChange, busy = false }: {
  prefix: string;
  tabs: ShareTab[];
  tab: ShareTab;
  onChange: (next: ShareTab) => void;
  busy?: boolean;
}) {
  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (busy) return;
    const i = tabs.indexOf(tab);
    const next = {
      ArrowRight: tabs[(i + 1) % tabs.length],
      ArrowLeft: tabs[(i + tabs.length - 1) % tabs.length],
      Home: tabs[0],
      End: tabs[tabs.length - 1],
    }[event.key];
    if (!next) return;
    event.preventDefault();
    onChange(next);
    document.getElementById(`${prefix}-tab-${next}`)?.focus();
  }

  return (
    <div className="share-tabs" role="tablist" aria-label="Share to" onKeyDown={onKey}>
      {tabs.map((id) => (
        <button key={id} type="button" role="tab" className="share-tab"
          id={`${prefix}-tab-${id}`} aria-selected={tab === id}
          aria-controls={`${prefix}-panel-${id === 'pdf' || id === 'youtube' ? id : 'post'}`}
          aria-label={SHARE_LABELS[id]} title={SHARE_LABELS[id]}
          tabIndex={id === tab ? 0 : -1} disabled={busy && id !== tab} onClick={() => onChange(id)}>
          <ShareIcon id={id} />
          {id !== 'x' && SHARE_LABELS[id]}
        </button>
      ))}
    </div>
  );
}
