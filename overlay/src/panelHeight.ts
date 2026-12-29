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
  return Math.ceil(total);
}
