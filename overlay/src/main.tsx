import { render } from 'preact';
import { App } from './App';
import { BarApp } from './BarApp';
import { OpponentApp } from './OpponentApp';
import { SideboardApp } from './SideboardApp';
import { log, pageView } from './tauri';
import './styles.css';
import './windowsPanel.css';
import './sideboard.css';

window.addEventListener('error', (event) => log(`error: ${event.message} (${event.filename}:${event.lineno})`));
window.addEventListener('unhandledrejection', (event) => log(`unhandled rejection: ${String(event.reason)}`));
log('page loaded');

// The overlay is a game HUD: no context menu, no text selection, no zoom.
document.addEventListener('contextmenu', (event) => event.preventDefault());
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && ['+', '-', '=', '0'].includes(event.key)) event.preventDefault();
});

const view = pageView();
const Page = { deck: App, opponent: OpponentApp, bar: BarApp, sideboard: SideboardApp }[view];
render(<Page />, document.getElementById('root')!);
