// Offline export benchmark. Run after building ui/dist. Requires Playwright
// (also used by the overlay's screenshot scripts) and local Chrome.
// node scripts/benchmark_replay_export.mjs stream.json [--verify] [--vp9]
// Input is the output of python -m mtga_tracker.replay_dump <game_id>.
// --verify compares the pixels submitted to WebCodecs at every 30 fps tick.
// It does an expensive readback, so use a separate run for timings.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve, sep } from 'node:path';

const require = createRequire(new URL('../overlay/package.json', import.meta.url));
const { chromium } = require('playwright');
const dist = resolve(process.env.REPLAY_DIST || fileURLToPath(new URL('../ui/dist', import.meta.url)));
const stream = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const verify = process.argv.includes('--verify');
const vp9 = process.argv.includes('--vp9');
const origin = 'http://127.0.0.1:5199';
for (const [i, card] of Object.values(stream.cards).entries()) {
  card.image_url = 'https://cards.scryfall.io/normal/front/a/b/' + i + '.jpg';
}

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, acceptDownloads: false });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'cards.scryfall.io') {
      const id = Number.parseInt(url.pathname.split('/').pop(), 10);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680">
        <rect width="488" height="680" fill="hsl(${id * 47},50%,60%)" stroke="black" stroke-width="24"/>
        <text x="40" y="72" font-size="38">Card ${id}</text>
        <path d="M90 375L246 120L390 375Z" fill="#ddc"/>
        <path d="M40 490h370m-370 32h400m-400 32h350m-350 32h230" stroke="#000" stroke-width="10"/>
      </svg>`;
      return route.fulfill({ body: svg, contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/replay') return route.fulfill({ json: stream });
    if (url.pathname === '/api/replay-bookmarks') return route.fulfill({ json: { ready: true, bookmarks: [], max: 50 } });
    const path = resolve(dist, url.pathname.slice(1) || 'index.html');
    if (path.startsWith(dist + sep) && statSync(path, { throwIfNoEntry: false })?.isFile()) return route.fulfill({ path });
    return route.fulfill({ status: 404 });
  });
  await page.goto(origin + '/#/replay/fixture');
  await page.locator('.replay-canvas canvas').waitFor();
  if (verify) {
    await page.evaluate(() => {
      const encode = VideoEncoder.prototype.encode;
      VideoEncoder.prototype.encode = function (frame, options) {
        if (frame.duration) {
          const data = new Uint8Array(frame.allocationSize());
          const hash = frame.copyTo(data).then(() => crypto.subtle.digest('SHA-256', data))
            .then((bytes) => Array.from(new Uint8Array(bytes)).join('-'));
          const start = Math.round(frame.timestamp * 30 / 1e6);
          const end = Math.round((frame.timestamp + frame.duration) * 30 / 1e6);
          if (start !== window.ticks.length || end <= start) throw new Error('Video timeline gap or overlap');
          for (let i = start; i < end; i++) window.ticks.push(hash);
        }
        return encode.call(this, frame, options);
      };
    });
  }

  const box = page.getByRole('dialog', { name: 'Export video' });
  const run = async (variable) => {
    await page.evaluate(() => { window.ticks = []; });
    await page.getByRole('button', { name: 'Export video', exact: true }).click();
    await box.getByLabel('Speed').selectOption('1');
    if (vp9) await box.getByLabel('Format').selectOption('vp9');
    await box.getByLabel('Faster export').setChecked(variable);
    const start = performance.now();
    await box.getByRole('button', { name: 'Export', exact: true }).click();
    await box.locator('a[download], .replay-export-error').waitFor({ timeout: 300_000 });
    const elapsed = Math.round(performance.now() - start);
    const error = box.locator('.replay-export-error');
    if (await error.count()) throw new Error(await error.innerText());
    const result = await box.evaluate(async (panel) => {
      const url = panel.querySelector('a[download]').href;
      const video = document.createElement('video');
      await new Promise((resolve, reject) => {
        video.onloadedmetadata = resolve;
        video.onerror = () => reject(new Error('Unreadable MP4'));
        video.src = url;
      });
      return {
        seconds: video.duration, bytes: (await (await fetch(url)).blob()).size,
        variable: panel.innerText.includes('Variable fps'), ticks: await Promise.all(window.ticks),
      };
    });
    console.log({ variable: result.variable, seconds: result.seconds, bytes: result.bytes, elapsed });
    assert.equal(result.variable, variable, 'Browser used the constant frame rate fallback');
    await box.getByRole('button', { name: 'Close' }).click();
    return result;
  };

  const constant = await run(false);
  const fast = await run(true);
  assert.equal(fast.seconds, constant.seconds);
  if (verify) {
    assert.equal(constant.ticks.length, Math.round(constant.seconds * 30));
    assert.equal(fast.ticks.length, constant.ticks.length);
    const mismatches = constant.ticks.flatMap((hash, i) => hash === fast.ticks[i] ? [] : [i]);
    console.log({ ticks: fast.ticks.length, mismatches: mismatches.length, first: mismatches.slice(0, 10) });
    assert.equal(mismatches.length, 0);
  }
} finally {
  await browser.close();
}
