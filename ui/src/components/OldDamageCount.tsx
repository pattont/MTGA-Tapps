import type { ReactNode } from 'react';
import { OLD_DAMAGE_TOOLTIP } from '../damageCount';

/** A number counted the old way: the value with a small muted "old count" after it. */
export function OldDamageValue({ value, title = OLD_DAMAGE_TOOLTIP }: { value: ReactNode; title?: string }) {
  return (
    <span className="stat-with-drawn" title={title}>
      {value} <span className="stat-drawn-suffix">old count</span>
    </span>
  );
}
