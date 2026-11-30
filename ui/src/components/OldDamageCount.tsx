import type { ReactNode } from 'react';
import { OLD_DAMAGE_LABEL, OLD_DAMAGE_TOOLTIP } from '../damageCount';
import { Badge } from './Badge';

/** A number counted the old way: the value with a small muted "old count" after it. */
export function OldDamageValue({ value, title = OLD_DAMAGE_TOOLTIP }: { value: ReactNode; title?: string }) {
  return (
    <span className="stat-with-drawn" title={title}>
      {value} <span className="stat-drawn-suffix">old count</span>
    </span>
  );
}

/** One line under figures counted the old way, the detail in its tooltip. */
export function OldDamageNote({ children }: { children: ReactNode }) {
  return (
    <p className="draw-quality-reason old-damage-note" title={OLD_DAMAGE_TOOLTIP}>
      <Badge tone="neutral" title={OLD_DAMAGE_TOOLTIP}>
        {OLD_DAMAGE_LABEL}
      </Badge>
      <span>{children}</span>
    </p>
  );
}
