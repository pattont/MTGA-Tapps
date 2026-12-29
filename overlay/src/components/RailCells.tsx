import { Fragment } from 'preact';
import { BAR_LABELS, pillValue, type BarPillId, type PillValue } from '../barModel';
import type { OverlayPayload } from '../types';

function reading(value: PillValue | null) {
  if (!value) return <span class="v">—</span>;
  switch (value.id) {
    case 'library':
      return <>
        <span class={`v lib${value.size >= 100 ? ' wide' : ''}`}><b>{value.left}</b><span class="of">/{value.size}</span></span>
        <span class={`bar ${value.tone}`}><i style={{ width: value.size ? `${100 * value.left / value.size}%` : '0%' }} /></span>
      </>;
    case 'land':
      return <span class={`v land${value.danger ? ' danger' : ''}`}>{value.pct}<span class="of">%</span></span>;
    case 'turn':
      return <span class="v">{value.turn}</span>;
    case 'oppLands':
      return <span class="v">{value.count}</span>;
    case 'today': {
      const record = [value.wins, value.losses, ...(value.draws ? [value.draws] : [])].join('–');
      return <span class="v" title={record} style={{ fontSize: `${Math.min(14, 54 / record.length)}px`, lineHeight: '14px' }}>{record}</span>;
    }
    case 'flood':
      return <span class={`v compact-stat zone-${value.status}`} title={value.label}>{({ flood: 'Flood', screw: 'Screw', streak: 'Streak', normal: 'OK' })[value.status]}</span>;
    case 'rank':
      return <span class="v compact-stat" title={[value.text, value.step].filter(Boolean).join(' ')}>{value.text.replace(/^([A-Za-z]{3})[a-z]+/, '$1').split(' #')[0]}</span>;
  }
}

export function RailCells({ order, payload, landsInPlay }: {
  order: BarPillId[]; payload: OverlayPayload | null; landsInPlay: number | null;
}) {
  return <>{order.map((id) => {
    const value = pillValue(id, payload, landsInPlay);
    const label = BAR_LABELS[id];
    const name = id === 'library' ? 'Library' : label.name;
    return <Fragment key={id}>
      <div class="sep" />
      <div class="cell" aria-label={name} title={label.name}>
        <span class="k">{id === 'library' ? 'Deck' : label.label}</span>
        {reading(value)}
        {id === 'library' && !value && <span class="bar ok"><i style={{ width: '0%' }} /></span>}
      </div>
    </Fragment>;
  })}</>;
}
