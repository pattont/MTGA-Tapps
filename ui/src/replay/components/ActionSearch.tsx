import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { LogEventRow } from '../logText';

interface ActionSearchProps {
  query: string;
  onChange: (query: string) => void;
  matches: LogEventRow[];
  seq: number;
  onSeek: (seq: number) => void;
}

export function ActionSearch({ query, onChange, matches, seq, onSeek }: ActionSearchProps) {
  const current = matches.findIndex((row) => row.seq === seq);
  const count = matches.length;
  const jump = (reverse: boolean) => {
    if (!count) return;
    const next = reverse ? matches.findLast((row) => row.seq < seq) : matches.find((row) => row.seq > seq);
    onSeek((next ?? matches[reverse ? count - 1 : 0]).seq);
  };
  return (
    <div className="replay-action-search">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        aria-label="Search actions"
        placeholder="Search cards or actions"
        value={query}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            jump(event.shiftKey);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            onChange('');
            event.currentTarget.blur();
          }
        }}
      />
      {query && (
        <>
          <span role="status">{current >= 0 ? `${current + 1}/${count}` : count}</span>
          <button
            type="button"
            disabled={!count}
            aria-label="Previous match"
            title="Previous match (Shift+Enter)"
            onClick={() => jump(true)}
          >
            <ChevronUp size={16} />
          </button>
          <button type="button" disabled={!count} aria-label="Next match" title="Next match (Enter)" onClick={() => jump(false)}>
            <ChevronDown size={16} />
          </button>
          <button type="button" aria-label="Clear search" title="Clear search (Esc)" onClick={() => onChange('')}>
            <X size={15} />
          </button>
        </>
      )}
    </div>
  );
}
