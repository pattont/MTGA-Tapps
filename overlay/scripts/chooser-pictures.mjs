// The two pictures of the dashboard's "When minimized" chooser (Settings → In-game overlay):
// the rail and the bar as the built page really draws them, close up on a plain board-like
// backdrop of our own (no Arena art), 960x540 each.
// Usage: npm run build && node scripts/chooser-pictures.mjs   (writes ui/public/overlay/minimized-*.png)
// Needs playwright, like screenshots.mjs.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { payloads, serveDist } from './fixtures.mjs';

const WIDTH = 960;
const HEIGHT = 540;
const out = new URL('../../ui/public/overlay/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const server = await serveDist(5198);
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});

// The game on screen: the `game` fixture, with the opponent's deck by a short name so the
// bar's figures stay large in a picture the dashboard draws about 255 px wide.
const game = { ...payloads.game, opponent: { ...payloads.game.opponent, deck: { label: 'Rakdos', source: 'colors', matched_cards: null } } };

/** The page as the app draws it, on a transparent ground, as a data URL. */
async function capture(path, viewport, settings, measure) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 4 });
  const page = await ctx.newPage();
  if (settings) await page.addInitScript((value) => { window.__TAPPS_SETTINGS__ = value; }, settings);
  await page.route('**/api/overlay', (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { ETag: '"1"' }, body: JSON.stringify(game) }));
  await page.goto(`http://127.0.0.1:5198${path}`);
  await page.waitForTimeout(500);
  const size = measure ? await page.evaluate(measure) : { width: viewport.width, height: viewport.height };
  const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size.width, height: size.height } });
  await ctx.close();
  return { url: `data:image/png;base64,${png.toString('base64')}`, ...size };
}

// A felt-dark board with a few faint card shapes: enough to say "over the game", nothing more.
const cardShape = (x, y, turn = 0) => `<i style="position:absolute;left:${x}px;top:${y}px;width:118px;height:165px;border-radius:9px;border:2px solid rgba(255,255,255,0.07);background:rgba(255,255,255,0.03);transform:rotate(${turn}deg)"></i>`;
const backdrop = 'radial-gradient(900px 560px at 68% 34%, #33485f 0%, #25364a 48%, #172230 100%)';

async function compose(name, inner) {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.setContent(`<body style="margin:0;width:${WIDTH}px;height:${HEIGHT}px;position:relative;overflow:hidden;background:${backdrop}">${inner}</body>`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${out}${name}.png` });
  await ctx.close();
  console.log(`${out}${name}.png`);
}

// The rail: flush against the left edge of the screen, the frame's own left edge.
const rail = await capture('/', { width: 58, height: 258 }, null, null);
const railScale = 1.92;
await compose(
  'minimized-rail',
  `${cardShape(300, 70, -3)}${cardShape(470, 56, 1)}${cardShape(640, 70, 4)}${cardShape(385, 330, -2)}${cardShape(560, 330, 2)}
   <i style="position:absolute;left:0;top:0;bottom:0;width:3px;background:rgba(0,0,0,0.45)"></i>
   <img src="${rail.url}" style="position:absolute;left:0;top:${Math.round((HEIGHT - rail.height * railScale) / 2)}px;width:${rail.width * railScale}px;height:${rail.height * railScale}px;filter:drop-shadow(0 6px 18px rgba(0,0,0,0.45))">`,
);

// The bar: near the bottom-left corner, where it starts, as wide as the frame allows.
const bar = await capture('/?view=bar', { width: 700, height: 60 }, { minimized: 'bar' }, () => { const shell = document.querySelector('.bar-shell'); return { width: shell.offsetWidth, height: shell.offsetHeight }; });
const left = 30;
const barScale = (WIDTH - 2 * left) / bar.width;
await compose(
  'minimized-bar',
  `${cardShape(200, 60, -3)}${cardShape(380, 44, 1)}${cardShape(560, 60, 4)}${cardShape(740, 84, 7)}
   <i style="position:absolute;left:0;top:0;bottom:0;width:3px;background:rgba(0,0,0,0.45)"></i>
   <i style="position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(0,0,0,0.45)"></i>
   <img src="${bar.url}" style="position:absolute;left:${left}px;bottom:${left + 8}px;width:${bar.width * barScale}px;height:${bar.height * barScale}px;filter:drop-shadow(0 6px 18px rgba(0,0,0,0.45))">`,
);

await browser.close();
server.close();
