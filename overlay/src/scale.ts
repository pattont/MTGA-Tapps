// Keep overlay.json, CSS and native window geometry in the original units.
// Only the flyout shows percentages relative to the recommended size.
export const DEFAULT_SCALE = 85;
export const SCALE_STEP = 5;

export function windowScale(percent: number): number {
  return Math.round(percent * DEFAULT_SCALE / 100);
}

export function scalePercent(scale: number): number {
  const percent = scale * 100 / DEFAULT_SCALE;
  const tick = Math.round(percent / SCALE_STEP) * SCALE_STEP;
  // Prefer the tick that produced this size (e.g. 110% stores 94).
  // Older settings between ticks keep their size and show the actual ratio.
  return windowScale(tick) === scale ? tick : Math.round(percent);
}
