import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { useMatchupLoader } from '../useMatchupOverview';
import { matchesSearch } from '../opponentGrid';
import { deckRouteHashWithFilters, matchupRouteHash } from '../routes';
import { LadderMeta } from './LadderMeta';
import { Rate, Result } from './MetaFigures';
import { pct, recordText, periodText, points, readChoices, fieldHref, metaScope, rateChange, comparable, metaRate, strongestDeck, type DeckRecord, type FieldRow, type MetaResponse } from '../personalMeta';
import type { SnapshotFilters, MatchupRow } from '../api';
import { SortableTable, type Column } from './SortableTable';
import { MetaCoverage, MetaHighlights } from './MetaInsights';
import { ColorPips } from './ColorPips';
import './personalMeta.css';

function dates(data: MetaResponse, previous: boolean) {
  return previous
    ? { since: data.period.previous_first, until: data.period.previous_last }
    : { since: data.period.first, until: data.period.last };
}

type NamedRow = FieldRow & { group: string };
type Inspect = (opener: HTMLButtonElement, previous: boolean) => void;

function PeriodSummary({ data, inspect }: { data: MetaResponse; inspect: Inspect }) {
  const unnamed = data.rows.find((row) => row.group === null);
  return (
    <div className="meta-periods">
      {(['current', 'previous'] as const).map((key) => {
        const previous = key === 'previous';
        const record = data[key];
        const { since, until } = dates(data, previous);
        const count = unnamed?.[key].games ?? 0;
        const share = pct(unnamed?.[previous ? 'previous_share' : 'share'] ?? null);
        return (
          <div key={key}>
            <span className="meta-period-label">{previous ? 'Previous' : 'Current'}</span>
            <span>{periodText(since, until)}</span>
            <strong>{record.games} {record.games === 1 ? 'game' : 'games'}</strong>
            {record.games > 0 && <span>{recordText(record)} · <Rate record={record} minimum={data.min_decided} /></span>}
            {count > 0 && (
              <button type="button" className="matchups-inspect" onClick={(event) => inspect(event.currentTarget, previous)}
                aria-label={`Review ${count} unnamed ${count === 1 ? 'game' : 'games'} in the ${key} period (${share})`}>
                {count} unnamed ({share})
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Variants({ row }: { row: NamedRow }) {
  const names = [...new Set(row.matchups.filter((item) => !item.previous).map((item) => item.name))];
  if (names.length === 0 || (names.length === 1 && names[0] === row.group)) return null;
  return <small className="meta-secondary">{names.join(' · ')}</small>;
}

function DeckLinks({ deck, data }: { deck: DeckRecord; data: MetaResponse }) {
  const filters = { since: data.period.first, until: data.period.last };
  if (deck.deck === '(unknown)') return <span>{deck.deck}</span>;
  return (
    <>
      {deck.formats.length > 1 && <span>{deck.deck}</span>}
      {deck.formats.map((format) => (
        <a className={deck.formats.length > 1 ? 'meta-secondary' : undefined} key={format}
          href={deckRouteHashWithFilters(deck.deck, { ...filters, format })}>
          {deck.formats.length === 1 ? deck.deck : formatLabel(data, format)}
        </a>
      ))}
    </>
  );
}

function formatLabel(data: MetaResponse, format: string) {
  return data.raw_formats.find((item) => item.raw_format === format)?.format_label ?? format;
}

function FieldDetail({ row, data, deck, dataFormat }: { row: NamedRow; data: MetaResponse; deck?: string; dataFormat?: string }) {
  const queues = new Map<string, FieldRow['matchups']>();
  for (const matchup of row.matchups) {
    const variants = queues.get(matchup.format) ?? [];
    variants.push(matchup);
    queues.set(matchup.format, variants);
  }
  return (
    <div className="meta-detail">
      <div>
        {row.decks.length ? (
          <table className="meta-decks" aria-label={`Your decks against ${row.group} this period`}>
            <thead><tr><th>Your decks vs {row.group}</th><th>Games</th><th>W–L</th><th>Win rate</th></tr></thead>
            <tbody>
              {row.decks.map((own) => (
                <tr key={own.deck}>
                  <td><DeckLinks deck={own} data={data} /></td>
                  <td>{own.games}</td>
                  <td>
                    <span className={own.wins ? 'meta-up' : 'meta-muted'}>{own.wins}</span>–<span className={own.losses ? 'meta-down' : 'meta-muted'}>{own.losses}</span>
                  </td>
                  <td><Rate record={own} minimum={data.min_decided} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="meta-note">No games in the current period.</p>}
      </div>
      <div className="meta-matchups">
        <div className="meta-matchups-head">
          <h4>Opponent decks</h4>
          {row.previous.games > 0 && (
            <a aria-label={`Open ${row.group} in the previous period`}
              href={matchupRouteHash(row.group, { group: true, filters: { ...dates(data, true), deck, format: dataFormat } })}>
              Previous period <span aria-hidden="true">→</span>
            </a>
          )}
        </div>
        {[...queues].map(([format, variants]) => (
          <div className="meta-queue" key={format}>
            <div className="meta-muted">{formatLabel(data, format)}</div>
            {[false, true].map((previous) => {
              const names = variants.filter((variant) => variant.previous === previous);
              if (!names.length) return null;
              const filters = { ...dates(data, previous), format, deck };
              return (
                <div className="meta-variants" key={previous ? 'previous' : 'current'}>
                  {previous && <span className="meta-muted">Previous only</span>}
                  {names.map(({ name }) => <a key={name} href={matchupRouteHash(name, { filters })}>{name}</a>)}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function fieldColumns(data: MetaResponse, named: NamedRow[], filters: SnapshotFilters, narrowed: boolean): Column<NamedRow>[] {
  // Scale to the most common named archetype before search and pagination.
  const largest = Math.max(1, ...named.map((row) => row.current.games));
  const columns: Column<NamedRow>[] = [
    {
      key: 'group', header: 'Opponent archetype',
      render: (row) => {
        const previous = !row.current.games;
        const href = fieldHref(data, row, filters);
        const isNew = !row.previous.games && data.previous.games > 0;
        return (
          <div className="meta-name">
            <span className="meta-group"><ColorPips colors={row.colors} />
              <a href={href} title={narrowed ? 'Open the full matchup for this period' : undefined}>{row.group}</a>
              {isNew && <span className="meta-change-tag">New</span>}
              {previous && data.current.games > 0 && <span className="meta-change-tag meta-gone">Disappeared</span>}
            </span>
            {previous && !data.current.games && <small className="meta-secondary">Previous period only</small>}
            <Variants row={row} />
          </div>
        );
      },
    },
    {
      key: 'share', header: 'Field share', numeric: true,
      render: (row) => (
        <div className="meta-share">
          <span>{pct(row.share)} <small>({row.current.games})</small></span>
          {row.share !== null && <div className="meta-track" aria-hidden="true">
            <i style={{ width: `${100 * row.current.games / largest}%` }} />
          </div>}
        </div>
      ),
    },
    {
      key: 'previous_share', header: 'Previous share', numeric: true,
      render: (row) => <>{pct(row.previous_share)} <small>({row.previous.games})</small></>,
    },
    {
      key: 'change', header: 'Share change', numeric: true,
      render: (row) => points(row.change),
    },
    {
      key: 'current', header: 'Win rate', numeric: true,
      sortValue: (row) => metaRate(row.current),
      render: (row) => <Result record={row.current} minimum={data.min_decided} />,
    },
    {
      key: 'previous', header: 'Previous win rate', numeric: true,
      sortValue: (row) => metaRate(row.previous),
      render: (row) => <Result record={row.previous} minimum={data.min_decided} />,
    },
    {
      key: 'matchups', header: 'Win rate change', numeric: true,
      sortValue: rateChange,
      render: (row) => {
        const change = rateChange(row);
        if (change === null) return '—';
        if (!comparable(row, data.min_decided)) return <span className="meta-muted" title="Small sample">({points(change)})</span>;
        return <strong className={change > 0 ? 'meta-up' : change < 0 ? 'meta-down' : ''}>{points(change)}</strong>;
      },
    },
    {
      key: 'names', header: 'Best deck', sortable: false,
      render: (row) => {
        const best = strongestDeck(row.decks, data.min_decided);
        return best ? (
          <>
            <a className="table-link" href={fieldHref(data, row, filters, best)}>{best.deck}</a>
            <small className="meta-secondary">{pct(metaRate(best))} · {recordText(best)}</small>
          </>
        ) : <span className="meta-muted">—</span>;
      },
    },
  ];
  const hasBest = !filters.deck && named.some((row) => strongestDeck(row.decks, data.min_decided));
  return hasBest ? columns : columns.filter((column) => column.key !== 'names');
}

export interface PersonalMetaProps {
  filters: SnapshotFilters;
  refresh?: MatchupRow[];
  search?: string;
  onUnnamed: (button: HTMLButtonElement, query: string) => void;
}

export function PersonalMeta(props: PersonalMetaProps) {
  const scope = metaScope(props.filters);
  const key = 'tapps.matchups.comparison:' + scope;
  const [ladder, setLadder] = useState(() => readChoices(key).has('ladder'));
  // Switching panels remounts their filter bar. Keep keyboard focus on the chosen button.
  const moving = useRef(false);
  function choose(next: boolean) {
    if (next === ladder) return;
    moving.current = true;
    setLadder(next);
    try {
      sessionStorage.setItem(key, next ? 'ladder=1' : '');
    } catch {
      // This view still works without storage.
    }
  }
  const mode = (
    <div className="opponents-section-switch meta-mode" role="group" aria-label="Compare with"
      ref={bar => {
        if (bar && moving.current) {
          moving.current = false;
          bar.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
        }
      }}>
      <button type="button" aria-pressed={!ladder} onClick={() => choose(false)}>Previous period</button>
      <button type="button" aria-pressed={ladder} onClick={() => choose(true)}>Ladder comparison</button>
    </div>
  );
  return ladder ? <LadderMeta {...props} mode={mode} /> : <PeriodMeta {...props} mode={mode} />;
}

function PeriodMeta({ filters, refresh, search = '', onUnnamed, mode }: PersonalMetaProps & { mode: ReactNode }) {
  const scope = metaScope(filters);
  const memoryKey = 'tapps.matchups.meta:' + scope;
  const [saved] = useState(() => readChoices(memoryKey));
  const [days, setDays] = useState(saved.get('days') || '30');
  const [format, setFormat] = useState(saved.get('format') || '');
  const [queue, setQueue] = useState(saved.get('queue') || 'all');
  const [rank, setRank] = useState(saved.get('rank') || '');
  const [bestOf, setBestOf] = useState(saved.get('best_of') || '');
  const customPeriod = Boolean(filters.since || filters.until || filters.days);
  if (!customPeriod) scope.set('days', days);
  if (!filters.format && format) scope.set('format', format);
  scope.set('queue', queue);
  if (queue === 'ranked' && rank) scope.set('rank', rank);
  if (bestOf) scope.set('best_of', bestOf);
  const query = scope.toString();
  const narrowed = Boolean(format || bestOf || queue !== 'all');
  const [formats, setFormats] = useState<MetaResponse['formats']>([]);
  const [data, setData] = useState<MetaResponse | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [help, setHelp] = useState(false);
  const loadNear = useMatchupLoader();

  useEffect(() => loadNear((signal) => {
    try {
      sessionStorage.setItem(memoryKey, query);
    } catch {
      // Remembering these filters is optional.
    }
    fetch(`/api/personal-meta?${query}&insights=1`, { signal })
      .then(async (response) => {
        if (response.status === 400) throw new Error('Check the dates in the page filters.');
        if (!response.ok) throw new Error('Could not read your personal meta.');
        return await response.json() as MetaResponse;
      })
      .then((body) => {
        if (!signal.aborted) {
          setError('');
          setData(body);
          setFormats(body.formats);
        }
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load data.');
      });
  }), [loadNear, query, memoryKey, retry, refresh]);

  function update(setter: (value: string) => void, value: string) {
    setData(null);
    setError('');
    setter(value);
  }

  const named = data?.rows.filter((row): row is NamedRow => row.group !== null) ?? [];
  const rows = named.filter(row => matchesSearch({ label: row.group, names: row.names }, search));

  function inspect(button: HTMLButtonElement, previous: boolean) {
    if (!data) return;
    const params = new URLSearchParams(query);
    params.delete('days');
    const period = dates(data, previous);
    params.set('since', period.since);
    params.set('until', period.until);
    onUnnamed(button, params.toString());
  }

  return (
    <>
      <div className="filter-bar meta-filters">
        {mode}
        {!customPeriod && <label className="filter-field">
          <span className="filter-field-label">Period</span>
          <select value={days} onChange={(e) => update(setDays, e.target.value)}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
          </select>
        </label>}
        {filters.format && data && <span className="filter-field-label">{formatLabel(data, filters.format)}</span>}
        {!filters.format && <label className="filter-field">
          <span className="filter-field-label">Format</span>
          <select value={format} onChange={(e) => update(setFormat, e.target.value)}>
            <option value="">All constructed formats</option>
            {formats.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>}
        <label className="filter-field">
          <span className="filter-field-label">Queue</span>
          <select value={queue} onChange={(e) => { setRank(''); update(setQueue, e.target.value); }}>
            <option value="all">Ranked and casual</option>
            <option value="ranked">Ranked</option>
            <option value="casual">Casual</option>
          </select>
        </label>
        {queue === 'ranked' && (
          <label className="filter-field">
            <span className="filter-field-label">Your rank</span>
            <select value={rank} onChange={(e) => update(setRank, e.target.value)}>
              <option value="">All ranks</option>
              {['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Mythic'].map((tier) =>
                <option key={tier} value={tier}>{tier}</option>)}
              <option value="unknown">Unknown</option>
            </select>
          </label>
        )}
        <label className="filter-field">
          <span className="filter-field-label">Match type</span>
          <select value={bestOf} onChange={(e) => update(setBestOf, e.target.value)}>
            <option value="">All</option>
            <option value="1">Best-of-1</option>
            <option value="3">Best-of-3</option>
          </select>
        </label>
      </div>
      <div className="personal-meta">
        {queue === 'ranked' && <p className="meta-note">
          Your rank is the last one recorded before the game during that run of the tracker. Games without a reading are Unknown.
        </p>}
        {error ? (
          <p className="meta-note" role="alert">{error} <button onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</button></p>
        ) : data ? (
          <>
            <PeriodSummary data={data} inspect={inspect} />
            <MetaHighlights data={data} filters={filters} />
            <div className="meta-tools">
              <MetaCoverage key={query} data={data} filters={filters} />
              {rows.length > 0 && <button className="matchup-help" type="button" aria-expanded={help}
                onClick={() => setHelp(!help)}>
                <Info size={15} aria-hidden="true" /> How to read this table
              </button>}
            </div>
            {data.rows.length === 0 ? (
              <p className="meta-empty">No constructed games in either period match these filters.</p>
            ) : !named.length ? (
              <p className="meta-empty">All opponent decks are unnamed. Select an unnamed count above to review the games.</p>
            ) : !rows.length ? (
              <p className="meta-empty">No opponent decks match this search.</p>
            ) : (
              <>
                {help && <p className="meta-note">
                  Field share is the percentage of your games against each archetype. Unnamed games count toward the total.
                  Faced more often and Faced less often show the biggest increases and decreases in that share.
                  An archetype needs at least {data.min_decided} games in the period with the higher share.
                  Gold bars compare current shares. The most common named archetype fills its bar, even if a search hides that row.
                  Changes are in percentage points (pp).
                  Parentheses around win rates flag fewer than {data.min_decided} decided games.
                  {narrowed && ' Matchup pages include all ranks and match types. Expand a row for individual queues.'}
                </p>}
                <SortableTable caption="Personal meta field" rows={rows} columns={fieldColumns(data, named, filters, narrowed)}
                  getRowKey={(row) => row.group} initialSort={{ key: 'share', direction: 'desc' }}
                  pageSize={12} paginationControls="full" fit paginationKey={query + search}
                  expanderLabels={{ show: 'Show deck performance', hide: 'Hide deck performance' }}
                  renderDetailRow={(row) => <FieldDetail row={row} data={data} deck={filters.deck} dataFormat={filters.format} />}
                />
              </>
            )}
          </>
        ) : <p className="meta-note" role="status">Reading your games…</p>}
      </div>
    </>
  );
}
