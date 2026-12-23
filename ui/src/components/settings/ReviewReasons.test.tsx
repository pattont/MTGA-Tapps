import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReasonEntry, ReasonList } from '../../review/reviewApi';
import { ReviewReasons, UNDO_VISIBLE_MS } from './ReviewReasons';

function entry(label: string, changes: Partial<ReasonEntry> = {}): ReasonEntry {
  return {
    label,
    builtin: label,
    own: false,
    sides: ['loss'],
    hidden_loss: false,
    hidden_win: false,
    deleted: false,
    origin: null,
    bo3_only: false,
    suggested: false,
    losses: 0,
    wins: 0,
    ...changes,
  };
}

const own = (label: string, changes: Partial<ReasonEntry> = {}) =>
  entry(label, { builtin: null, own: true, ...changes });

function listOf(reasons: ReasonEntry[], changes: Partial<ReasonList> = {}): ReasonList {
  return {
    ready: true,
    editable: true,
    reasons,
    own: reasons.filter((reason) => reason.own).length,
    max_own: 50,
    max_label: 30,
    ...changes,
  };
}

const REASONS = () => [
  entry('Flood', { suggested: true, losses: 4 }),
  entry('Misplay', { losses: 12 }),
  entry('Sideboarding', { bo3_only: true }),
  entry('Sideboarding', { sides: ['win'], bo3_only: true }),
  entry('Tilted', { deleted: true }),
  entry('Great win', { sides: ['win'], wins: 2 }),
  own('SBG', { origin: 'tags', losses: 3 }),
  own('SBG', { sides: ['win'], origin: 'tags', hidden_win: true, wins: 1 }),
  own('SUPERFLOOD', { origin: 'tags', hidden_loss: true, losses: 1 }),
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** A tracker that keeps the list: each write changes it and answers with it. */
function stub(start: ReasonList, options: { fail?: [number, Record<string, unknown>] } = {}) {
  let list = start;
  const posts: Record<string, unknown>[] = [];
  const gets: string[] = [];
  let currentSide: 'loss' | 'win' = 'loss';
  const change = (label: string, next: (reason: ReasonEntry) => ReasonEntry | null) => {
    list = { ...list, reasons: list.reasons.flatMap((reason) => (reason.sides.includes(currentSide) && reason.label === label ? (next(reason) ?? []) : reason)) };
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        gets.push(String(url));
        const params = new URL(String(url), 'http://x').searchParams;
        const label = params.get('label');
        currentSide = params.get('side') === 'win' ? 'win' : 'loss';
        if (!label) return json(list);
        const found = list.reasons.find((reason) => reason.sides.includes(currentSide) && reason.label === label);
        return json({
          ...list,
          detail: found
            ? { label, losses: found.losses, wins: found.wins, back_to_review: 1, suggested: found.suggested }
            : null,
        });
      }
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(body);
      currentSide = body.side === 'win' ? 'win' : 'loss';
      if (options.fail) return json(options.fail[1], options.fail[0]);
      const label = String(body.label ?? '');
      const side = body.side === 'win' ? 'hidden_win' : 'hidden_loss';
      if ('undo' in body) {
        list = { ...list, reasons: [...list.reasons, own('SBG', { origin: 'tags', losses: 3 })] };
        return json({ restored: { label: 'SBG', games: 3 }, list });
      }
      if ('rename_to' in body) {
        const target = list.reasons.find((reason) => reason.sides.includes(currentSide) && reason.label.toLowerCase() === String(body.rename_to).toLowerCase());
        if (target && !body.merge) {
          return json({ error: `${target.label} already exists.`, error_code: 'exists', target: target.label, losses: 1, wins: 0 }, 409);
        }
        change(label, (reason) => (target ? null : { ...reason, label: String(body.rename_to), origin: null }));
        return json({ renamed: target?.label ?? body.rename_to, merged: Boolean(target), list });
      }
      if (body.delete) {
        change(label, () => null);
        return json({ removed: { label, games: 3, undo: 'token-1' }, list });
      }
      if ('hidden' in body) {
        change(label, (reason) => ({ ...reason, [side]: body.hidden }));
        return json({ list });
      }
      const known = list.reasons.find((reason) => reason.sides.includes(currentSide) && reason.label === label);
      if (known) change(label, (reason) => ({ ...reason, deleted: false }));
      else list = { ...list, reasons: [...list.reasons, own(label, { sides: [currentSide] })], own: list.own + 1 };
      return json({ created: !known, reason: { label, own: !known, hidden: false, bo3_only: false }, list });
    }),
  );
  return { posts, gets };
}

function names(within: Element): (string | null)[] {
  return [...within.querySelectorAll('.reason-name')].map((node) => node.textContent);
}

function row(label: string): HTMLElement {
  return screen.getByText(label, { selector: '.reason-name' }).closest('li') as HTMLElement;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.location.hash = '';
});

describe('Settings → Review reasons', () => {
  it('lists the side shown: built-in reasons and your own, each with its games and a switch', async () => {
    stub(listOf(REASONS()));
    render(<ReviewReasons />);
    // Built-in reasons, then your own, each group in two columns read downwards.
    const builtIn = await screen.findByRole('region', { name: 'Built-in 3' });
    expect(names(builtIn)).toEqual(['Flood', 'Misplay', 'Sideboarding']);
    expect(within(builtIn).getAllByRole('list').map((list) => names(list))).toEqual([['Flood', 'Misplay'], ['Sideboarding']]);
    const yours = screen.getByRole('region', { name: 'Yours 2' });
    expect(names(yours)).toEqual(['SBG', 'SUPERFLOOD']);
    expect(yours).toHaveTextContent('Changes here affect only losses.');
    expect(within(row('Flood')).getByText('Tracker suggests it')).toBeInTheDocument();
    expect(within(row('Sideboarding')).getByText('Best-of-3 games')).toBeInTheDocument();
    expect(within(row('SBG')).getByText('From your tags')).toBeInTheDocument();
    expect(row('Misplay').querySelector('.reason-tags')).toBeNull();
    expect(row('Misplay').querySelector('.reason-row-games')).toHaveTextContent('12losses');
    expect(row('SUPERFLOOD').querySelector('.reason-row-games')).toHaveTextContent('1loss');
    expect(screen.getByRole('switch', { name: 'Show Flood on losses' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Show SUPERFLOOD on losses' })).toHaveAttribute('aria-checked', 'false');
    expect(row('SUPERFLOOD')).toHaveClass('reason-row-off');
    expect(screen.getByText('2 of 50 reasons of your own')).toBeInTheDocument();
  });

  it('switches to the wins, where each switch is that side alone', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Wins' }));
    expect(names(document.body)).toEqual(['Sideboarding', 'Great win', 'SBG']);
    expect(screen.getByRole('list', { name: 'Built-in reasons for wins' })).toBeInTheDocument();
    expect(screen.getByText('1 of 50 reasons of your own')).toBeInTheDocument();
    const sbg = screen.getByRole('switch', { name: 'Show SBG on wins' });
    expect(sbg).toHaveAttribute('aria-checked', 'false');
    await user.click(sbg);
    await waitFor(() =>
      expect(server.posts).toEqual([{ label: 'SBG', side: 'win', hidden: false, list: true }]),
    );
    expect(screen.getByRole('switch', { name: 'Show SBG on wins' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('button', { name: 'Losses' }));
    expect(screen.getByRole('switch', { name: 'Show SBG on losses' })).toHaveAttribute('aria-checked', 'true');
  });

  it('opens on the side the link asked for', async () => {
    window.location.hash = '#/settings?section=settings-review-reasons&side=win';
    stub(listOf(REASONS()));
    render(<ReviewReasons />);
    expect(await screen.findByRole('list', { name: 'Built-in reasons for wins' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Wins' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('filters to the hidden ones and to the ones made from your tags', async () => {
    stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    const filters = await screen.findByRole('group', { name: 'Which reasons' });
    expect(within(filters).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'All 5',
      'Hidden 1',
      'From your tags 2',
      'Look alike 1',
    ]);
    await user.click(within(filters).getByRole('button', { name: /Hidden/ }));
    expect(names(document.body)).toEqual(['SUPERFLOOD']);
    expect(screen.queryByRole('region', { name: /Built-in/ })).toBeNull();
    await user.click(within(filters).getByRole('button', { name: /From your tags/ }));
    expect(names(document.body)).toEqual(['SBG', 'SUPERFLOOD']);
  });

  it('has no filter row when nothing is hidden or from tags', async () => {
    stub(listOf([entry('Flood'), entry('Misplay')]));
    render(<ReviewReasons />);
    await screen.findByRole('list', { name: 'Built-in reasons for losses' });
    expect(screen.queryByRole('group', { name: 'Which reasons' })).toBeNull();
  });

  it('renames a reason', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Rename SBG' }));
    const box = screen.getByRole('textbox', { name: 'New name for SBG' });
    expect(box).toHaveValue('SBG');
    await user.clear(box);
    await user.type(box, '  Stupid   board game {Enter}');
    await waitFor(() =>
      expect(server.posts).toEqual([{ label: 'SBG', side: 'loss', rename_to: 'Stupid board game', merge: false, list: true }]),
    );
    expect(await screen.findByText('Renamed to Stupid board game.')).toBeInTheDocument();
    expect(row('Stupid board game')).toBeInTheDocument();
    // Renamed, it is no longer marked as made from your tags.
    expect(within(row('Stupid board game')).queryByText('From your tags')).toBeNull();
  });

  it('asks before merging into a reason that already has the name', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Rename SUPERFLOOD' }));
    const box = screen.getByRole('textbox', { name: 'New name for SUPERFLOOD' });
    await user.clear(box);
    await user.type(box, 'flood{Enter}');
    const ask = await screen.findByRole('group', { name: 'Merge SUPERFLOOD into Flood' });
    expect(ask).toHaveTextContent("Flood already exists. Move SUPERFLOOD's 1 loss to Flood?");
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(within(ask).getByRole('button', { name: 'Merge into Flood' }));
    await waitFor(() => expect(server.posts.at(-1)).toMatchObject({ label: 'SUPERFLOOD', rename_to: 'flood', merge: true }));
    expect(await screen.findByText('SUPERFLOOD is now part of Flood.')).toBeInTheDocument();
    expect(screen.queryByText('SUPERFLOOD', { selector: '.reason-name' })).toBeNull();
  });

  it('says when a reason of yours looks like another, with the merge one click and a confirmation away', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    const superflood = await waitFor(() => row('SUPERFLOOD'));
    expect(superflood.querySelector('.reason-alike')).toHaveTextContent('Similar to Flood');
    expect(row('SBG').querySelector('.reason-alike')).toBeNull();
    expect(row('Flood').querySelector('.reason-alike')).toBeNull();
    await user.click(within(superflood).getByRole('button', { name: 'Merge into Flood' }));
    // Nothing is merged for you: the same question as a rename onto Flood.
    const ask = screen.getByRole('group', { name: 'Merge SUPERFLOOD into Flood' });
    expect(ask).toHaveTextContent("Flood already exists. Move SUPERFLOOD's 1 loss to Flood?");
    expect(server.posts).toEqual([]);
    await user.click(within(ask).getByRole('button', { name: 'Merge into Flood' }));
    await waitFor(() =>
      expect(server.posts).toEqual([{ label: 'SUPERFLOOD', side: 'loss', rename_to: 'Flood', merge: true, list: true }]),
    );
    expect(await screen.findByText('SUPERFLOOD is now part of Flood.')).toBeInTheDocument();
    // On the wins Flood is no reason, so nothing looks like it there.
    await user.click(screen.getByRole('button', { name: 'Wins' }));
    expect(document.querySelector('.reason-alike')).toBeNull();
  });

  it('gives the merge picker the action buttons’ minimum height and space for text and arrow', async () => {
    stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Merge SBG into another reason' }));
    const picker = screen.getByRole('combobox', { name: 'Move its games to' });
    const merge = screen.getByRole('button', { name: 'Merge…' });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    // Vitest stubs stylesheet imports, so load the real rules for this check.
    const moduleName = 'node:fs';
    const fs = await import(/* @vite-ignore */ moduleName) as { readFileSync(path: string, encoding: 'utf8'): string };
    render(<style>{fs.readFileSync('src/styles.css', 'utf8')}</style>);
    const field = getComputedStyle(picker);
    expect(parseFloat(field.minHeight)).toBeGreaterThanOrEqual(30);
    expect(field.minHeight).toBe(getComputedStyle(merge).minHeight);
    expect(field.minHeight).toBe(getComputedStyle(cancel).minHeight);
    expect(parseFloat(field.paddingLeft)).toBeGreaterThanOrEqual(10);
    expect(parseFloat(field.paddingRight)).toBeGreaterThanOrEqual(32);
  });

  it('merges any reason into another picked from a list', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Merge SBG into another reason' }));
    const pick = screen.getByRole('combobox', { name: 'Move its games to' });
    expect(within(pick).getAllByRole('group').map((group) => group.getAttribute('label'))).toEqual(['Built-in', 'Yours']);
    expect(within(pick).getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Pick a reason…',
      'Flood',
      'Misplay',
      'Sideboarding',
      'SUPERFLOOD',
    ]);
    expect(screen.getByRole('button', { name: 'Merge…' })).toBeDisabled();
    await user.selectOptions(pick, 'Misplay');
    await user.click(screen.getByRole('button', { name: 'Merge…' }));
    const ask = screen.getByRole('group', { name: 'Merge SBG into Misplay' });
    expect(ask).toHaveTextContent("Misplay already exists. Move SBG's 3 losses to Misplay?");
    // Cancel goes back to the list, with the pick kept.
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('combobox', { name: 'Move its games to' })).toHaveValue('Misplay');
    await user.click(screen.getByRole('button', { name: 'Merge…' }));
    await user.click(screen.getByRole('button', { name: 'Merge into Misplay' }));
    await waitFor(() =>
      expect(server.posts).toEqual([{ label: 'SBG', side: 'loss', rename_to: 'Misplay', merge: true, list: true }]),
    );
    // A reason that looks like another opens its list on that one.
    await user.click(screen.getByRole('button', { name: 'Merge SUPERFLOOD into another reason' }));
    const again = screen.getByRole('combobox', { name: 'Move its games to' });
    expect(again).toHaveValue('Flood');
    expect(within(again).getAllByRole('group')[0]).toHaveAttribute('label', 'Looks similar');
  });

  it('refuses a name that is no reason before asking the tracker', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Rename SBG' }));
    const box = screen.getByRole('textbox', { name: 'New name for SBG' });
    await user.clear(box);
    await user.type(box, '!!!{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('A reason needs a letter or a digit.');
    expect(server.posts).toEqual([]);
  });

  it('deletes after a confirmation that says what goes, and offers Undo for a while', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Delete SBG' }));
    const ask = await screen.findByRole('group', { name: 'Delete SBG' });
    expect(await within(ask).findByText('Removes SBG from 3 losses. 1 of them goes back to To review.')).toBeInTheDocument();
    expect(server.gets.at(-1)).toBe('/api/review/reasons?label=SBG&side=loss');
    expect(server.posts).toEqual([]);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(within(ask).getByRole('button', { name: 'Delete SBG' }));
    await waitFor(() => expect(server.posts).toEqual([{ label: 'SBG', side: 'loss', delete: true, list: true }]));
    expect(screen.queryByText('SBG', { selector: '.reason-name' })).toBeNull();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Deleted SBG from 3 losses.');
    await user.click(within(status).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(server.posts.at(-1)).toEqual({ undo: 'token-1', list: true }));
    expect(await screen.findByText('SBG restored to losses.')).toBeInTheDocument();
    expect(row('SBG')).toBeInTheDocument();
  });

  it('takes Undo away after ten seconds', async () => {
    stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Delete SBG' }));
    const ask = await screen.findByRole('group', { name: 'Delete SBG' });
    await within(ask).findByText(/Removes SBG/);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(within(ask).getByRole('button', { name: 'Delete SBG' }));
    expect(await screen.findByRole('button', { name: 'Undo' })).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(UNDO_VISIBLE_MS + 50);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('says a built-in reason the tracker suggests will stop being suggested', async () => {
    stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('button', { name: 'Delete Flood' }));
    const ask = await screen.findByRole('group', { name: 'Delete Flood' });
    expect(await within(ask).findByText(/The tracker will stop suggesting it\./)).toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: 'Delete Flood' })).toBeNull();
  });

  it('adds a reason on the side shown', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    const box = await screen.findByRole('textbox', { name: 'Add a reason for losses' });
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled();
    await user.type(box, 'Time Waster{Enter}');
    await waitFor(() => expect(server.posts).toEqual([{ label: 'Time Waster', side: 'loss', list: true }]));
    expect(await screen.findByText('Time Waster added to losses.')).toBeInTheDocument();
    expect(row('Time Waster')).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(screen.getByText('3 of 50 reasons of your own')).toBeInTheDocument();
  });

  it('keeps drafts and same-name reasons separate when switching lists', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    const loss = await screen.findByRole('textbox', { name: 'Add a reason for losses' });
    await user.type(loss, 'Great game');
    await user.click(screen.getByRole('button', { name: 'Wins' }));
    const win = screen.getByRole('textbox', { name: 'Add a reason for wins' });
    expect(win).toHaveValue('');
    await user.type(win, 'Great game{Enter}');
    expect(await screen.findByText('Great game added to wins.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Losses' }));
    expect(names(document.body)).not.toContain('Great game');
    const draft = screen.getByRole('textbox', { name: 'Add a reason for losses' });
    expect(draft).toHaveValue('Great game');
    await user.type(draft, '{Enter}');
    expect(await screen.findByText('Great game added to losses.')).toBeInTheDocument();
    expect(server.posts.map((post) => post.side)).toEqual(['win', 'loss']);
  });

  it('offers a deleted built-in reason back', async () => {
    const server = stub(listOf(REASONS()));
    const user = userEvent.setup();
    render(<ReviewReasons />);
    expect(await screen.findByText('Deleted built-in reason:')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add Tilted back' }));
    await waitFor(() => expect(server.posts).toEqual([{ label: 'Tilted', side: 'loss', list: true }]));
    expect(await screen.findByText('Tilted is back on the list, without the games it was removed from.')).toBeInTheDocument();
    expect(row('Tilted')).toBeInTheDocument();
    expect(screen.queryByText('Deleted built-in reason:')).toBeNull();
  });

  it('says a failed change in the tracker\'s words and keeps the list', async () => {
    stub(listOf(REASONS()), { fail: [503, { error: 'The database is busy. Try again in a moment.' }] });
    const user = userEvent.setup();
    render(<ReviewReasons />);
    await user.click(await screen.findByRole('switch', { name: 'Show Flood on losses' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Flood was not changed. The database is busy. Try again in a moment.',
    );
    expect(screen.getByRole('switch', { name: 'Show Flood on losses' })).toHaveAttribute('aria-checked', 'true');
  });

  it('can be read but not changed until the tracker has updated the database', async () => {
    stub(listOf(REASONS(), { editable: false }));
    render(<ReviewReasons />);
    expect(await screen.findByRole('note')).toHaveTextContent('Restart the tracker to edit your reasons');
    expect(screen.getByRole('switch', { name: 'Show Flood on losses' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rename Flood' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Flood' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Add a reason for losses' })).toBeDisabled();
  });

  it('says so on a database without the review tables', async () => {
    stub(listOf([], { ready: false, editable: false }));
    render(<ReviewReasons />);
    expect(await screen.findByText(/Review reasons arrive after one tracker restart/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
  });
});

describe('Review reasons: the (?) help', () => {
  it('opens a dialog that says what the card is and what to do, and closes back to the button', async () => {
    // jsdom has no native dialog methods.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    const { ReviewReasonsHelpButton } = await import('./ReviewReasonsHelp');
    const user = userEvent.setup();
    render(<ReviewReasonsHelpButton />);
    const button = screen.getByRole('button', { name: 'How review reasons work' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(button);
    const dialog = screen.getByRole('dialog', { name: 'How review reasons work' });
    expect(dialog).toHaveTextContent('A reason is your answer to What decided it? on a loss or a win.');
    expect(within(dialog).getAllByRole('term').map((term) => term.textContent?.trim())).toEqual([
      'Losses | Wins',
      'Built-in and Yours',
      'Shown',
      'Rename',
      'Merge',
      'Delete',
      'Add a reason',
    ]);
    expect(within(dialog).getByRole('heading', { name: 'If you used the old Tags line' })).toBeInTheDocument();
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(4);
    await user.click(within(dialog).getByRole('button', { name: 'Close dialog' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(button).toHaveFocus();
  });
});
