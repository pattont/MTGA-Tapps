import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ManaCost } from './ManaCost';

describe('ManaCost', () => {
  it('draws a generic number and X as text on the disc, coloured pips from the icon font', () => {
    const { container } = render(<ManaCost info={{ mana_cost: '{X}{2}{G}{G}', cmc: 4 }} />);
    const symbols = [...container.querySelectorAll('.mana-cost > i')];
    expect(symbols.map((symbol) => symbol.textContent)).toEqual(['X', '2', '', '']);
    expect(symbols[1].className).toBe('ms ms-cost ms-shadow mana-num');
    expect(symbols[2].className).toContain('ms-g');
    expect(container.querySelector('.mana-cost')?.getAttribute('aria-label')).toBe('Mana cost {X}{2}{G}{G}');
  });

  it('keeps hybrid and two-digit costs readable, and a dash for no cost', () => {
    const { container, rerender } = render(<ManaCost info={{ mana_cost: '{10}{2/W}', cmc: 12 }} />);
    const symbols = [...container.querySelectorAll('.mana-cost > i')];
    expect(symbols[0].querySelector('.mana-num-wide')?.textContent).toBe('10');
    expect(symbols[1].className).toContain('ms-2w');
    rerender(<ManaCost info={null} />);
    expect(container.textContent).toBe('—');
  });
});
