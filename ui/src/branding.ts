export const PRODUCT_NAME = 'Tapps Tracker';
export const TRACKER_NAME = PRODUCT_NAME;
/** The product's site, as a link. */
export const PRODUCT_URL = 'https://tappstracker.com';
/** The same site without the scheme, for short lines ("tappstracker.com"). */
export const PRODUCT_DOMAIN = 'tappstracker.com';
/** The product's account on X. */
export const X_HANDLE = '@tappstracker';

export function pageTitle(pageName: string) {
  return `${PRODUCT_NAME} – ${pageName}`;
}
