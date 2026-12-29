import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OverlayMinimizedChooser } from './OverlayMinimized';

describe('OverlayMinimizedChooser', () => {
  it('marks the chosen style and reports a click on the other', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OverlayMinimizedChooser value="bar" disabled={false} onChange={onChange} />);

    const group = screen.getByRole('group', { name: 'Minimized appearance' });
    expect(group).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('radio', { name: /^Bar/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /^Bar/ }).closest('label')).toHaveClass('overlay-min-card-chosen');
    expect(screen.getByRole('radio', { name: /^Rail/ }).closest('label')).not.toHaveClass('overlay-min-card-chosen');

    await user.click(screen.getByRole('radio', { name: /^Rail/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('rail');
    // Clicking the style already chosen saves nothing.
    await user.click(screen.getByRole('radio', { name: /^Bar/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('takes no change while a save is running, and keeps the keyboard where it was', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OverlayMinimizedChooser value="rail" disabled onChange={onChange} />);

    // Said to assistive technology, but never the `disabled` attribute: a
    // browser drops the focus of a disabled radio, and the next arrow key
    // would then go nowhere.
    expect(screen.getByRole('group', { name: 'Minimized appearance' })).toHaveAttribute('aria-disabled', 'true');
    const rail = screen.getByRole('radio', { name: /^Rail/ });
    const bar = screen.getByRole('radio', { name: /^Bar/ });
    expect(rail).toBeEnabled();
    expect(bar).toBeEnabled();

    rail.focus();
    await user.click(bar);
    await user.keyboard('{ArrowRight}');
    expect(onChange).not.toHaveBeenCalled();
    expect(rail).toBeChecked();
    expect(bar).not.toBeChecked();
    expect(screen.getByRole('group', { name: 'Minimized appearance' })).toContainElement(document.activeElement as HTMLElement);
  });

  it('offers three styles in order, each with its picture and what it is', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OverlayMinimizedChooser value="minimal" disabled={false} onChange={onChange} />);

    const radios = screen.getAllByRole('radio');
    expect(radios.map((radio) => radio.getAttribute('value'))).toEqual(['rail', 'bar', 'minimal']);
    const minimal = screen.getByRole('radio', { name: /^Minimal/ });
    expect(minimal).toBeChecked();
    expect(minimal.closest('label')).toHaveClass('overlay-min-card-chosen');
    expect(Array.from(document.querySelectorAll('img')).map((image) => image.getAttribute('src'))).toEqual([
      '/overlay/minimized-rail.png',
      '/overlay/minimized-bar.png',
      '/overlay/minimized-minimal.png',
    ]);
    // Where each one sits, and that the plain-text bar is the same bar.
    expect(screen.getByText('A slim strip on the left or right edge for each panel. Open Customize rails in overlay settings to choose and reorder stats for each side.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'One small bar along the bottom or top of the screen, or anywhere you drag it. Its gear opens Customize to pick and reorder what it shows.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText('One line of white text on a dark strip. Customize it just like Bar.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /^Bar/ }));
    expect(onChange).toHaveBeenLastCalledWith('bar');
  });

  it('reports a click on the plain-text bar', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OverlayMinimizedChooser value="rail" disabled={false} onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: /^Minimal/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('minimal');
  });

  it('gives each picture its size so the card does not jump while it loads', () => {
    render(<OverlayMinimizedChooser value="rail" disabled={false} onChange={() => {}} />);
    const images = Array.from(document.querySelectorAll('img'));
    expect(images).toHaveLength(3);
    for (const image of images) {
      expect(image).toHaveAttribute('width', '480');
      expect(image).toHaveAttribute('height', '270');
      // The label beside it names the choice; the picture is decoration.
      expect(image).toHaveAttribute('alt', '');
    }
  });
});
