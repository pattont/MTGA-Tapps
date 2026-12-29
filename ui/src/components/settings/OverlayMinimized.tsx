import type { OverlayMinimized } from '../../api';
import './overlayMinimized.css';

/**
 * Settings → In-game overlay → Minimized appearance: how the overlay looks with its
 * panels closed. Each choice is a picture of it over a board, rendered from
 * the overlay's own page (`overlay/scripts`), 960x540 and drawn at half that
 * or smaller.
 */
const CHOICES: Array<{ value: OverlayMinimized; label: string; note: string; picture: string }> = [
  {
    value: 'rail',
    label: 'Rail',
    note: 'A slim strip on the left or right edge for each panel. Open Customize rails in overlay settings to choose and reorder stats for each side.',
    picture: 'minimized-rail.png',
  },
  {
    value: 'bar',
    label: 'Bar',
    note: 'One small bar along the bottom or top of the screen, or anywhere you drag it. Its gear opens Customize to pick and reorder what it shows.',
    picture: 'minimized-bar.png',
  },
  {
    value: 'minimal',
    label: 'Minimal',
    note: 'One line of white text on a dark strip. Customize it just like Bar.',
    picture: 'minimized-minimal.png',
  },
];

const PICTURE_BASE = `${import.meta.env.BASE_URL}overlay/`;

/**
 * Three picture cards in one radio group; the tracker saves the click (`POST
 * /api/settings/overlay {minimized}`). `disabled` is a save in flight: a
 * change is ignored, but the radios never take the `disabled` attribute,
 * because a browser drops the focus of a disabled radio and the next arrow
 * key would go nowhere.
 */
export function OverlayMinimizedChooser({
  value,
  disabled,
  onChange,
}: {
  value: OverlayMinimized;
  disabled: boolean;
  onChange: (next: OverlayMinimized) => void;
}) {
  return (
    <fieldset
      data-setting="Minimized appearance"
      data-keywords="rail bar minimal style"
      aria-disabled={disabled || undefined}
      className={disabled ? 'collection-export-formats overlay-min overlay-min-busy' : 'collection-export-formats overlay-min'}
    >
      <legend className="collection-export-legend">Minimized appearance</legend>
      <p className="overlay-choice-help">Choose how the overlay looks when your panels are closed.</p>
      <div className="overlay-min-cards">
        {CHOICES.map((choice) => {
          const chosen = value === choice.value;
          return (
            <label key={choice.value} className={chosen ? 'overlay-min-card overlay-min-card-chosen' : 'overlay-min-card'}>
              <input
                className="overlay-min-input"
                type="radio"
                name="overlay-minimized"
                value={choice.value}
                checked={chosen}
                onChange={() => {
                  if (!disabled) onChange(choice.value);
                }}
              />
              <span className="overlay-min-picture">
                <img src={`${PICTURE_BASE}${choice.picture}`} alt="" width={480} height={270} loading="lazy" decoding="async" />
              </span>
              <span className="overlay-min-text">
                <span className="overlay-min-label">
                  {choice.label}
                  <span aria-hidden="true" className="overlay-min-mark">
                    <svg viewBox="0 0 16 16" width="11" height="11" focusable="false">
                      <path d="M3.2 8.4l3 3 6.6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </span>
                <span className="overlay-min-note">{choice.note}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
