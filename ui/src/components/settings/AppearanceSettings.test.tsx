import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ThemeName } from '../../theme';
import { AppearanceSettings } from './AppearanceSettings';

/** The app's side: one theme state, which the topbar toggle also moves. */
function Host({ onThemeChange }: { onThemeChange?: (theme: ThemeName) => void }) {
  const [theme, setTheme] = useState<ThemeName>('dark');
  return (
    <>
      <button type="button" onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}>
        Topbar toggle
      </button>
      <AppearanceSettings
        theme={theme}
        onThemeChange={(next) => {
          onThemeChange?.(next);
          setTheme(next);
        }}
      />
    </>
  );
}

describe('Settings → Appearance', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-palette');
  });

  it('offers Theme and Colors, starting from the current theme and the standard palette', () => {
    render(<Host />);
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Colors' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Dark/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Light/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /^Standard/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Colorblind/ })).not.toBeChecked();
    expect(screen.getByText('Colorblind shows wins in blue instead of green. Losses stay red.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('hands a theme click to the app, and follows the topbar toggle', () => {
    const onThemeChange = vi.fn();
    render(<Host onThemeChange={onThemeChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /^Light/ }));
    expect(onThemeChange).toHaveBeenCalledWith('light');
    expect(screen.getByRole('radio', { name: /^Light/ })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Topbar toggle' }));
    expect(screen.getByRole('radio', { name: /^Dark/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Light/ })).not.toBeChecked();
  });

  it('saves the palette on click and puts it on the page', () => {
    render(<Host />);
    fireEvent.click(screen.getByRole('radio', { name: /^Colorblind/ }));
    expect(screen.getByRole('radio', { name: /^Colorblind/ })).toBeChecked();
    expect(localStorage.getItem('tapps.palette')).toBe('colorblind');
    expect(document.documentElement.dataset.palette).toBe('colorblind');

    fireEvent.click(screen.getByRole('radio', { name: /^Standard/ }));
    expect(localStorage.getItem('tapps.palette')).toBe('standard');
    expect(document.documentElement.hasAttribute('data-palette')).toBe(false);
  });

  it('starts from the palette this browser saved', () => {
    localStorage.setItem('tapps.palette', 'colorblind');
    render(<Host />);
    expect(screen.getByRole('radio', { name: /^Colorblind/ })).toBeChecked();
  });
});
