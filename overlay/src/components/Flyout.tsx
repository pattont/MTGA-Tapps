import { RailEditor } from './RailEditor';
import { useState } from 'preact/hooks';
import { isBarStyle } from '../barModel';
import { DEFAULT_SCALE, SCALE_STEP, scalePercent, windowScale } from '../scale';
import { defaultSettings } from '../tauri';
import type { Settings } from '../types';
import { Close } from './Icons';

interface Props {
  settings: Settings;
  platform: string;
  onChange: (next: Settings) => void;
  onClose: () => void;
  onQuit: () => void;
}

/**
 * Every preference back to its default. What is not a preference stays:
 * the window's remembered positions and monitor, whether the panel is
 * on and pinned (those belong to the arrow, chevron and pin), and which
 * panels are on and the minimized style (the tracker's Settings).
 */
export function restoredDefaults(current: Settings): Settings {
  return {
    ...defaultSettings(),
    apiUrl: current.apiUrl,
    deckPanel: current.deckPanel,
    opponentPanel: current.opponentPanel,
    minimized: current.minimized,
    panelOpen: current.panelOpen,
    panelPinned: current.panelPinned,
    opponentOpen: current.opponentOpen,
    opponentPinned: current.opponentPinned,
    positions: current.positions,
    monitor: current.monitor,
  };
}

/** "Alt+Shift+T" -> "⌥⇧T" on macOS, unchanged elsewhere. */
export function hotkeyLabel(chord: string, platform: string): string {
  if (platform !== 'macos') return chord;
  return chord
    .split('+')
    .map((part) => ({ Alt: '⌥', Option: '⌥', Shift: '⇧', Cmd: '⌘', Command: '⌘', Super: '⌘', Ctrl: '⌃', Control: '⌃' })[part] ?? part)
    .join('');
}

const SYSTEM_RESERVED = new Set(['Cmd+Q', 'Cmd+Tab', 'Cmd+Space', 'Alt+F4', 'Ctrl+Alt+Delete', 'Super+L', 'Cmd+H', 'Cmd+M']);
const ARENA_KEYS = new Set(['Space', 'Enter', 'Escape', 'Z', 'Q', 'W', 'E', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0']);

/** Why a chord is refused, or null when it is fine. */
export function refuseHotkey(chord: string): string | null {
  const parts = chord.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return 'Needs a modifier — a bare key would eat game input.';
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (mods.length === 0 || mods.every((m) => !['Alt', 'Option', 'Shift', 'Cmd', 'Command', 'Ctrl', 'Control', 'Super'].includes(m))) {
    return 'Needs a modifier — a bare key would eat game input.';
  }
  if (SYSTEM_RESERVED.has(chord)) return 'Reserved by the system.';
  const keyName = key.length === 1 ? key.toUpperCase() : key;
  if (mods.length === 1 && mods[0] === 'Shift' && ARENA_KEYS.has(keyName)) return 'Arena uses that key in-game.';
  return null;
}

/** Turn a keydown into an accelerator string, or null for a modifier-only press. */
export function chordFromEvent(event: KeyboardEvent): string | null {
  const mods: string[] = [];
  if (event.ctrlKey) mods.push('Ctrl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Cmd');
  const key = event.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;
  const name = key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  return [...mods, name].join('+');
}

export function Flyout({ settings, platform, onChange, onClose, onQuit }: Props) {
  const [pendingScale, setPendingScale] = useState<number | null>(null);
  const scale = pendingScale ?? scalePercent(settings.scale);
  const applyScale = (value: number) => {
    setPendingScale(null);
    if (value !== settings.scale) onChange({ ...settings, scale: value });
  };
  const hotkeys = platform === 'macos' ? settings.hotkeysMacos : settings.hotkeysWindows;
  const solid = settings.highContrast === true;
  // The tracker's Settings chose the bar: the rail's rows are the bar's then.
  const dockKey = settings.deckPanel ? 'dock' : 'opponentOnlyDock';
  const barStyle = isBarStyle(settings.minimized);
  // The minimal bar has its own background slider (half by default).
  const minimal = settings.minimized === 'minimal';
  const minimizedOpacity = minimal ? (settings.minimalOpacity ?? 0.5) : settings.railOpacity;
  const tracker = settings.panelStyle === 'tracker';
  const setHotkeys = (next: Settings['hotkeysMacos']) =>
    onChange(platform === 'macos' ? { ...settings, hotkeysMacos: next } : { ...settings, hotkeysWindows: next });
  const capture = (which: 'toggle' | 'visibility' | 'opponent' | 'bookmark') => (event: KeyboardEvent) => {
    event.preventDefault();
    const chord = chordFromEvent(event);
    if (!chord) return;
    const reason = refuseHotkey(chord) ?? (Object.entries(hotkeys).some(([key, value]) => key !== which && value === chord) ? "Already used by another overlay action." : null);
    const target = event.currentTarget as HTMLElement;
    if (reason) {
      target.dataset.error = reason;
      return;
    }
    delete target.dataset.error;
    setHotkeys({ ...hotkeys, [which]: chord });
    target.blur();
  };

  return (
    <div class="fly" role="dialog" aria-label="Overlay settings">
      <div class="fly-head">
        <h4>Overlay settings</h4>
        <button type="button" onClick={onClose} aria-label="Close settings">
          <Close />
        </button>
      </div>
      <div class="r sizing">
        <span class="scale-label">
          <label for="overlay-scale">Scale</label>
          <button type="button" aria-label="Reset scale to 100%" title="Reset scale to 100%"
            disabled={settings.scale === DEFAULT_SCALE} onClick={() => applyScale(DEFAULT_SCALE)}>Default</button>
        </span>
        {/* Applied on release: a live rescale moves the slider under the cursor. */}
        <input
          type="range"
          id="overlay-scale"
          min={Math.min(60, scale)}
          max="235"
          step={scale % SCALE_STEP === 0 ? SCALE_STEP : 1}
          value={scale}
          onInput={({ currentTarget }) => {
            // Start between ticks for saved sizes like 118%. The first arrow
            // reaches the adjacent tick (115 or 120) without skipping it.
            const value = currentTarget.valueAsNumber;
            const snap = value < scale ? Math.floor : Math.ceil;
            const tick = snap(value / SCALE_STEP) * SCALE_STEP;
            currentTarget.valueAsNumber = tick;
            setPendingScale(tick);
          }}
          onChange={(event) => applyScale(windowScale(Number(event.currentTarget.value)))}
          aria-label="Scale, percent"
          aria-valuetext={`${scale}%`}
        />
        <span class="v">{scale}%</span>
      </div>
      <label class="r sizing">
        <span>Max panel height</span>
        <input
          type="range"
          min="300"
          max="1600"
          step="10"
          value={settings.panelMaxHeight}
          onInput={(event) => onChange({ ...settings, panelMaxHeight: Number((event.currentTarget as HTMLInputElement).value) })}
          aria-label="Max panel height, pixels"
        />
        <span class="v">{settings.panelMaxHeight} px</span>
      </label>
      <div class="box backgrounds" role="group" aria-label="Background opacity">
        <span class="box-h">Background opacity</span>
        {(['minimized', 'panel'] as const).map((target) => {
          const folded = target === 'minimized';
          const style = minimal ? 'Minimal' : barStyle ? 'Bar' : 'Rail';
          const label = folded ? style : 'Open panels';
          const pct = solid ? 100 : Math.round((folded ? minimizedOpacity : settings.opacity) * 100);
          return (
            <label key={target} class={`r${solid ? ' off' : ''}`}>
              <span>{label}</span>
              <input type="range" min="0" max="100" step="1" value={pct} disabled={solid}
                aria-label={folded ? (minimal ? 'Minimal bar background opacity' : `Minimized ${style.toLowerCase()} background opacity`) : 'Expanded panel background opacity'}
                aria-describedby="fly-solid-note"
                aria-valuetext={`${pct}%`}
                onInput={(event) => {
                  const key = folded ? (minimal ? 'minimalOpacity' : 'railOpacity') : 'opacity';
                  onChange({ ...settings, [key]: Number(event.currentTarget.value) / 100 });
                }}
              />
              <span class="v">{pct}%</span>
            </label>
          );
        })}
        <p class="fly-note" id="fly-solid-note">
          {solid ? 'High contrast keeps the background solid.' : '0% = transparent · 100% = solid'}
        </p>
      </div>
      {!barStyle && <RailEditor settings={settings} onChange={onChange} />}
      <div class="r">
        <span>Dock</span>
        <span class="seg" role="group" aria-label="Dock">
          {(['left', 'right', 'float'] as const).filter((dock) => settings.deckPanel || dock !== 'float').map((dock) => (
            <button key={dock} type="button" class={settings[dockKey] === dock ? 'on' : ''} onClick={() => onChange({ ...settings, [dockKey]: dock })}>
              {dock === 'left' ? 'Left' : dock === 'right' ? 'Right' : 'Float'}
            </button>
          ))}
        </span>
      </div>
      <label class="r">
        <span>{barStyle ? 'Unpinned: fold away after' : 'Unpinned: return to rail after'}</span>
        <span class="v">
          <input
            type="number"
            min="1"
            max="60"
            value={settings.returnAfterSeconds}
            onChange={(event) =>
              onChange({ ...settings, returnAfterSeconds: Math.max(1, Math.min(60, Number((event.currentTarget as HTMLInputElement).value) || 4)) })
            }
            aria-label={barStyle ? 'Fold away after seconds' : 'Return to rail after seconds'}
          />{' '}
          s
        </span>
      </label>
      <label class="r">
        <span>Click-through when pinned</span>
        <input
          type="checkbox"
          checked={settings.clickThroughWhenPinned}
          onChange={(event) => onChange({ ...settings, clickThroughWhenPinned: (event.currentTarget as HTMLInputElement).checked })}
        />
      </label>
      <label class="r" title="Hide the icon on all rails, bars and panels. The bookmark shortcut still works.">
        <span>Show bookmark icon</span>
        <input type="checkbox" checked={settings.showBookmarkIcon}
          onChange={(event) => onChange({ ...settings, showBookmarkIcon: event.currentTarget.checked })} />
      </label>
      <label class="r" title="Open saved plans or previous swaps while sideboarding.">
        <span>Sideboard popup (Bo3)</span>
        <input type="checkbox" checked={settings.sideboardPopup}
          onChange={(event) => onChange({ ...settings, sideboardPopup: event.currentTarget.checked })} />
      </label>
      {settings.opponentPanel && (
        <label class="r">
          <span>Previous opponent games (Bo3)</span>
          <input type="checkbox" checked={settings.opponentHistory}
            onChange={(event) => onChange({ ...settings, opponentHistory: event.currentTarget.checked })} />
        </label>
      )}
      {/* The full list, or the Stream Kit deck tracker's plain rows. */}
      <div class="r">
        <span>Deck list</span>
        <span class="seg" role="group" aria-label="Deck list">
          <button type="button" class={!tracker ? 'on' : ''} onClick={() => onChange({ ...settings, panelStyle: 'full' })}>
            Full
          </button>
          <button type="button" class={tracker ? 'on' : ''} onClick={() => onChange({ ...settings, panelStyle: 'tracker' })} title="Copies left, name, cost and next-draw odds, like the Stream Kit deck tracker">
            Deck tracker
          </button>
        </span>
      </div>
      <div class="r">
        <span>Lands</span>
        <span class="seg" role="group" aria-label="Lands">
          <button type="button" class={settings.lands === 'grouped' ? 'on' : ''} onClick={() => onChange({ ...settings, lands: 'grouped' })}>
            Basic / Nonbasic
          </button>
          <button type="button" class={settings.lands === 'all' ? 'on' : ''} onClick={() => onChange({ ...settings, lands: 'all' })}>
            Every land
          </button>
        </span>
      </div>
      <div class="r">
        <span>Card names</span>
        <span class="seg" role="group" aria-label="Card names">
          <button type="button" class={settings.nameColor === 'type' ? 'on' : ''} onClick={() => onChange({ ...settings, nameColor: 'type' })}>
            Colored by type
          </button>
          <button type="button" class={settings.nameColor === 'white' ? 'on' : ''} onClick={() => onChange({ ...settings, nameColor: 'white' })}>
            White
          </button>
        </span>
      </div>
      <div class="r">
        <span>Rows</span>
        <span class="seg" role="group" aria-label="Density">
          <button type="button" class={settings.density === 'comfortable' ? 'on' : ''} onClick={() => onChange({ ...settings, density: 'comfortable' })}>
            Comfortable
          </button>
          <button type="button" class={settings.density === 'compact' ? 'on' : ''} onClick={() => onChange({ ...settings, density: 'compact' })}>
            Compact
          </button>
        </span>
      </div>
      {/* What the panel shows below the card list. */}
      <div class={`box${tracker ? ' off' : ''}`} role="group" aria-label="Bottom of the panel" title={tracker ? 'Not shown in the Deck tracker list' : undefined}>
        <span class="box-h">Bottom of the panel</span>
        <div class="r">
          <span>Flood meter</span>
          <span class="seg" role="group" aria-label="Flood meter" title="Above or below today's record">
            {(['off', 'above', 'below'] as const).map((place) => (
              <button key={place} type="button" class={(settings.floodMeter ?? 'above') === place ? 'on' : ''} onClick={() => onChange({ ...settings, floodMeter: place })}>
                {place === 'off' ? 'Off' : place === 'above' ? 'Above' : 'Below'}
              </button>
            ))}
          </span>
        </div>
        <div class="r">
          <span>Today's record</span>
          <span class="seg" role="group" aria-label="Today's record">
            {(['off', 'scoreboard', 'split'] as const).map((style) => (
              <button key={style} type="button" class={(settings.sessionRecord ?? 'split') === style ? 'on' : ''} onClick={() => onChange({ ...settings, sessionRecord: style })}>
                {style === 'off' ? 'Off' : style === 'scoreboard' ? 'One line' : 'Full'}
              </button>
            ))}
          </span>
        </div>
      </div>
      {/* Colours told apart without red and green, and a brighter, solid look. */}
      <div class="box" role="group" aria-label="Accessibility">
        <span class="box-h">Accessibility</span>
        <div class="r">
          <span>Colors</span>
          <span class="seg" role="group" aria-label="Colors">
            {(['standard', 'colorblind'] as const).map((palette) => (
              <button key={palette} type="button" class={(settings.palette ?? 'standard') === palette ? 'on' : ''} onClick={() => onChange({ ...settings, palette })}>
                {palette === 'standard' ? 'Standard' : 'Colorblind'}
              </button>
            ))}
          </span>
        </div>
        <label class="r">
          <span>High contrast</span>
          <input
            type="checkbox"
            checked={solid}
            onChange={(event) => onChange({ ...settings, highContrast: (event.currentTarget as HTMLInputElement).checked })}
          />
        </label>
      </div>
      <label class="r">
        <span>Hide when Arena isn't in front</span>
        <input
          type="checkbox"
          checked={settings.hideWhenArenaNotInFront}
          onChange={(event) => onChange({ ...settings, hideWhenArenaNotInFront: (event.currentTarget as HTMLInputElement).checked })}
        />
      </label>
      {/* Which panels are on is chosen in the tracker's Settings (Panels);
          a panel that is off has no hotkey. */}
      <div class={`r${settings.deckPanel ? '' : ' off'}`}>
        <span>{barStyle ? 'Toggle deck panel' : 'Toggle rail / panel'}</span>
        <button type="button" class="hot" onKeyDown={capture('toggle')} title="Click, then press the new chord" disabled={!settings.deckPanel}>
          {hotkeyLabel(hotkeys.toggle, platform)}
        </button>
      </div>
      <div class="r">
        <span>Show / hide</span>
        <button type="button" class="hot" onKeyDown={capture('visibility')} title="Click, then press the new chord">
          {hotkeyLabel(hotkeys.visibility, platform)}
        </button>
      </div>
      <div class={`r${settings.opponentPanel ? '' : ' off'}`}>
        <span>Toggle opponent panel</span>
        <button type="button" class="hot" onKeyDown={capture('opponent')} title="Click, then press the new chord" disabled={!settings.opponentPanel}>
          {hotkeyLabel(hotkeys.opponent ?? 'Alt+Shift+O', platform)}
        </button>
      </div>
      <div class="r">
        <span>Bookmark live game</span>
        <button type="button" class="hot" onKeyDown={capture('bookmark')} title="Click, then press the new chord">
          {hotkeyLabel(hotkeys.bookmark ?? 'Alt+Shift+B', platform)}
        </button>
      </div>
      <div class="fly-foot">
        <button type="button" class="reset" onClick={() => onChange(restoredDefaults(settings))}>
          Restore defaults
        </button>
        <button type="button" class="quit" onClick={onQuit}>
          Quit overlay
        </button>
      </div>
    </div>
  );
}
