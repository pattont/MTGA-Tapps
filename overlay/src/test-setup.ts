import '@testing-library/preact';

// jsdom has no ResizeObserver; the app guards on it, tests never need one.
if (typeof (globalThis as { ResizeObserver?: unknown }).ResizeObserver === 'undefined') {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// jsdom has no PointerEvent either: the bar's Customize drags with pointer
// events, and a test's fireEvent.pointerDown needs clientX / button on it.
if (typeof (globalThis as { PointerEvent?: unknown }).PointerEvent === 'undefined' && typeof MouseEvent !== 'undefined') {
  class PointerEventStandIn extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 0;
    }
  }
  (globalThis as { PointerEvent?: unknown }).PointerEvent = PointerEventStandIn;
  if (typeof window !== 'undefined') (window as { PointerEvent?: unknown }).PointerEvent = PointerEventStandIn;
}

// Preact binds `onPointerDown` to "pointerdown" only when the element has an
// `onpointerdown` property, which every browser's does and jsdom's does not.
if (typeof HTMLElement !== 'undefined') {
  for (const name of ['onpointerdown', 'onpointermove', 'onpointerup', 'onpointercancel']) {
    if (!(name in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, name, { value: null, writable: true, configurable: true });
  }
}
