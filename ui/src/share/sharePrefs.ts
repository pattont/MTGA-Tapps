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
