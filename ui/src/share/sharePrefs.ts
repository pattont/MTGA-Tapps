/**
 * The Share dialog's remembered choices: the X post's product line and
 * hashtag switches (both on until turned off). Hide opponent's name is never
 * remembered: it starts on every time. Storage is best-effort.
 */
export const SHARE_PREF_KEYS = {
  brandLine: 'tapps.share.brandLine',
  hashtag: 'tapps.share.hashtag',
} as const;

export type SharePrefName = keyof typeof SHARE_PREF_KEYS;

export function loadSharePref(name: SharePrefName): boolean {
  try {
    return localStorage.getItem(SHARE_PREF_KEYS[name]) !== 'off';
  } catch {
    return true;
  }
}

export function saveSharePref(name: SharePrefName, on: boolean): void {
  try {
    localStorage.setItem(SHARE_PREF_KEYS[name], on ? 'on' : 'off');
  } catch {
    // Storage blocked: the choice lasts while the dialog is open.
  }
}

export const DESTINATIONS = ['x', 'bluesky', 'threads', 'instagram', 'youtube'] as const;
export type Destination = (typeof DESTINATIONS)[number];
export type ShareTab = Destination | 'pdf';
export type PostTab = Exclude<Destination, 'youtube'>;

export const SHARE_LABELS: Record<ShareTab, string> = {
  x: 'X', bluesky: 'Bluesky', threads: 'Threads', instagram: 'Instagram', youtube: 'YouTube', pdf: 'PDF',
};

const destinationKey = (id: Destination) => `tapps.share.show.${id}`;

export function showsDestination(id: Destination): boolean {
  try {
    const saved = localStorage.getItem(destinationKey(id));
    if (saved === 'on' || saved === 'off') return saved === 'on';
  } catch {
    // Use the defaults if browser storage is unavailable.
  }
  return id !== 'threads';
}

export function saveDestination(id: Destination, show: boolean) {
  localStorage.setItem(destinationKey(id), show ? 'on' : 'off');
}

/** Read on open so changing the options never interrupts a draft or download. */
export function shareTabs(scope: 'deck' | 'game'): ShareTab[] {
  const enabled = DESTINATIONS.filter((id) => (scope === 'game' || id !== 'youtube') && showsDestination(id));
  return [...enabled, 'pdf'];
}
