import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { VersionComparison } from './VersionComparison';

const rows = [1, 2, 3].map(version => ({
  version, games: 4, wins: version, losses: 4 - version, win_rate: version * 25,
  added: version > 1 ? ['1x Plains'] : [], removed: version > 1 ? ['1x Island'] : [],
  first_played: `2026-11-0${version}T09:00:00`, last_played: null,
}));

it('shows each change once with the records and no question form', () => {
  render(<VersionComparison rows={rows.slice(0, 2)} />);
  const table = screen.getByRole('table', { name: 'Deck versions' });
  expect(table).toContainElement(screen.getByText('+1 Plains'));
  expect(table).toContainElement(screen.getByText('−1 Island'));
  expect(table).toHaveTextContent('2–2');
  expect(table).toContainElement(screen.getByText('+25 pts'));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /question/i })).toBeNull();
});

it('compares the whole table to a fixed version, independent of its display order', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<VersionComparison rows={rows} />);
  const picker = screen.getByRole('combobox', { name: 'Compare Versions' });
  expect(picker).toHaveDisplayValue('Against previous version');
  await user.selectOptions(picker, 'Against version 1');
  expect(screen.getByText('+2 Plains').closest('tr')).toHaveTextContent('+50 pts');
  await user.click(screen.getByRole('button', { name: 'Version' }));
  expect(screen.getByRole('table').querySelector('tbody tr')).toHaveTextContent('+2 Plains');
  await user.selectOptions(picker, 'Against version 3');
  expect(screen.getByText('−2 Plains').closest('tr')).toHaveTextContent('-50 pts');
  expect(within(screen.getByText('Baseline').closest('tr')!).getByText('3–1')).toBeVisible();
  rerender(<VersionComparison rows={rows.slice(0, 2)} />);
  expect(picker).toHaveDisplayValue('Against previous version');
  expect(screen.getByText('+1 Plains')).toBeVisible();
});
