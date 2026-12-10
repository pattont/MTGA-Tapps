import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { commandersFromJoined } from '../commanderNames';
import { CommanderLine } from './CommanderLine';

describe('CommanderLine', () => {
  it('names both commanders as card links, a two-faced one by its front face', () => {
    render(
      <CommanderLine
        opponent={['Etali, Primal Conqueror // Etali, Primal Sickness']}
        you={['Tymna the Weaver', 'Thrasios, Triton Hero']}
      />,
    );
    expect(screen.getByRole('link', { name: 'Tymna the Weaver' })).toHaveAttribute('href', expect.stringContaining('#/card/'));
    expect(screen.getByRole('link', { name: 'Thrasios, Triton Hero' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Etali, Primal Conqueror' })).toBeInTheDocument();
    expect(screen.getByText('vs')).toBeInTheDocument();
  });

  it('says so when a side was not seen', () => {
    render(<CommanderLine opponent={[]} you={['Atraxa, Grand Unifier']} />);
    expect(screen.getByText('Unknown commander')).toBeInTheDocument();
  });

  it('reads Recent Games rows, partners joined with an ampersand', () => {
    expect(commandersFromJoined('Tymna the Weaver & Thrasios, Triton Hero')).toEqual([
      'Tymna the Weaver',
      'Thrasios, Triton Hero',
    ]);
    expect(commandersFromJoined(null)).toEqual([]);
  });
});
