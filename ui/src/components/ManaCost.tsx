import 'mana-font/css/mana.min.css';
import { manaCostSymbols, manaSymbolClass, type CardManaInfo } from '../manaCosts';

/** Generic and variable costs ({2}, {10}, {X}): a number or letter, not a pip. */
const PLAIN_SYMBOL = /^\{(\d+|[XYZ])\}$/;

/**
 * A card's mana cost as official MTG symbols, rendered from the bundled
 * mana-font icon set (works offline; covers hybrid, twobrid, Phyrexian,
 * snow, and colorless pips). A generic number or X sits on the same grey disc
 * in the dashboard's own typeface: the icon font's numerals are a different
 * face from every other number on the page. Lands and unknown costs render a dash.
 */
export function ManaCost({ info }: { info: CardManaInfo | null | undefined }) {
  if (!info || !info.mana_cost) {
    return <>—</>;
  }
  const symbols = manaCostSymbols(info.mana_cost);
  if (symbols.length === 0) {
    return <>—</>;
  }
  return (
    <span className="mana-cost" aria-label={`Mana cost ${info.mana_cost}`}>
      {symbols.map((symbol, index) => {
        const plain = PLAIN_SYMBOL.exec(symbol);
        return plain ? (
          <i key={`${symbol}-${index}`} aria-hidden="true" className="ms ms-cost ms-shadow mana-num" title={symbol}>
            <span className={plain[1].length > 1 ? 'mana-num-wide' : undefined}>{plain[1]}</span>
          </i>
        ) : (
          <i
            key={`${symbol}-${index}`}
            aria-hidden="true"
            className={`ms ms-cost ms-shadow ${manaSymbolClass(symbol)}`}
            title={symbol}
          />
        );
      })}
    </span>
  );
}
