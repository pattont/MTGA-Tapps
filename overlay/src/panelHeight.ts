// Measure the blocks before the root's scale transform. Subtracting the flexed
// list from the window rounds twice and can feed alternating heights back to
// ResizeObserver on fractional-DPI displays. Round only the final sum.
function blockHeight(block: HTMLElement): number {
  const height = parseFloat(getComputedStyle(block).height);
  return Number.isFinite(height) ? height : block.offsetHeight;
}

export function panelContentHeight(panel: HTMLElement): number {
  let total = 0;
  for (const child of Array.from(panel.children) as HTMLElement[]) {
    if (!child.classList.contains('list')) {
      total += blockHeight(child);
      continue;
    }
    // scrollHeight includes any spare window space. Only the rows and
    // padding belong to the list when it shrinks.
    const body = child.querySelector<HTMLElement>('.list-body');
    const style = getComputedStyle(child);
    total += body
      ? blockHeight(body) + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
      : child.scrollHeight;
  }
  // Windows rounds the logical window to the nearest physical pixel. At
  // fractional DPI it can lose up to half a pixel. One base pixel covers
  // that loss even at the minimum 50% overlay scale, before height caps.
  const fractionalWindows = !Number.isInteger(window.devicePixelRatio)
    && panel.closest('[data-platform="windows"]');
  return Math.ceil(total) + (fractionalWindows ? 1 : 0);
}
