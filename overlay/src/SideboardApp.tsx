import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { PlanGames, PlanRow } from './components/PlanView';
import { sideboardNotes } from './sideboardNotes';
import { planCount, planFooter } from './sideboardPlan';
import { tauri } from './tauri';
import type { OverlaySideboardPlan, Settings } from './types';

type View = Pick<Settings, 'scale' | 'palette' | 'highContrast'> & {
  id: string;
  plan: OverlaySideboardPlan;
};

function Swaps({ plan, expanded, toggle }: { plan: OverlaySideboardPlan; expanded: boolean; toggle: () => void }) {
  const [summary, source] = planFooter(plan);
  const notes = sideboardNotes(plan.note);
  const personal = notes ? notes.personal : plan.note;
  const labels = plan.source === 'last_match'
    ? { in: 'Brought in', out: 'Took out' }
    : { in: 'Bring in', out: 'Take out' };
  return (
    <div class="sb-body">
      <div class="sb-match">
        <strong>{plan.deck}</strong>
        <span>vs {plan.opponent}</span>
      </div>
      <div class="sb-next">
        <strong>Game {plan.next_game} next</strong>
        {plan.chooser && <span>{plan.chooser === 'you' ? 'You choose' : 'They choose'} play or draw</span>}
      </div>
      {plan.source === 'last_match' && <div class="sb-history">No saved plan. Here’s what you swapped last time.</div>}
      {(['in', 'out'] as const).map(side => {
        const cards = side === 'in' ? plan.cards_in : plan.cards_out;
        return (
          <section key={side}>
            <h3 class={side}>{labels[side]} · {planCount(cards)}</h3>
            {cards.map(card => <PlanRow key={card.name} card={card} side={side} />)}
          </section>
        );
      })}
      {notes && notes.all.length > 0 && (
        <section class="sb-notes">
          <div class="sb-notes-head">
            <h3>AI notes</h3>
            {notes.more && (
              <button aria-expanded={expanded} onClick={toggle}>
                {expanded ? 'Key points' : 'Show all'}
              </button>
            )}
          </div>
          <ul class={!expanded && notes.more ? 'sb-brief' : ''}>
            {(expanded ? notes.all : notes.brief).map(({ label, text }) => (
              <li><span>{label && <strong class={label.toLowerCase()}>{label} </strong>}{text}</span></li>
            ))}
          </ul>
        </section>
      )}
      {personal && <div class="plan-note">{personal}</div>}
      <footer><span>{summary}</span><strong>{source}</strong></footer>
    </div>
  );
}

export function SideboardApp() {
  const [view, setView] = useState<View | null>(null);
  const [minimizedId, setMinimizedId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const minimized = view !== null && minimizedId === view.id;
  const scale = Math.min((view?.scale ?? 100) / 100, screen.width ? (screen.width - 16) / 464 : 2);

  useLayoutEffect(() => {
    let disposed = false;
    let received = false;
    let off: (() => void) | undefined;
    void (async () => {
      off = await tauri.listen<View | null>('sideboard-view', next => {
        received = true;
        setView(next);
      });
      if (disposed) return off();
      const initial = await tauri.invoke<View | null>('sideboard_view');
      if (!disposed && !received) setView(initial);
    })();
    return () => { disposed = true; off?.(); };
  }, []);

  useLayoutEffect(() => {
    const box = panel.current;
    if (!view || !box) return;
    // Measure the full list even when the native window caps its height.
    const body = box.querySelector<HTMLElement>('.sb-body');
    const height = box.offsetHeight + (body ? body.scrollHeight - body.clientHeight : 0);
    void tauri.invoke('size_sideboard', {
      id: view.id, minimized, width: Math.ceil(box.offsetWidth * scale), height: Math.ceil(height * scale),
    });
  }, [view, minimized, scale, expandedId]);

  if (!view) return null;
  const { id, plan } = view;
  const label = minimized ? 'Restore sideboard' : 'Minimize sideboard';
  return (
    <div class="root sb-root" style={{ '--scale': scale }}
      data-palette={view.palette} data-contrast={view.highContrast ? 'high' : undefined}>
      <div ref={panel} class={minimized ? 'sb-popup sb-mini' : 'sb-popup'} role="region" aria-label="Sideboard">
        <header>
          <div class="sb-grip" title="Drag to move" onMouseDown={event => {
            if (event.button === 0) void tauri.startDragging();
          }}>
            <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true">
              {[3, 8, 13].map(y => [2, 8].map(x => <circle key={x} cx={x} cy={y} r="1.4" />))}
            </svg>
            Sideboard{minimized ? ` · Game ${plan.next_game}` : <PlanGames plan={plan} />}
          </div>
          <button aria-label={label} title={label} onClick={() => setMinimizedId(minimized ? null : id)}>
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
              {minimized ? <rect x="2" y="3" width="12" height="10" rx="1.5" /> : <path d="M2 8h12" />}
            </svg>
          </button>
        </header>
        {!minimized && <Swaps key={id} plan={plan} expanded={expandedId === id}
          toggle={() => setExpandedId(expandedId === id ? null : id)} />}
      </div>
    </div>
  );
}
