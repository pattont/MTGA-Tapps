import { useState, type ReactNode } from 'react';
import { persistPalette, readPalette, type PaletteName } from '../../palette';
import type { ThemeName } from '../../theme';

const THEME_CHOICES: Array<{ value: ThemeName; label: string; note: string }> = [
  { value: 'dark', label: 'Dark', note: 'Light text on a dark page' },
  { value: 'light', label: 'Light', note: 'Dark text on a light page' },
];

const PALETTE_CHOICES: Array<{ value: PaletteName; label: string; note: string }> = [
  { value: 'standard', label: 'Standard', note: 'Wins in green' },
  { value: 'colorblind', label: 'Colorblind', note: 'Wins in blue' },
];

/**
 * Settings → General → Appearance: the theme (the topbar's toggle, the same
 * state) and the palette. Both are this browser's choices, saved on click.
 */
export function AppearanceSettings({
  theme,
  onThemeChange,
}: {
  theme: ThemeName;
  onThemeChange: (theme: ThemeName) => void;
}) {
  const [palette, setPalette] = useState<PaletteName>(() => readPalette());

  function choosePalette(next: PaletteName) {
    setPalette(next);
    persistPalette(next);
  }

  return (
    <div className="feature-body appearance-body">
      <ChoiceRow legend="Theme" name="appearance-theme" choices={THEME_CHOICES} value={theme} onChange={onThemeChange} />
      <ChoiceRow legend="Colors" name="appearance-palette" choices={PALETTE_CHOICES} value={palette} onChange={choosePalette}>
        <p className="settings-hint appearance-hint">Colorblind shows wins in blue instead of green. Losses stay red.</p>
      </ChoiceRow>
    </div>
  );
}

function ChoiceRow<T extends string>({
  legend,
  name,
  choices,
  value,
  onChange,
  children,
}: {
  legend: string;
  name: string;
  choices: Array<{ value: T; label: string; note: string }>;
  value: T;
  onChange: (value: T) => void;
  children?: ReactNode;
}) {
  return (
    <fieldset className="collection-export-formats">
      <legend className="collection-export-legend">{legend}</legend>
      <div className="collection-export-choices appearance-choices">
        {choices.map((choice) => (
          <label key={choice.value} className="collection-export-choice">
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
            />
            <span className="collection-export-choice-text">
              <span className="collection-export-choice-label">{choice.label}</span>
              <span className="collection-export-choice-note">{choice.note}</span>
            </span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}
