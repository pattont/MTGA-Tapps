import { chooserText, frontFace, gameChips, planFooter } from '../sideboardPlan';
import type { OverlaySideboardPlan, PlanCard } from '../types';
import { ManaCost } from './ManaCost';

export function PlanRow({ card, side }: { card: PlanCard; side: 'in' | 'out' }) {
  return (
    <div class={`plan-row ${side}`}>
      <span class="q">
        {side === 'in' ? '+' : '−'}
        {card.quantity}
      </span>
      <span class="nm" title={card.name}>
        {frontFace(card.name)}
      </span>
      <ManaCost cost={card.mana_cost} />
    </div>
  );
}

/** The header's game chips: W/L for games played, the next one dashed. */
export function PlanGames({ plan }: { plan: OverlaySideboardPlan }) {
  return (
    <span class="plan-games" aria-label={`Game ${plan.next_game} next`}>
      {gameChips(plan).map((chip, index) => (
        <i key={index} class={`plan-g ${chip.tone}`}>
          {chip.label}
        </i>
      ))}
    </span>
  );
}

/**
 * Between the games of a Best-of-3, in place of the library: the saved
 * plan (In, Out, the note), or with none what was boarded in the last
 * match against this deck. Mirrored by the Stream Kit overlay widget.
 */
export function PlanView({ plan }: { plan: OverlaySideboardPlan }) {
  const chooser = chooserText(plan);
  const [left, right] = planFooter(plan);
  const saved = plan.source === 'plan';
  return (
    <div class="plan-view" role="group" aria-label="Sideboard plan">
      <div class="plan-next">
        <span class="k">Game {plan.next_game} next</span>
        {chooser ? <span class="plan-chip">{chooser}</span> : null}
      </div>
      {saved ? null : <div class="plan-empty">No plan saved. Last time you boarded:</div>}
      {saved ? (
        <div class="plan-sec in">
          <span class="k">In</span>
        </div>
      ) : null}
      {plan.cards_in.map((card) => (
        <PlanRow key={`in|${card.name}`} card={card} side="in" />
      ))}
      {saved && plan.cards_in.length === 0 ? <div class="plan-empty">Nothing in</div> : null}
      {saved ? (
        <div class="plan-sec out">
          <span class="k">Out</span>
        </div>
      ) : null}
      {plan.cards_out.map((card) => (
        <PlanRow key={`out|${card.name}`} card={card} side="out" />
      ))}
      {saved && plan.cards_out.length === 0 ? <div class="plan-empty">Nothing out</div> : null}
      {plan.note ? <div class="plan-note">{plan.note}</div> : null}
      <div class="plan-foot">
        <span>{left}</span>
        <span>{right}</span>
      </div>
    </div>
  );
}
