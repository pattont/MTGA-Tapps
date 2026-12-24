import { ChevronDown, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { planNote } from '../ai/planNote';
import type { SideboardPlan } from '../sideboardApi';

export function SavedPlanNote({ plan }: { plan: SideboardPlan }) {
  const [expanded, setExpanded] = useState(true);
  const note = planNote(plan);
  if (!note) return <p className="sbg-note">{plan.note}</p>;

  const points = expanded ? note.points : note.brief;
  const sameSwaps = note.variants.length === 1 && note.variants[0].orders.length === 2 && note.variants[0].matches;
  return (
    <>
      <div className="sbg-coach-note">
        <div className="sbg-coach-head">
          <span className="sbg-coach-source">
            <Sparkles size={15} aria-hidden="true" /> Suggested by AI
            <span>{note.date}</span>
          </span>
          {sameSwaps && <span className="sbg-note-pill">Same swaps on play and draw</span>}
          {note.more && (
            <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? 'Show less' : 'Show all'}
              <ChevronDown size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        {!sameSwaps && note.variants.map(({ orders, matches, added, removed }) => (
          <div key={orders[0]} className="sbg-note-row">
            {orders.map(order => <span key={order} className={`sbg-note-pill sbg-note-${order.toLowerCase()}`}>{order}</span>)}
            {matches ? 'Use the swaps above' : (
              <>
                {added.map(line => <span className="sbg-note-pill sbg-note-in" key={line}>+{line}</span>)}
                {removed.map(line => <span className="sbg-note-pill sbg-note-out" key={line}>−{line}</span>)}
              </>
            )}
          </div>
        ))}
        {points.length > 0 && (
          <ul>
            {points.map((point, index) => <li key={index}>{point}</li>)}
          </ul>
        )}
        {note.watchFor.length > 0 && (
          <div className="sbg-note-row">
            <strong>Watch for</strong>
            {note.watchFor.map((card, index) => <span key={index} className="sbg-note-pill">{card}</span>)}
          </div>
        )}
      </div>
      {note.personal && <p className="sbg-note">{note.personal}</p>}
    </>
  );
}
