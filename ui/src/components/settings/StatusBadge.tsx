import { Badge } from '../Badge';

export type BadgeTone = 'on' | 'off' | 'update' | 'warn';

/** A Settings card's state tag beside its title. */
export function StatusBadge({ tone, children }: { tone: BadgeTone; children: string }) {
  return <Badge className={`settings-badge settings-badge-${tone}`}>{children}</Badge>;
}
