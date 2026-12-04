import '@testing-library/jest-dom/vitest';

// Node 25+ defines its own global localStorage/sessionStorage, which is
// undefined unless Node runs with --localstorage-file. It shadows jsdom's
// storage, so put jsdom's back for tests on newer Node versions.
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom) {
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    if (!globalThis[name]) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        writable: true,
        value: dom.window[name],
      });
    }
  }
}

// No test reaches Scryfall: a request a test did not stub fails as it would
// offline (tests that want an answer stub fetch themselves).
const realFetch = globalThis.fetch;
if (realFetch) {
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (/^https:\/\/([a-z0-9-]+\.)*scryfall\.(com|io)\//u.test(url)) {
      return Promise.reject(new TypeError(`No network in tests: ${url}`));
    }
    return realFetch(input, init);
  };
}
