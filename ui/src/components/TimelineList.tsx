import { CaptureNotice } from './TimelineContext';
import { actionGroups, groupTitle, included, type Density } from '../timelineActions';
import type { CaptureQuality } from '../api';
import { Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GameTimelineRow, GameTurnTimingRow, TimelineTextSegment } from '../api';
import { formatCardName, formatTurnDuration } from '../format';
import { CardLink } from './CardLink';
import { TypeChip } from './TypeChip';

const ACTOR_FILTERS = [
  { value: '', label: 'Everyone' },
  { value: 'player', label: 'You' },
  { value: 'opponent', label: 'Opponent' },
  { value: 'system', label: 'Game' },
];

const EVENT_TYPE_LABELS: Record<string, string> = {
  turn: 'Turn',
  cast: 'Cast',
  land: 'Land',
  attack: 'Attack',
  block: 'Block',
  combat_damage: 'Combat Damage',
  damage: 'Damage',
  ability: 'Ability',
  scry: 'Scry',
  stack: 'Stack',
  stack_resolve: 'Stack Resolve',
  stack_fail: 'Stack Fail',
  stack_unknown: 'Resolution unknown',
  pt: 'Power / toughness',
  attach: 'Attachment',
  zone: 'Zone',
  counter: 'Counter',
  draw: 'Draw',
  life_gain: 'Life Gain',
  life_loss: 'Life Loss',
};

const INFERRED_MARKER = '[left stack without resolving - inferred]';

/** Never upgrade an inferred departure into a confirmed result. */
function effectiveEventType(row: GameTimelineRow): string {
  const type = row.event_type ?? 'other';
  if (type === 'stack_fail' && (row.text ?? '').includes(INFERRED_MARKER)) {
    return 'stack_unknown';
  }
  return type;
}

function eventTypeLabel(type: string): string {
  return (
    EVENT_TYPE_LABELS[type] ??
    type
      .split('_')
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
      .join(' ')
  );
}

function cleanEventText(text: string | null): string {
  return String(text ?? '')
    .replace(' [resolved]', '')
    .replace(' [resolution unknown]', '')
    .replace(` ${INFERRED_MARKER}`, '')
    .replace(INFERRED_MARKER, '');
}

interface TurnGroup {
  turnNumber: number | null;
  turnLabel: string;
  events: GameTimelineRow[];
  timing: GameTurnTimingRow | null;
}

function groupByTurn(rows: GameTimelineRow[], timings: GameTurnTimingRow[]): TurnGroup[] {
  const timingByTurn = new Map(timings.map((timing) => [timing.turn_number, timing]));
  const turnNumbers = new Set<number>();
  const pregameEvents: GameTimelineRow[] = [];

  rows.forEach((row) => {
    if (row.turn_number === null || row.turn_number === undefined) {
      pregameEvents.push(row);
    } else {
      turnNumbers.add(row.turn_number);
    }
  });
  timings.forEach((timing) => turnNumbers.add(timing.turn_number));

  const groups: TurnGroup[] = [];
  if (pregameEvents.length > 0) {
    groups.push({ turnNumber: null, turnLabel: 'Pre-game', events: pregameEvents, timing: null });
  }
  Array.from(turnNumbers)
    .sort((left, right) => left - right)
    .forEach((turnNumber) => {
      groups.push({
        turnNumber,
        turnLabel: `Turn ${turnNumber}`,
        events: rows.filter((row) => row.turn_number === turnNumber),
        timing: timingByTurn.get(turnNumber) ?? null,
      });
    });
  return groups;
}

function lastLife(events: GameTimelineRow[]): string | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const { player_life, opponent_life } = events[i];
    if (player_life !== null && opponent_life !== null) {
      return `${player_life} – ${opponent_life}`;
    }
  }
  return null;
}

function actorClass(actorRole: string | null): string {
  if (actorRole === 'player') {
    return 'timeline-event timeline-event-player';
  }
  if (actorRole === 'opponent') {
    return 'timeline-event timeline-event-opponent';
  }
  return 'timeline-event timeline-event-system';
}

function actorLabel(actorRole: string | null): string | null {
  if (actorRole === 'player') {
    return 'You';
  }
  if (actorRole === 'opponent') {
    return 'Opp';
  }
  return null;
}

function timingRoleLabel(role: GameTurnTimingRow['role']): string {
  if (role === 'player') {
    return 'You';
  }
  if (role === 'opponent') {
    return 'Opponent';
  }
  return 'Unknown';
}

function cardMetadata(typeSuffix: string | null, cardType: string | null | undefined): string | null {
  if (!typeSuffix) {
    return null;
  }
  let metadata = typeSuffix.trim();
  if (cardType) {
    const escapedType = cardType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    metadata = metadata.replace(new RegExp(`\\b${escapedType}\\b`, 'i'), '').trim();
  }
  return metadata || null;
}

const TIMELINE_CARD_TYPES = [
  'Planeswalker',
  'Enchantment',
  'Artifact',
  'Creature',
  'Sorcery',
  'Instant',
  'Battle',
  'Land',
];

function inferredCardType(typeSuffix: string | null): string | null {
  if (!typeSuffix) {
    return null;
  }
  return TIMELINE_CARD_TYPES.find((type) => new RegExp(`\\b${type}\\b`, 'i').test(typeSuffix)) ?? null;
}

interface TimelineCardDecoration {
  bracketed: boolean;
  cardType: string | null;
  metadata: string | null;
}

function decorateCardSegments(segments: TimelineTextSegment[]): {
  segments: TimelineTextSegment[];
  decorations: Map<number, TimelineCardDecoration>;
} {
  const mutableSegments = segments.map((segment) => ({ ...segment }));
  const decorations = new Map<number, TimelineCardDecoration>();

  mutableSegments.forEach((segment, index) => {
    if (segment.kind !== 'card') {
      return;
    }
    const previous = mutableSegments[index - 1];
    const next = mutableSegments[index + 1];
    if (previous?.kind !== 'text' || next?.kind !== 'text' || !previous.text.endsWith('[')) {
      decorations.set(index, { bracketed: false, cardType: null, metadata: null });
      return;
    }
    const closing = next.text.match(/^\s*(?:\(([^()]*)\))?\]/);
    if (!closing) {
      decorations.set(index, { bracketed: false, cardType: null, metadata: null });
      return;
    }
    const typeSuffix = closing[1] ?? null;
    const cardType = segment.card_type ?? inferredCardType(typeSuffix);
    previous.text = previous.text.slice(0, -1);
    next.text = next.text.slice(closing[0].length);
    decorations.set(index, {
      bracketed: true,
      cardType,
      metadata: cardMetadata(typeSuffix, cardType),
    });
  });

  return { segments: mutableSegments, decorations };
}

/** Console lines start with the elapsed match time, e.g. `[4:27] You: ...`. */
const ELAPSED_PREFIX = /^\s*\[(\d+:\d{2}(?::\d{2})?)\]\s*/;

function elapsedLabel(event: GameTimelineRow): string | null {
  const first = event.text_segments?.length ? event.text_segments[0] : { kind: 'text' as const, text: event.text };
  if (first.kind !== 'text') {
    return null;
  }
  return ELAPSED_PREFIX.exec(first.text ?? '')?.[1] ?? null;
}

function TimelineText({
  event,
  returnHash,
  stripElapsed = false,
  compact = false,
  previewOnly = false,
}: {
  event: GameTimelineRow;
  returnHash?: string;
  /** Card names show their hover image only, with no link to the card page. */
  previewOnly?: boolean;
  /** The elapsed prefix is rendered separately (as the replay link). */
  stripElapsed?: boolean;
  compact?: boolean;
}) {
  const sourceSegments = (
    event.text_segments?.length ? event.text_segments : [{ kind: 'text' as const, text: event.text }]
  ).map((segment, index) => {
    if (segment.kind !== 'text') {
      return segment;
    }
    let text = stripElapsed && index === 0 ? segment.text.replace(ELAPSED_PREFIX, '') : segment.text;
    if (index === 0 && event.actor_role) {
      const prefix =
        event.actor_role === 'player'
          ? /^You(?:: | (?=attacking|blocking))/
          : /^Opponent(?:: | (?=attacking|blocking))/;
      text = text.replace(prefix, '');
    }
    return { ...segment, text: cleanEventText(text) };
  });
  const { decorations, segments } = decorateCardSegments(sourceSegments);
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.kind === 'text') {
          if (
            compact &&
            event.event_type === 'ability' &&
            segment.text.length > 130 &&
            index === segments.length - 1
          ) {
            const parts = segment.text.split(' - ');
            if (parts.length > 1) {
              const start = parts.shift();
              return (
                <span key={index}>
                  {start}
                  <details className="timeline-rules">
                    <summary>Ability text</summary>
                    {parts.join(' - ')}
                  </details>
                </span>
              );
            }
          }
          return segment.text ? <span key={`text-${index}`}>{segment.text}</span> : null;
        }
        const decoration = decorations.get(index);
        if (!decoration?.bracketed) {
          return (
            <CardLink
              key={`${segment.card_name}-${index}`}
              cardName={segment.card_name}
              previewOnly={previewOnly}
              returnHash={returnHash}
            >
              {formatCardName(segment.text)}
            </CardLink>
          );
        }
        const showCardType = !(
          event.event_type?.toLocaleLowerCase() === 'land' && decoration.cardType?.toLocaleLowerCase() === 'land'
        );
        return (
          <span key={`${segment.card_name}-${index}`} className="timeline-card-entry">
            <CardLink
              className="timeline-card-reference"
              cardName={segment.card_name}
              previewOnly={previewOnly}
              returnHash={returnHash}
            >
              <span className="timeline-card-bracket">[</span>
              {formatCardName(segment.text)}
              <span className="timeline-card-bracket">]</span>
            </CardLink>
            {decoration.cardType && showCardType ? <TypeChip compact type={decoration.cardType} /> : null}
            {decoration.metadata ? <span className="timeline-card-metadata">{decoration.metadata}</span> : null}
          </span>
        );
      })}
    </>
  );
}

export function TimelineList({
  rows,
  capture,
  details,
  timings = [],
  cardReturnHash,
  showFilters = true,
  compactFilters = false,
  filterActions,
  emptyState,
  replayHref,
  highlightTurn = null,
  cardPreviewOnly = false,
  replayInNewTab = false,
}: {
  rows: GameTimelineRow[];
  capture?: CaptureQuality | null;
  details?: GameTimelineRow[];
  timings?: GameTurnTimingRow[];
  cardReturnHash?: string;
  /** Deep link into the replay at this row, or null when the row has none. */
  replayHref?: (row: GameTimelineRow) => string | null;
  /** False hides the filter bar (search, event type, actor). */
  showFilters?: boolean;
  /** The narrower Live Scoreboard feed uses an actor dropdown. */
  compactFilters?: boolean;
  /** Additional controls that stay with search while the feed scrolls. */
  filterActions?: ReactNode;
  emptyState?: ReactNode;
  /**
   * A turn to scroll to and highlight (the AI Coach's "Show in timeline");
   * a new `token` asks again for the same turn. Filters that would hide it are cleared.
   */
  highlightTurn?: { turn: number; token: number } | null;
  /** Card names as hover previews only: nothing in a row leaves the page (the Review page's recap). */
  cardPreviewOnly?: boolean;
  /** The replay links open in a new tab, so the page the list sits on stays. */
  replayInNewTab?: boolean;
}) {
  const newTab = replayInNewTab ? { target: '_blank', rel: 'noreferrer' } : {};
  const [density, setDensity] = useState<Density>('standard');
  const [eventType, setEventType] = useState('');
  const [actor, setActor] = useState('');
  const [search, setSearch] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const [shownHighlight, setShownHighlight] = useState<{ turn: number; token: number } | null>(null);
  if (highlightTurn && highlightTurn.token !== shownHighlight?.token) {
    // Asked for a turn: show every event again so the turn is there to scroll to.
    setShownHighlight(highlightTurn);
    setDensity('detailed');
    setEventType('');
    setActor('');
    setSearch('');
  }
  useEffect(() => {
    if (!shownHighlight) return;
    const target = wrapRef.current?.querySelector(`[data-turn="${shownHighlight.turn}"]`);
    // Land immediately on a deep link so content loading above the timeline
    // can be scroll-anchored. In-page requests still animate.
    target?.scrollIntoView?.({ block: 'start', behavior: shownHighlight.token === 0 ? 'instant' : 'smooth' });
  }, [shownHighlight]);
  const needle = search.trim().toLocaleLowerCase();

  const turns = useMemo(() => {
    const all = details?.length ? [...rows, ...details].sort((a, b) => (a.id ?? 0) - (b.id ?? 0)) : rows;
    return groupByTurn(all, timings).map((group) => {
      const header = group.events.find((row) => row.event_type === 'turn')?.text ?? '';
      const owner = /OPPONENT['’]S TURN/i.test(header) ? 'Opponent' : /YOUR TURN/i.test(header) ? 'You' : null;
      return {
        ...group,
        owner,
        life: lastLife(group.events),
        events: group.events.filter((row) => row.event_type !== 'turn'),
      };
    });
  }, [rows, details, timings]);
  const visibleRows = useMemo(() => turns.flatMap((group) => group.events), [turns]);
  const eventTypes = useMemo(() => Array.from(new Set(visibleRows.map(effectiveEventType))).sort(), [visibleRows]);
  const groups = useMemo(
    () =>
      turns
        .map((group) => ({
          ...group,
          events: group.events.filter((row) => {
            const type = effectiveEventType(row);
            if (eventType && type !== eventType) return false;
            if (actor && (row.actor_role ?? 'system') !== actor) return false;
            if (needle)
              return (eventTypeLabel(type) + ' ' + cleanEventText(row.text)).toLocaleLowerCase().includes(needle);
            return eventType || included(row, density);
          }),
        }))
        .filter((group) => group.events.length || (!actor && !eventType && !needle && density !== 'highlights')),
    [turns, density, actor, eventType, needle],
  );
  const count = groups.reduce((sum, group) => sum + group.events.length, 0);
  const empty = turns.length === 0;
  const placeholder = emptyState ?? <p className="empty-state">No timeline events were captured for this game.</p>;
  if (empty && !filterActions)
    return (
      <>
        <CaptureNotice counts={capture} />
        {placeholder}
      </>
    );

  return (
    <div className="timeline-wrap" ref={wrapRef}>
      {showFilters ? (
        <div className="timeline-filter" role="group" aria-label="Timeline filters">
          <input
            aria-label={compactFilters ? 'Search' : 'Search Card or Text'}
            type="search"
            value={search}
            placeholder={compactFilters ? 'Card or text' : 'Search Card or Text'}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select aria-label="Event Type" value={eventType} onChange={(event) => setEventType(event.target.value)}>
            <option value="">All events</option>
            {eventTypes.map((type) => (
              <option key={type} value={type}>
                {eventTypeLabel(type)}
              </option>
            ))}
          </select>
          {compactFilters ? (
            <select aria-label="Actor" value={actor} onChange={(event) => setActor(event.target.value)}>
              {ACTOR_FILTERS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ) : (
            <div className="opponents-section-switch timeline-actor-switch" role="group" aria-label="Actor">
              {ACTOR_FILTERS.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={actor === value} onClick={() => setActor(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          <select
            aria-label="Timeline detail"
            value={density}
            onChange={(e) => setDensity(e.target.value as Density)}
          >
            <option value="standard">Standard</option>
            <option value="highlights">Highlights</option>
            <option value="detailed">Detailed</option>
          </select>
          <span className="timeline-count" role="status">
            {count} of {visibleRows.length} events
          </span>
          {filterActions}
        </div>
      ) : null}
      <CaptureNotice counts={capture} />
      {empty ? (
        placeholder
      ) : groups.length === 0 ? (
        <p className="empty-state">No events match the current filters.</p>
      ) : (
        <ol className="timeline">
          {groups.map((group, groupIndex) => {
            const life = group.life;
            return (
              <li
                key={`${group.turnLabel}-${groupIndex}`}
                className={
                  shownHighlight && group.turnNumber === shownHighlight.turn
                    ? 'timeline-turn timeline-turn-highlight'
                    : 'timeline-turn'
                }
                data-turn={group.turnNumber ?? undefined}
              >
                <div className="timeline-turn-header">
                  <strong>{group.turnLabel}</strong>
                  <div className="timeline-turn-meta">
                    {group.timing ? (
                      <span
                        className="timeline-turn-duration"
                        title={`${
                          group.timing.timing_source === 'estimated_header_events' ? 'Estimated' : 'Live'
                        } turn timing`}
                      >
                        {timingRoleLabel(group.timing.role)} · {formatTurnDuration(group.timing.duration_seconds)}
                        {group.timing.timing_source === 'estimated_header_events' ? ' · Estimated' : ''}
                      </span>
                    ) : group.owner ? (
                      <span className="timeline-turn-duration">{group.owner}</span>
                    ) : null}
                    {life ? (
                      <span className="timeline-life" title="Life totals (you – opponent)">
                        ♥ {life}
                      </span>
                    ) : null}
                  </div>
                </div>
                <ul>
                  {actionGroups(group.events, density === 'standard' && !needle && !eventType && !actor).map(
                    (batch, index) => {
                      const lines = batch.map((event, eventIndex) => {
                        const href = replayHref?.(event) ?? null;
                        const elapsed = elapsedLabel(event);
                        return (
                          <li
                            key={event.id ?? index + '-' + eventIndex}
                            data-event-id={event.id}
                            className={actorClass(event.actor_role)}
                          >
                            <span className="timeline-time">
                              {href && elapsed ? (
                                <>
                                  <a
                                    className="timeline-replay-link replay-wide-only"
                                    href={href}
                                    {...newTab}
                                    aria-label={'Watch the replay from ' + elapsed}
                                    title="Watch the replay from this moment"
                                  >
                                    <Play aria-hidden="true" />
                                    {elapsed}
                                  </a>
                                  <span className="timeline-elapsed replay-narrow-only">[{elapsed}]</span>
                                </>
                              ) : (
                                elapsed
                              )}
                            </span>
                            <span className="timeline-actor">{actorLabel(event.actor_role)}</span>
                            <span className={`timeline-chip timeline-chip-${effectiveEventType(event)}`}>
                              {eventTypeLabel(effectiveEventType(event))}
                            </span>
                            <span className="timeline-text">
                              <TimelineText
                                event={event}
                                previewOnly={cardPreviewOnly}
                                returnHash={cardReturnHash}
                                stripElapsed={Boolean(elapsed)}
                                compact={density === 'standard' && !needle && !eventType && !actor}
                              />
                            </span>
                            {href && !elapsed ? (
                              <a
                                className="timeline-replay-link timeline-replay-link-icon replay-wide-only"
                                href={href}
                                {...newTab}
                                aria-label="Watch the replay from this event"
                                title="Watch the replay from this event"
                              >
                                <Play aria-hidden="true" />
                              </a>
                            ) : null}
                          </li>
                        );
                      });
                      if (batch.length === 1) return lines[0];
                      return (
                        <li key={'batch-' + (batch[0].id ?? index)} className="timeline-group">
                          <details>
                            <summary>
                              <span className="timeline-time">{elapsedLabel(batch[0])}</span> {groupTitle(batch)}
                            </summary>
                            <ul>{lines}</ul>
                          </details>
                        </li>
                      );
                    },
                  )}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
