import { ManaOdds } from './ManaOdds';
/**
 * The deck page's Mana Curve: the newest registered list's nonland cards by
 * mana value (creatures and other spells stacked), the average cost, the
 * lands, and the colors the spells' costs ask for. The figures are
 * `manaCurve.ts`, which the deck report's PDF reads too.
 */
import 'mana-font/css/mana.min.css';
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  safePolygon,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
} from '@floating-ui/react';
import { useState } from 'react';
import {
  averageText,
  bucketSummary,
  bucketWords,
  colorText,
  curveAxis,
  unknownText,
  type CurveBucket,
  type CurveCardLine,
  type ManaCurve,
} from '../manaCurve';
import { CardLink } from './CardLink';
import { ManaCost } from './ManaCost';
import { MetricCard } from './MetricCard';
import { Section } from './Section';
import '../manaCurve.css';

export const MANA_CURVE_SECTION_ID = 'deck-mana-curve';

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function CardLines({ title, cards }: { title: string; cards: CurveCardLine[] }) {
  if (!cards.length) return null;
  return (
    <div className="mana-curve-pop-group">
      <span className="mana-curve-pop-label">{title}</span>
      <ul>
        {cards.map((card) => (
          <li key={card.name}>
            <span className="mana-curve-pop-qty">{card.quantity}</span>
            <CardLink cardName={card.name} previewOnly>
              {card.face}
            </CardLink>
            {/* A card with a mana value but no printed cost shows none. */}
            {card.cost ? (
              <span className="mana-curve-pop-cost">
                <ManaCost info={{ mana_cost: card.cost, cmc: 0 }} />
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One column: the stacked bar with its count on top, the mana-value chip; its cards on hover and focus. */
function CurveColumn({ bucket, top }: { bucket: CurveBucket; top: number }) {
  const [open, setOpen] = useState(false);
  const {
    context,
    floatingStyles,
    refs: { setFloating, setReference },
  } = useFloating({
    open,
    onOpenChange: setOpen,
    placement: 'top',
    middleware: [offset(8), flip({ padding: 12 }), shift({ padding: 12 })],
    whileElementsMounted: autoUpdate,
  });
  const hover = useHover(context, { delay: { open: 60, close: 120 }, handleClose: safePolygon() });
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });
  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);
  const height = top ? (100 * bucket.count) / top : 0;
  const creatures = bucket.cards.filter((card) => card.creature);
  const others = bucket.cards.filter((card) => !card.creature);
  return (
    <li className="mana-curve-col">
      <button
        type="button"
        ref={setReference}
        className="mana-curve-col-button"
        aria-label={bucketWords(bucket)}
        data-open={open || undefined}
        {...getReferenceProps()}
      >
        <span className="mana-curve-track">
          {bucket.count ? (
            <>
              <span className="mana-curve-count">{bucket.count}</span>
              <span className="mana-curve-stack" style={{ height: `${height}%` }}>
                {bucket.other ? <span className="mana-curve-other" style={{ flexGrow: bucket.other }} /> : null}
                {bucket.creatures ? <span className="mana-curve-creatures" style={{ flexGrow: bucket.creatures }} /> : null}
              </span>
            </>
          ) : null}
        </span>
        <span className="mana-curve-chip">{bucket.label}</span>
      </button>
      {open ? (
        <FloatingPortal>
          <div ref={setFloating} className="mana-curve-pop" style={floatingStyles} {...getFloatingProps()}>
            <strong className="mana-curve-pop-title">
              {bucketWords(bucket)} · {plural(bucket.count, 'card')}
            </strong>
            {bucket.count ? (
              <>
                <CardLines title={`Creatures (${bucket.creatures})`} cards={creatures} />
                <CardLines title={`Other spells (${bucket.other})`} cards={others} />
              </>
            ) : (
              <span className="mana-curve-pop-empty">No cards at {bucketWords(bucket)}.</span>
            )}
          </div>
        </FloatingPortal>
      ) : null}
    </li>
  );
}

function CurveBody({ curve }: { curve: ManaCurve }) {
  const unknown = unknownText(curve);
  const average = averageText(curve);
  const axis = curveAxis(curve.max);
  return (
    <div className="mana-curve-body">
      <div className="mana-curve-main">
        <ul className="visually-hidden" aria-label="Mana curve">
          {curve.buckets.map((bucket) => (
            <li key={bucket.label}>{bucketSummary(bucket)}</li>
          ))}
        </ul>
        <div className="mana-curve-plot">
          {/* The count axis: a line and its number per tick, behind the columns. */}
          <div className="mana-curve-axis" aria-hidden="true">
            {axis.ticks.map((tick) => (
              <span
                key={tick}
                className={tick ? 'mana-curve-tick' : 'mana-curve-tick mana-curve-tick-base'}
                style={{ bottom: `${(100 * tick) / axis.top}%` }}
              >
                <span className="mana-curve-tick-label">{tick}</span>
              </span>
            ))}
          </div>
          <ol className="mana-curve-chart" aria-label="Mana curve chart: point at or focus a column for its cards">
            {curve.buckets.map((bucket) => (
              <CurveColumn key={bucket.label} bucket={bucket} top={axis.top} />
            ))}
          </ol>
        </div>
        <p className="mana-curve-legend">
          <span>
            <i className="mana-curve-swatch mana-curve-creatures" aria-hidden="true" />
            Creatures ({curve.creatures})
          </span>
          <span>
            <i className="mana-curve-swatch mana-curve-other" aria-hidden="true" />
            Other spells ({curve.other})
          </span>
          <span className="mana-curve-hint">Point at a column for its cards</span>
        </p>
        {unknown ? <p className="mana-curve-note">{unknown}.</p> : null}
      </div>
      <div className="mana-curve-side">
        <div className="mana-curve-tiles">
          <MetricCard label="Average cost" value={average ?? '—'} />
          <MetricCard
            label="Lands"
            value={
              <>
                {curve.lands}
                <span className="mana-curve-of"> of {curve.total}</span>
              </>
            }
          />
        </div>
        {curve.colors.length ? (
          <div className="mana-curve-colors">
            <h4 className="mana-curve-colors-head">Colors your spells ask for</h4>
            <ul>
              {curve.colors.map((entry) => (
                <li key={entry.color} className={`mana-curve-color mana-curve-color-${entry.color.toLowerCase()}`}>
                  <i aria-hidden="true" className={`ms ms-cost ms-shadow ms-${entry.color.toLowerCase()} mana-curve-symbol`} />
                  <span className="mana-curve-color-name">{entry.name}</span>
                  <span className="mana-curve-color-track" aria-hidden="true">
                    <span style={{ width: `${entry.share}%` }} />
                  </span>
                  <span className="mana-curve-color-value">{colorText(entry)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The section; `curve` null when the deck has no list recorded. */
export function ManaCurveSection({ curve, library }: { curve: ManaCurve | null; library?: { size: number; lands: number } }) {
  const description = curve
    ? `Your deck's newest list · ${plural(curve.nonland + curve.unknown, 'nonland card')}, lands left out.`
    : undefined;
  return (
    <Section id={MANA_CURVE_SECTION_ID} title="Mana Curve" description={description}>
      <div className="mana-curve">
        {curve && curve.total > 0 ? (
          <>
            <CurveBody curve={curve} />
            {library && <ManaOdds key={`${library.size}-${library.lands}`} {...library} />}
          </>
        ) : (
          <p className="mana-curve-empty">No deck list recorded for this deck yet.</p>
        )}
      </div>
    </Section>
  );
}
