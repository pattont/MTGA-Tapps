import { Component, type ReactNode } from 'react';

/**
 * Keeps the game page up when the Share dialog cannot load (its chunk failed
 * to download after an update, say): the page shows a short line instead.
 */
export class ShareErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
