export function revealSetting(section: HTMLElement, target = section) {
  section.querySelector<HTMLButtonElement>('.section-collapse-button[aria-expanded="false"]')?.click();
  // Wait for Section to unhide the body before measuring or moving focus.
  requestAnimationFrame(() => {
    if (!section.isConnected) return;
    const destination = target.isConnected && !target.closest('[inert]') ? target : section;
    destination.tabIndex = -1;
    destination.addEventListener('blur', () => destination.removeAttribute('tabindex'), { once: true });
    destination.focus({ preventScroll: true });
    destination.scrollIntoView?.({ block: destination === section ? 'start' : 'center' });
  });
}
