/**
 * A page left open across a dashboard update (a new release, or a rebuild of a
 * source checkout) still runs the old build. Its lazy parts (the Replay page,
 * the Share dialog, the PDF makers) are files named after their content, and
 * the old ones are gone: asking for one fails until the page is reloaded.
 *
 * So the page checks whether its build is still the one being served: when it
 * moves to another page (a reload then costs nothing, the address says where
 * to land) and when a lazy part fails to load.
 */

/** Wait this long between two checks made on navigation. */
export const CHECK_EVERY_MS = 15_000;
/** Never reload twice within this long: a build that keeps failing must not loop. */
export const RELOAD_GUARD_MS = 30_000;
const RELOADED_AT_KEY = 'tapps.staleBuild.reloadedAt';

export const PDF_MAKER_NOT_LOADED = 'Could not load the PDF maker. Reload the page and try again.';
export const PDF_MAKER_STALE =
  'Tapps Tracker was updated while this page was open. Reload the page, then download again.';

const ENTRY_PATTERN = /<script\b[^>]*\bsrc="([^"]*\/assets\/[^"]+\.js)"/i;

/** The entry script a built page names ("/assets/main-abc123.js"), or null. */
export function entryIn(html: string): string | null {
  return ENTRY_PATTERN.exec(html)?.[1] ?? null;
}

/** The entry script this page runs; null in development and in tests, which have no built entry. */
export function loadedEntry(doc: Document = document): string | null {
  const script = doc.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return script?.getAttribute('src') ?? null;
}

/**
 * True when the dashboard now serves another build than the one this page
 * runs. False when that cannot be told (no built entry, the dashboard not
 * answering): never a reason to reload on its own.
 */
export async function buildChanged(doc: Document = document): Promise<boolean> {
  const mine = loadedEntry(doc);
  if (!mine) return false;
  try {
    const response = await fetch(window.location.pathname, { cache: 'no-store' });
    if (!response.ok) return false;
    const served = entryIn(await response.text());
    return served !== null && served !== mine;
  } catch {
    return false;
  }
}

function reloadedRecently(now: number): boolean {
  try {
    const at = Number(window.sessionStorage.getItem(RELOADED_AT_KEY));
    return Number.isFinite(at) && at > 0 && now - at < RELOAD_GUARD_MS;
  } catch {
    return false;
  }
}

/** Reloads the page for a new build; false when one was done moments ago. */
export function reloadForNewBuild(now: number = Date.now()): boolean {
  if (reloadedRecently(now)) return false;
  try {
    window.sessionStorage.setItem(RELOADED_AT_KEY, String(now));
  } catch {
    // Without storage the guard is off; the reload still helps.
  }
  window.location.reload();
  return true;
}

let lastCheck = 0;

/** For tests. */
export function resetStaleBuildCheck(): void {
  lastCheck = 0;
}

/**
 * Called when the app moves to another page: reloads there when the build
 * changed. At most one check every CHECK_EVERY_MS.
 */
export async function reloadIfBuildChanged(now: number = Date.now()): Promise<boolean> {
  if (now - lastCheck < CHECK_EVERY_MS) return false;
  lastCheck = now;
  if (!(await buildChanged())) return false;
  return reloadForNewBuild(now);
}

/**
 * Loads a lazy part of the app. When it fails because the build changed, the
 * page reloads (the address brings it back to the same place) and the promise
 * never settles; any other failure is the caller's.
 */
export async function importOrReload<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if ((await buildChanged()) && reloadForNewBuild()) {
      return new Promise<T>(() => {});
    }
    throw error;
  }
}

/** The message a report dialog shows when its PDF maker did not load. */
export async function pdfMakerError(cause: unknown): Promise<Error> {
  const message = (await buildChanged()) ? PDF_MAKER_STALE : PDF_MAKER_NOT_LOADED;
  return new Error(message, { cause });
}
