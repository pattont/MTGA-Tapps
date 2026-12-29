import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { composeDeckName, deckColorWord, typeOfName, typeSuggestions } from '../deckNames';
import { DeckNameEditor, type DeckNameEditorProps } from './DeckNameEditor';

const TYPES = ['Aggro', 'Midrange', 'Control', 'Lifegain', 'Landfall', 'Enchantments', 'Auras', 'Artifacts', 'Lessons', 'Tokens'];

function setup(props: Partial<DeckNameEditorProps> = {}) {
  const onSave = props.onSave ?? vi.fn();
  const onCancel = props.onCancel ?? vi.fn();
  render(
    <DeckNameEditor
      colors="WG"
      type="Enchantments"
      types={TYPES}
      saveLabel="Save"
      {...props}
      onSave={onSave}
      onCancel={onCancel}
    />,
  );
  return { onSave, onCancel, user: userEvent.setup() };
}

function typeBox(): HTMLInputElement {
  return screen.getByRole('textbox', { name: 'Type' }) as HTMLInputElement;
}

function suggestions(): string[] {
  return within(screen.getByRole('group', { name: 'Type suggestions' }))
    .getAllByRole('button')
    .map((button) => button.textContent ?? '');
}

function preview(): string {
  return screen.getByText(/^Will read:/).textContent ?? '';
}

describe('deck name helpers', () => {
  it('words colours the way the tracker does', () => {
    expect(deckColorWord('W')).toBe('Mono-White');
    expect(deckColorWord('GW')).toBe('Selesnya');
    expect(deckColorWord('WUR')).toBe('Jeskai');
    expect(deckColorWord('WBRG')).toBe('4c');
    expect(deckColorWord('WUBRG')).toBe('5c');
    expect(deckColorWord('')).toBe('Colorless');
    expect(deckColorWord('C')).toBe('Colorless');
    expect(composeDeckName('UR', '  Spells   Matter ')).toBe('Izzet Spells Matter');
  });

  it('finds a name type without the payload, and lists suggestions once each', () => {
    expect(typeOfName('Orzhov Lifegain', 'WB')).toBe('Lifegain');
    expect(typeOfName('Mono-Red Aggro', 'R')).toBe('Aggro');
    expect(typeOfName('Yore Midrange', 'WUBR')).toBe('Midrange');
    expect(typeOfName('Lifegain', 'WB')).toBe('Lifegain');
    expect(typeOfName('Orzhov Lifegain', 'WB', 'Lifegain')).toBe('Lifegain');
    expect(typeSuggestions(['Aggro', 'Flash'], ['flash', 'Discard', ' '])).toEqual(['Aggro', 'Flash', 'Discard']);
  });
});

describe('DeckNameEditor', () => {
  it('starts from the colours and type shown and reads the name', () => {
    setup();
    expect(screen.getByRole('button', { name: 'White' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Blue' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Selesnya')).toBeInTheDocument();
    expect(typeBox()).toHaveValue('Enchantments');
    expect(typeBox()).toHaveAttribute('placeholder', 'Type anything: Auras, Flash, Discard…');
    expect(preview()).toBe('Will read: Selesnya Enchantments');
  });

  it('works the colour word out from the toggles', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: 'Green' }));
    expect(screen.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'false');
    expect(preview()).toBe('Will read: Mono-White Enchantments');
    await user.click(screen.getByRole('button', { name: 'White' }));
    expect(preview()).toBe('Will read: Colorless Enchantments');
    for (const color of ['White', 'Blue', 'Black', 'Red']) {
      await user.click(screen.getByRole('button', { name: color }));
    }
    expect(preview()).toBe('Will read: 4c Enchantments');
    await user.click(screen.getByRole('button', { name: 'Green' }));
    expect(preview()).toBe('Will read: 5c Enchantments');
  });

  it('narrows the suggestions as the player types and picks one', async () => {
    const { user } = setup({ type: '' });
    expect(screen.getByText('Common types. Click one, or type your own:')).toBeInTheDocument();
    expect(suggestions()).toEqual([...TYPES.slice(0, 8), 'Show all 10']);
    await user.type(typeBox(), 'la');
    expect(suggestions()).toEqual(['Use “la”', 'Landfall']);
    expect(screen.getByText('Matching types you can click, or keep typing your own:')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Landfall' }));
    expect(typeBox()).toHaveValue('Landfall');
    expect(suggestions()).toEqual(['Landfall']);
    expect(screen.getByRole('button', { name: 'Landfall' })).toHaveAttribute('aria-pressed', 'true');
    expect(preview()).toBe('Will read: Selesnya Landfall');
  });

  it('offers a new type as it is typed', async () => {
    const { user, onSave } = setup({ type: '' });
    await user.type(typeBox(), '  Discard ');
    expect(screen.getByText('Not on the list. That is fine:')).toBeInTheDocument();
    expect(suggestions()).toEqual(['Use “Discard”']);
    await user.click(screen.getByRole('button', { name: 'Use “Discard”' }));
    expect(typeBox()).toHaveValue('Discard');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('WG', 'Discard');
  });

  it('alphabetizes format and custom types together only after Show all', async () => {
    const { user } = setup({ type: '', usedTypes: ['Tokens', 'discard'] });
    await user.click(screen.getByRole('button', { name: 'Show all 11' }));
    expect(suggestions()).toEqual([
      'Aggro', 'Artifacts', 'Auras', 'Control', 'discard', 'Enchantments',
      'Landfall', 'Lessons', 'Lifegain', 'Midrange', 'Tokens',
    ]);
    // Typing starts again from the first few.
    await user.type(typeBox(), 'a{Backspace}');
    expect(suggestions()).toEqual([...TYPES.slice(0, 8), 'Show all 11']);
  });

  it('holds the type to 30 characters and refuses an empty one', async () => {
    const { user, onSave } = setup({ type: '' });
    expect(typeBox()).toHaveAttribute('maxLength', '30');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(preview()).toBe('Will read: Selesnya …');
    await user.type(typeBox(), '   ');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(typeBox(), 'x'.repeat(40));
    expect(typeBox().value).toHaveLength(30);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('WG', `${'x'.repeat(27)}`);
  });

  it('refuses a type longer than 30 characters it was given', () => {
    setup({ type: 'y'.repeat(31) });
    expect(screen.getByRole('alert')).toHaveTextContent('A type can be at most 30 characters.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('keeps awkward text as it is', async () => {
    const { user, onSave } = setup({ type: '' });
    await user.type(typeBox(), ` Hall & "Oates" #1 `);
    expect(preview()).toBe('Will read: Selesnya Hall & "Oates" #1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith('WG', 'Hall & "Oates" #1');
  });

  it('shows the server’s message when a save fails and stays open', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new Error('This database has not been updated for deck names yet. Open the tracker once, then try again.'),
    );
    const { user, onCancel } = setup({ onSave });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This database has not been updated for deck names yet. Open the tracker once, then try again.',
    );
    expect(typeBox()).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels, and offers the automatic name only with onReset', async () => {
    const { user, onCancel } = setup();
    expect(screen.queryByRole('button', { name: 'Use the automatic name again' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('runs onReset and shows its failure', async () => {
    const onReset = vi.fn().mockRejectedValue(new Error('No recorded game for id: g1'));
    const { user } = setup({ onReset });
    await user.click(screen.getByRole('button', { name: 'Use the automatic name again' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No recorded game for id: g1'));
  });

  it('gives a note the name the choice reads as', async () => {
    const { user } = setup({ note: (name: string) => <span>Becomes {name}</span> });
    expect(screen.getByText('Becomes Selesnya Enchantments')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    expect(screen.getByText('Becomes Bant Enchantments')).toBeInTheDocument();
  });
});
