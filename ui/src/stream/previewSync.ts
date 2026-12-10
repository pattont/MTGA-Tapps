/**
 * A Preview tab follows the Stream Kit page live: the page saves its choices
 * to localStorage, and a stream page opened with preview=1 rebuilds its
 * options (and its address) whenever they change in another tab. OBS sources
 * never set preview, so their URL stays the only truth.
 */

import { useEffect, useState } from 'react';
import { readPalette } from '../palette';
import {
  DEFAULT_OPTIONS,
  parseStreamOptions,
  streamUrl,
  type StreamOptions,
  type StreamPalette,
  type WidgetId,
} from './options';

export const STREAM_KIT_STORAGE_KEY = 'mtga-stream-kit';

/**
 * The page's Colors choice: the saved one, else the dashboard's palette
 * (the same browser's localStorage), so a page nobody has set follows it.
 */
export function streamPalette(saved: unknown): StreamPalette {
  return saved === 'standard' || saved === 'colorblind' ? saved : readPalette();
}

/** One widget's options from the saved Settings choices, or null when there are none. */
export function savedOptionsFor(raw: string | null, widget: WidgetId): StreamOptions | null {
  try {
    const saved = JSON.parse(raw ?? 'null') as {
      shared?: Partial<StreamOptions>;
      widgets?: Record<string, Partial<StreamOptions>>;
      palette?: unknown;
    } | null;
    if (!saved || typeof saved !== 'object') return null;
    return { ...DEFAULT_OPTIONS, ...saved.shared, ...saved.widgets?.[widget], palette: streamPalette(saved.palette) };
  } catch {
    return null;
  }
}

export function usePreviewOptions(search: string): StreamOptions {
  const [options, setOptions] = useState(() => parseStreamOptions(search));
  const { preview, demo, widget } = options;
  useEffect(() => {
    if (!preview || !widget) return undefined;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STREAM_KIT_STORAGE_KEY) return;
      const saved = savedOptionsFor(event.newValue, widget);
      if (!saved) return;
      const url = streamUrl(window.location.origin, widget, saved, { demo, preview: true });
      window.history.replaceState(null, '', url);
      setOptions(parseStreamOptions(new URL(url).search));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [preview, demo, widget]);
  return options;
}
