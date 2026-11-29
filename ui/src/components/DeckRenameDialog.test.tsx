import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RenameDeckButton } from './DeckRenameDialog';

function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' }, status: 200, ...init });
}

function stubApi({
  games = 14,
  types = ['Lifegain', 'Enchantments', 'Auras', 'Aggro'],
  post,
}: {
  games?: number;
  types?: string[];
  post?: (body: Record<string, unknown>) => Response;
} = {}) {
  const posts: Record<string, unknown>[] = [];
  const gets: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (init?.method === 'POST' && path === '/api/deck-renames') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      posts.push(body);
      return post
        ? post(body)
        : json({ rename: { from: body.from, to: 'Selesnya Auras' }, renames: [], used_types: [], ready: true });
    }
    gets.push(path);
    if (path.startsWith('/api/deck-renames?')) {
      return json({ renames: [], used_types: ['Discard'], ready: true, games });
    }
    if (path.startsWith('/api/deck-types?')) {
      return json({ types: path.includes('format=Standard') ? types : [] });
    }
    return json({}, { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { posts, gets };
}

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', ''); } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open'); } },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RenameDeckButton', () => {
  it('says how many games carry the name now and what they will be called', async () => {
    const { gets } = stubApi();
    const user = userEvent.setup();
    render(<RenameDeckButton name="Selesnya Enchantments" games={9} colors="WG" type="Enchantments" onRenamed={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Rename Selesnya Enchantments' }));

    const dialog = screen.getByRole('dialog', { name: 'Rename Selesnya Enchantments' });
    // The server's count of every game with the name, not the 9 in view.
    await waitFor(() => expect(within(dialog).getByText('14 games')).toBeInTheDocument());
    expect(within(dialog).getByText(/called Selesnya Enchantments will be called/).textContent).toBe(
      '14 games called Selesnya Enchantments will be called Selesnya Enchantments, and so will new ones. Games you fixed yourself are not changed. You can undo this in Settings.',
    );
    expect(gets).toContain('/api/deck-renames?name=Selesnya+Enchantments');

    const box = within(dialog).getByRole('textbox', { name: 'Type' });
    await user.clear(box);
    await user.type(box, 'Auras');
    expect(within(dialog).getByText(/called Selesnya Enchantments will be called/).textContent).toContain(
      'will be called Selesnya Auras, and so will new ones.',
    );
  });

  it('suggests the page format’s types, or Standard’s when it has none', async () => {
    const { gets } = stubApi();
    const user = userEvent.setup();
    render(<RenameDeckButton name="Orzhov Lifegain" games={3} colors="WB" format="Limited_Event" onRenamed={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Rename Orzhov Lifegain' }));
    const dialog = screen.getByRole('dialog');
    // No type from the payload: the name less its colour word.
    expect(within(dialog).getByRole('textbox', { name: 'Type' })).toHaveValue('Lifegain');
    await user.clear(within(dialog).getByRole('textbox', { name: 'Type' }));
    expect(await within(dialog).findByRole('button', { name: 'Auras' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Discard' })).toBeInTheDocument();
    expect(gets).toContain('/api/deck-types?format=Limited_Event');
    expect(gets).toContain('/api/deck-types?format=Standard');
  });

  it('makes the rule, closes and reports the new name', async () => {
    const { posts } = stubApi();
    const onRenamed = vi.fn();
    const user = userEvent.setup();
    render(<RenameDeckButton name="Selesnya Enchantments" games={9} colors="WG" type="Enchantments" onRenamed={onRenamed} />);
    await user.click(screen.getByRole('button', { name: 'Rename Selesnya Enchantments' }));
    const dialog = screen.getByRole('dialog');
    const box = within(dialog).getByRole('textbox', { name: 'Type' });
    await user.clear(box);
    await user.type(box, 'Auras');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));

    await waitFor(() => expect(onRenamed).toHaveBeenCalledWith('Selesnya Auras'));
    expect(posts).toEqual([{ from: 'Selesnya Enchantments', colors: 'WG', type: 'Auras' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the server’s message and stays open when the rule is refused', async () => {
    stubApi({
      post: () =>
        json(
          { error: 'This database has not been updated for deck names yet. Open the tracker once, then try again.' },
          { status: 409 },
        ),
    });
    const onRenamed = vi.fn();
    const user = userEvent.setup();
    render(<RenameDeckButton name="Selesnya Enchantments" games={9} colors="WG" type="Enchantments" onRenamed={onRenamed} />);
    await user.click(screen.getByRole('button', { name: 'Rename Selesnya Enchantments' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This database has not been updated for deck names yet. Open the tracker once, then try again.',
    );
    expect(onRenamed).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes on Cancel without a call', async () => {
    const { posts } = stubApi();
    const user = userEvent.setup();
    render(<RenameDeckButton name="Selesnya Enchantments" games={1} colors="WG" onRenamed={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Rename Selesnya Enchantments' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(posts).toEqual([]);
  });
});
