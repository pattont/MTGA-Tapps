import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { deckColumnsFor, deckDetails, type DeckLayout, type DeckSort, type DeckWithCombatRow } from '../deckColumns';
import { SortableTable } from './SortableTable';

type DeckTableProps = Pick<ComponentProps<typeof SortableTable<DeckWithCombatRow>>,
  'caption' | 'rows' | 'emptyMessage' | 'onSortChange' | 'pageSize' | 'paginationKey' | 'selection' | 'onPageRowsChange'
> & { sort: DeckSort };

export function DeckTable({ sort, ...props }: DeckTableProps) {
  const container = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<DeckLayout>('full');
  const selecting = Boolean(props.selection);
  // The sidebar can change the available space without a window resize.
  useEffect(() => {
    if (!container.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width - (selecting ? 48 : 0);
      if (width > 0) setLayout(width < 540 ? 'phone' : width < 1080 ? 'compact' : 'full');
    });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, [selecting]);
  const columns = useMemo(() => deckColumnsFor(sort.key, layout), [sort.key, layout]);

  return (
    <div className="deck-table" data-layout={layout} ref={container}>
      <SortableTable
        {...props}
        fit
        columns={columns}
        getRowKey={(row) => row.deck_name}
        sort={sort}
        paginationControls="full"
        renderDetailRow={layout === 'full' ? undefined : deckDetails}
        expanderLabels={{ show: 'Show deck stats', hide: 'Hide deck stats' }}
      />
    </div>
  );
}
