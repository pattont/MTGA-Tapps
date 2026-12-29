import type { ReactNode } from 'react';
import type { FilterOptions, SnapshotFilters } from '../api';
import { showInFormatAnalytics } from '../formatVisibility';
import { DeckSelect } from './DeckSelect';

interface FilterBarProps {
  filters: SnapshotFilters;
  options: FilterOptions;
  onChange: (filters: SnapshotFilters) => void;
  /** Hide the deck selector (e.g. on a deck detail page). */
  hideDeck?: boolean;
  /** Hide the format dropdown (All Games: the quick-filter pills cover it). */
  hideFormat?: boolean;
  /** Drop the "Deck" label — the trigger's "All decks" text says it already. */
  hideDeckLabel?: boolean;
  /** Double-width deck picker (All Games, where the format dropdown is gone). */
  wideDeck?: boolean;
  /** Right-aligned page action on the filter row (e.g. Copy Arena Deck). */
  trailing?: ReactNode;
  /** More filters of the page's own, placed right after the deck picker (color pickers, a sort menu). */
  extra?: ReactNode;
  /** Hide Period, From and To (the Review page has its own period switch). */
  hidePeriod?: boolean;
}

const DAY_CHOICES = [
  { value: 7, label: 'Last 7 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
];

export function FilterBar({
  filters,
  options,
  onChange,
  hideDeck = false,
  hideFormat = false,
  hideDeckLabel = false,
  wideDeck = false,
  trailing,
  extra,
  hidePeriod = false,
}: FilterBarProps) {
  const hasFilters = Boolean(
    filters.deck ||
      filters.format ||
      filters.queue ||
      filters.days ||
      filters.since ||
      filters.until ||
      filters.colors ||
      filters.deckColors ||
      filters.minGames ||
      filters.search,
  );
  return (
    <div className="filter-bar" role="group" aria-label="Dashboard filters">
      {hideDeck ? null : (
        <div className={wideDeck ? 'filter-field filter-field-wide-deck' : 'filter-field'}>
          {hideDeckLabel ? null : <span className="filter-field-label">Deck</span>}
          <DeckSelect
            decks={options.decks}
            value={filters.deck}
            onChange={(deck) => onChange({ ...filters, deck })}
          />
        </div>
      )}
      {extra}
      {/* With filters of the page's own, what you filter (deck, colors, order) is one line and when (the period) the next. */}
      {extra && !hidePeriod ? <span className="filter-bar-break" aria-hidden="true" /> : null}
      {hideFormat ? null : (
        <label className="filter-field">
          <span className="filter-field-label">Format</span>
          <select
            value={filters.format ?? ''}
            onChange={(event) => onChange({ ...filters, format: event.target.value || undefined })}
          >
            <option value="">All formats</option>
            {options.formats.filter(showInFormatAnalytics).map((format) => (
              <option key={format.raw_format} value={format.raw_format}>
                {format.format_label}
              </option>
            ))}
          </select>
        </label>
      )}
      {hidePeriod ? null : (
        <>
          <label className="filter-field">
            <span className="filter-field-label">Period</span>
            <select
              value={filters.days ? String(filters.days) : ''}
              onChange={(event) =>
                onChange({ ...filters, days: event.target.value ? Number(event.target.value) : undefined })
              }
            >
              <option value="">All time</option>
              {DAY_CHOICES.map((choice) => (
                <option key={choice.value} value={String(choice.value)}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field">
            <span className="filter-field-label">From</span>
            <input
              type="date"
              value={filters.since ?? ''}
              onChange={(event) => onChange({ ...filters, since: event.target.value || undefined })}
            />
          </label>
          <label className="filter-field">
            <span className="filter-field-label">To</span>
            <input
              type="date"
              value={filters.until ?? ''}
              onChange={(event) => onChange({ ...filters, until: event.target.value || undefined })}
            />
          </label>
        </>
      )}
      {hasFilters ? (
        <button className="filter-clear" type="button" onClick={() => onChange({})}>
          Clear filters
        </button>
      ) : null}
      {trailing ? <div className="filter-bar-trailing">{trailing}</div> : null}
    </div>
  );
}
