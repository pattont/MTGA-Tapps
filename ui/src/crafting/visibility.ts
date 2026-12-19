import { useSyncExternalStore } from 'react';

const key = 'tapps.deckFinder.crafting';
const change = 'tapps-crafting-change';
let fallback = true;

function read() {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return fallback;
  }
}

export function showCrafting(enabled: boolean) {
  fallback = enabled;
  try {
    localStorage.setItem(key, enabled ? 'on' : 'off');
  } catch {
    // Storage may be disabled. Keep the choice for this visit.
  }
  window.dispatchEvent(new Event(change));
}

function subscribe(notify: () => void) {
  window.addEventListener(change, notify);
  window.addEventListener('storage', notify);
  return () => {
    window.removeEventListener(change, notify);
    window.removeEventListener('storage', notify);
  };
}

export function useCraftingVisible() {
  return useSyncExternalStore(subscribe, read, () => true);
}
