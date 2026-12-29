import type { ReactNode } from 'react';
import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Shared page section. Collapsible everywhere so long pages can be tidied;
 * previously four near-identical copies existed (only the game page could
 * collapse).
 */
export function Section({
  id,
  title,
  regionLabel,
  description,
  headingAction,
  badge,
  children,
  collapsible = true,
  defaultCollapsed = false,
}: {
  id: string;
  /** Omit when the page heading already names this content (e.g. All Games). */
  title?: string;
  /** Name the section as a landmark when it is a major page region. */
  regionLabel?: string;
  description?: string;
  /** Optional action aligned beside the collapse control. */
  headingAction?: ReactNode;
  /** Small status tag beside the title, visible even while collapsed. */
  badge?: ReactNode;
  children: ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const contentId = `${id}-content`;
  const descriptionLine = description ? <p className="section-description">{description}</p> : null;

  if (!collapsible) {
    return (
      <section className="dashboard-section" id={id} aria-label={regionLabel}>
        <div className="section-heading">
          <div>
            {title ? <SectionTitle title={title} badge={badge} /> : null}
            {descriptionLine}
          </div>
          {headingAction}
        </div>
        {children}
      </section>
    );
  }

  return (
    <section
      className={collapsed ? 'dashboard-section dashboard-section-collapsed' : 'dashboard-section'}
      id={id}
      aria-label={regionLabel}
    >
      <div className="section-heading">
        {title ? <SectionTitle title={title} badge={badge} /> : descriptionLine}
        <div className="section-heading-actions">
          {headingAction}
          <button
            type="button"
            className="section-collapse-button"
            aria-controls={contentId}
            aria-expanded={!collapsed}
            aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${title ?? 'section'}`}
            title={`${collapsed ? 'Expand' : 'Collapse'} ${title ?? 'section'}`}
            onClick={() => setCollapsed((current) => !current)}
          >
            {collapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
          </button>
        </div>
      </div>
      <div className="section-content" id={contentId} hidden={collapsed}>
        {title ? descriptionLine : null}
        {children}
      </div>
    </section>
  );
}

// Always the same wrapper, so the heading isn't remounted when a badge
// appears after its data loads.
function SectionTitle({ title, badge }: { title: string; badge?: ReactNode }) {
  return (
    <div className="section-title-row">
      <h3>{title}</h3>
      {badge}
    </div>
  );
}
