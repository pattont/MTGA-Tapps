import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { VersionComparison } from './VersionComparison';

it('keeps a question with the same two observations when versions are renumbered', async () => {
  const user = userEvent.setup();
  const rows = [1, 2].map((version) => ({
    version, games: 4, wins: 0, losses: 0, win_rate: null, added: [], removed: [],
    first_played: `2026-11-0${version}T09:00:00`, last_played: null,
  }));
  const { rerender } = render(<VersionComparison deck="Sample" rows={rows} />);
  await user.click(screen.getByText('Compare deck versions'));
  const question = () => screen.getByLabelText('Experiment question');
  await user.type(question(), 'Is 24 lands enough?');
  await user.click(screen.getByText('Save question'));
  rerender(<VersionComparison deck="Other" rows={rows} />);
  expect(question()).toHaveValue('');
  rerender(<VersionComparison deck="Sample" rows={rows.map((row) => ({ ...row, version: row.version + 1 }))} />);
  expect(question()).toHaveValue('Is 24 lands enough?');
  await user.click(screen.getByText('Remove question'));
  expect(question()).toHaveValue('');
});
