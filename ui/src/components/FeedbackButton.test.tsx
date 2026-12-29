import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close ??= function () { this.removeAttribute('open'); };
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function shell(pageName?: string, platform?: string) {
  const fetch = vi.fn(async (url: string) => new Response(JSON.stringify(
    url === '/api/version' && platform ? { version: '1.2.3+gb123', platform } : {},
  )));
  vi.stubGlobal('fetch', fetch);
  render(
    <AppShell heading="PrivatePlayer's Performance Overview" pageName={pageName} theme="dark" onToggleTheme={() => {}}>
      <p>Private data</p>
    </AppShell>,
  );
  return fetch;
}

const dialog = () => screen.getByRole('dialog', { name: 'Send feedback' });
const link = (name: string) => new URL(within(dialog()).getByRole<HTMLAnchorElement>('link', { name }).href);

it.each([['win32', 'Windows'], ['darwin', 'macOS'], ['linux', 'Linux']])(
  'opens editable drafts using the real %s build and a generic page name', async (platform, label) => {
    window.history.replaceState(null, '', '/?screenshotVersion=9.9.9#/deck/Secret?game=hidden');
    const user = userEvent.setup();
    const fetch = shell('Deck Details', platform);
    const button = screen.getByRole('button', { name: 'Feedback' });
    await user.click(button);
    const issue = link('Report a bug on GitHub');
    expect(issue.origin + issue.pathname).toBe('https://github.com/pattont/MTGA-Tapps/issues/new');
    const body = issue.searchParams.get('body');
    for (const part of ['v1.2.3', label, 'Deck Details', 'Steps to reproduce', 'What happened?', 'What did you expect?']) {
      expect(body).toContain(part);
    }
    const email = link('Email feedback');
    expect(email.protocol).toBe('mailto:');
    expect(email.pathname).toBe('admin@tappsai.dev');
    expect(email.searchParams.get('subject')).toBe('[Tapps Tracker] Feedback – Deck Details');
    expect(issue.href + email.href).not.toMatch(/Secret|PrivatePlayer|hidden|9\.9\.9|gb123/);
    expect(link('Star on GitHub').href).toBe('https://github.com/pattont/MTGA-Tapps');
    expect(fetch.mock.calls.every(([url]) => url.startsWith('/api/'))).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Copy email address' }));
    expect(await navigator.clipboard.readText()).toBe(email.pathname);
    expect(screen.getByText('Copied')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(button).toHaveFocus();
  },
);

it('consumes the desktop request once and still works without version information', async () => {
  window.history.replaceState(null, '', '/?feedback=1&other=keep#trend');
  const user = userEvent.setup();
  shell();
  expect(window.location.search + window.location.hash).toBe('?other=keep#trend');
  expect(link('Email feedback').searchParams.get('subject')).toBe('[Tapps Tracker] Feedback – Desktop menu');
  fireEvent(dialog(), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Feedback' }));
  expect(link('Report a bug on GitHub').searchParams.get('body')).toContain('Page: Overview');
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
  await user.click(screen.getByRole('button', { name: 'Copy email address' }));
  expect(await screen.findByText(/copy it manually/)).toBeVisible();
  expect(screen.getByText('admin@tappsai.dev')).toBeVisible();
});
