import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildChanged,
  CHECK_EVERY_MS,
  entryIn,
  importOrReload,
  loadedEntry,
  PDF_MAKER_NOT_LOADED,
  PDF_MAKER_STALE,
  pdfMakerError,
  RELOAD_GUARD_MS,
  reloadForNewBuild,
  reloadIfBuildChanged,
  resetStaleBuildCheck,
} from './staleBuild';

const page = (entry: string) =>
  `<!doctype html><html><head><script>var t=1</script><script type="module" crossorigin src="${entry}"></script></head></html>`;

let script: HTMLScriptElement | null = null;
const reload = vi.fn();

/** Gives this page a built entry, as the served index.html does. */
function runBuild(entry: string) {
  script = document.createElement('script');
  script.type = 'module';
  script.setAttribute('src', entry);
  // Never fetched: jsdom does not load scripts in these tests.
  document.head.append(script);
}

function serve(html: string | Error, ok = true) {
  const fetchMock = vi.fn(async () => {
    if (html instanceof Error) throw html;
    return { ok, text: async () => html } as Response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  resetStaleBuildCheck();
  window.sessionStorage.clear();
  reload.mockClear();
  vi.stubGlobal('location', { ...window.location, pathname: '/', reload });
});

afterEach(() => {
  script?.remove();
  script = null;
  vi.unstubAllGlobals();
});

describe('entryIn / loadedEntry', () => {
  it('reads the entry script of a built page and nothing from another', () => {
    expect(entryIn(page('/assets/main-AAA.js'))).toBe('/assets/main-AAA.js');
    expect(entryIn('<html><script src="/src/main.tsx" type="module"></script></html>')).toBeNull();
    expect(loadedEntry()).toBeNull();
    runBuild('/assets/main-AAA.js');
    expect(loadedEntry()).toBe('/assets/main-AAA.js');
  });
});

describe('buildChanged', () => {
  it('asks for nothing without a built entry (development, tests)', async () => {
    const fetchMock = serve(page('/assets/main-BBB.js'));
    expect(await buildChanged()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is true only when the served page names another entry', async () => {
    runBuild('/assets/main-AAA.js');
    const fetchMock = serve(page('/assets/main-AAA.js'));
    expect(await buildChanged()).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith('/', { cache: 'no-store' });
    serve(page('/assets/main-BBB.js'));
    expect(await buildChanged()).toBe(true);
  });

  it('is false when the dashboard does not answer or answers something else', async () => {
    runBuild('/assets/main-AAA.js');
    serve(new Error('offline'));
    expect(await buildChanged()).toBe(false);
    serve(page('/assets/main-BBB.js'), false);
    expect(await buildChanged()).toBe(false);
    serve('<html>not the dashboard</html>');
    expect(await buildChanged()).toBe(false);
  });
});

describe('reloading', () => {
  it('reloads once, then not again within the guard', () => {
    expect(reloadForNewBuild(1_000_000)).toBe(true);
    expect(reloadForNewBuild(1_000_000 + RELOAD_GUARD_MS - 1)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadForNewBuild(1_000_000 + RELOAD_GUARD_MS)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('on navigation: reloads for a new build, checks at most once per interval', async () => {
    runBuild('/assets/main-AAA.js');
    const same = serve(page('/assets/main-AAA.js'));
    expect(await reloadIfBuildChanged(2_000_000)).toBe(false);
    expect(await reloadIfBuildChanged(2_000_000 + CHECK_EVERY_MS - 1)).toBe(false);
    expect(same).toHaveBeenCalledTimes(1);
    serve(page('/assets/main-BBB.js'));
    expect(await reloadIfBuildChanged(2_000_000 + CHECK_EVERY_MS)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('importOrReload', () => {
  it('hands over what loaded', async () => {
    await expect(importOrReload(async () => 'part')).resolves.toBe('part');
  });

  it('reloads, and never settles, when the part is gone because the build changed', async () => {
    runBuild('/assets/main-AAA.js');
    serve(page('/assets/main-BBB.js'));
    let settled = false;
    void importOrReload(async () => {
      throw new TypeError('Failed to fetch dynamically imported module');
    }).then(
      () => (settled = true),
      () => (settled = true),
    );
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(settled).toBe(false);
  });

  it('passes the failure on when the build is the same, or a reload was just done', async () => {
    const failure = new TypeError('Failed to fetch dynamically imported module');
    runBuild('/assets/main-AAA.js');
    serve(page('/assets/main-AAA.js'));
    await expect(importOrReload(() => Promise.reject(failure))).rejects.toBe(failure);
    serve(page('/assets/main-BBB.js'));
    reloadForNewBuild();
    reload.mockClear();
    await expect(importOrReload(() => Promise.reject(failure))).rejects.toBe(failure);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('pdfMakerError', () => {
  it('says the page is out of date when the build changed, else the plain message', async () => {
    const cause = new TypeError('Failed to fetch dynamically imported module');
    runBuild('/assets/main-AAA.js');
    serve(page('/assets/main-BBB.js'));
    const stale = await pdfMakerError(cause);
    expect(stale.message).toBe(PDF_MAKER_STALE);
    expect(stale.cause).toBe(cause);
    serve(page('/assets/main-AAA.js'));
    expect((await pdfMakerError(cause)).message).toBe(PDF_MAKER_NOT_LOADED);
    // The stale message never reloads on its own: the dialog's choices stay.
    expect(reload).not.toHaveBeenCalled();
  });
});
