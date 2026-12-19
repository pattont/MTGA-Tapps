import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { persistPalette, readPalette, type PaletteName } from '../../palette';
import type { ThemeName } from '../../theme';
import { PaletteBubble, PaletteChange, Swatch } from '../PaletteBubble';

const THEME_CHOICES: Array<{ value: ThemeName; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

const PALETTE_CHOICES: Array<{ value: PaletteName; label: string }> = [
  { value: 'standard', label: 'Standard' },
  { value: 'colorblind', label: 'Colorblind' },
];

/**
 * Settings → General → Appearance, under Startup: the theme (the topbar's
 * toggle, the same state) and the palette, each a row with a small two-way
 * switch.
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
      <ChoiceRow label="Theme" keywords="mode" choices={THEME_CHOICES} value={theme} onChange={onThemeChange} />
      <ChoiceRow label="Colors" keywords="palette colourblind blind" choices={PALETTE_CHOICES} value={palette} onChange={choosePalette}>
        {/* The swatches are this theme's own colors (styles.css, --win-standard / --win-colorblind). */}
        <PaletteBubble spoken="wins turn from green to blue, losses stay red.">
          <PaletteChange>
            Wins <Swatch className="palette-swatch-win-standard" /> <b>→</b> <Swatch className="palette-swatch-win-colorblind" />
          </PaletteChange>
          <PaletteChange>
            Losses stay red <Swatch className="palette-swatch-loss" />
          </PaletteChange>
        </PaletteBubble>
      </ChoiceRow>
    </div>
  );
}

/**
 * A label and a segmented switch (the Matchups view switch's look). It is a
 * radio group: one stop in the tab order, arrow keys move the choice.
 */
function ChoiceRow<T extends string>({
  label,
  keywords,
  choices,
  value,
  onChange,
  children,
}: {
  label: string;
  keywords: string;
  choices: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  children?: ReactNode;
}) {
  const labelId = useId();
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const current = choices.findIndex((choice) => choice.value === value);
    const next = (current + step + choices.length) % choices.length;
    onChange(choices[next].value);
    buttons.current[next]?.focus();
  }

  return (
    <div className="appearance-row" data-setting={label}
      data-keywords={[keywords, ...choices.map((choice) => choice.label)].join(' ')}>
      <div className="appearance-row-main">
        <span className="appearance-row-label" id={labelId}>
          {label}
        </span>
        <div
          className="opponents-section-switch appearance-switch"
          role="radiogroup"
          aria-labelledby={labelId}
          onKeyDown={onKeyDown}
        >
          {choices.map((choice, index) => {
            const checked = choice.value === value;
            return (
              <button
                key={choice.value}
                ref={(node) => {
                  buttons.current[index] = node;
                }}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                onClick={() => onChange(choice.value)}
              >
                {choice.label}
              </button>
            );
          })}
        </div>
      </div>
      {children}
    </div>
  );
}
