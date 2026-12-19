import { useRef, useState } from 'preact/hooks';
import { BAR_LABELS, BAR_PILLS, OPP_RAIL, type RailId } from '../barModel';
import type { Settings } from '../types';
import { Grip } from './Icons';

export function RailEditor({ settings, onChange }: { settings: Settings; onChange: (s: Settings) => void }) {
  const [side, setSide] = useState<'deck' | 'opponent'>('deck');
  const opponent = !settings.deckPanel || (side === 'opponent' && settings.opponentPanel);
  const field = opponent ? 'opponentRailOrder' : 'railOrder';
  const labels = { ...BAR_LABELS, ...OPP_RAIL };
  const choices: RailId[] = opponent
    ? Object.keys(OPP_RAIL) as RailId[]
    : BAR_PILLS.filter((id) => id !== 'oppLands');
  const shown: RailId[] = settings[field].filter((id) => choices.includes(id));
  const hidden = choices.filter((id) => !shown.includes(id));
  const save = (order: RailId[]) => onChange({ ...settings, [field]: order });
  const [over, setOver] = useState<string | null>(null);
  const start = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const move = (id: RailId, index: number) => {
    const next = shown.filter((item) => item !== id);
    if (index >= 0) next.splice(index, 0, id);
    const focused = document.activeElement;
    save(next);
    if (focused instanceof HTMLElement && focused.dataset.stat === id) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.rail-editor [data-stat="${id}"]`)?.focus({ preventScroll: true }));
    }
  };
  const row = (id: RailId) => {
    const index = shown.indexOf(id);
    const name = labels[id].label;
    return (
      <button key={id} type="button" data-stat={id} aria-pressed={index >= 0}
        title={labels[id].name} class={over === id ? 'target' : ''}
        onKeyDown={(event) => {
          if (index < 0 || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
          event.preventDefault();
          move(id, Math.max(0, index + (event.key === 'ArrowUp' ? -1 : 1)));
        }}
        onClick={(event) => {
          if (event.detail === 0 || (start.current && !start.current.moved)) move(id, index < 0 ? shown.length : -1);
          start.current = null;
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          start.current = { x: event.clientX, y: event.clientY, moved: false };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const origin = start.current;
          if (!origin || Math.hypot(origin.x - event.clientX, origin.y - event.clientY) < 4) return;
          origin.moved = true;
          const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-stat], [data-list]');
          setOver(target?.dataset.stat ?? target?.dataset.list ?? null);
        }}
        onPointerCancel={() => { start.current = null; setOver(null); }}
        onPointerUp={() => {
          if (over) {
            start.current = null;
            const dest = shown.indexOf(over as RailId);
            if (over !== id) move(id, over === 'visible' ? shown.length : dest);
          }
          setOver(null);
        }}>
        <Grip />{name}
      </button>
    );
  };
  return (
    <details class="box rail-editor">
      <summary>Customize rails</summary>
      {settings.deckPanel && settings.opponentPanel && (
        <div class="seg" role="group" aria-label="Rail to customize">
          {(['deck', 'opponent'] as const).map((id) => (
            <button key={id} type="button" class={side === id ? 'on' : ''} onClick={() => setSide(id)}>{id === 'deck' ? 'My deck' : 'Opponent'}</button>
          ))}
        </div>
      )}
      <p>Drag or use ↑↓ to reorder.<br />Click to show or hide.</p>
      <div class="rail-lists">
        <div data-list="visible" class={over === 'visible' ? 'target' : ''}><span class="box-h">Shown</span>{shown.map(row)}</div>
        <div data-list="hidden" class={over === 'hidden' ? 'target' : ''}><span class="box-h">Hidden</span>{hidden.map(row)}</div>
      </div>
      {opponent && <p>Grave mana adds up the mana values of all cards in their graveyard.</p>}
    </details>
  );
}
