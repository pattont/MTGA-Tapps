// Visual check of the built overlay page against fixture payloads, outside Tauri.
// Usage: npm run build && node scripts/screenshots.mjs   (writes shots/*.png)
// Needs playwright (npm i -D playwright, or PLAYWRIGHT_CHROMIUM=/path/to/chrome).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { cardSvg, payloads, serveDist } from './fixtures.mjs';

const server = await serveDist(5199);

mkdirSync(new URL('../shots/', import.meta.url), { recursive: true });
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
// `node scripts/screenshots.mjs unseen` renders only the shots whose name has that text.
const only = process.argv.slice(2);
// `settings` starts the page from other settings (the browser stub reads window.__TAPPS_SETTINGS__),
// `bar` the bar from another state (window.__TAPPS_BAR__: Customize's row above it, a panel open).
async function shot(name, fixture, size, steps, path = '/', settings = null, bar = null) {
  if (only.length && !only.some((part) => name.includes(part))) return;
  const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: name.startsWith('panel-fit') ? 1 : 2 });
  const page = await ctx.newPage();
  if (name.startsWith('panel-fit')) {
    // Exercise both branches of the shell stub on either host.
    await page.addInitScript(os => Object.defineProperty(navigator, 'platform', { value: os }),
      name.endsWith('windows') ? 'Win32' : 'MacIntel');
  }
  if (path === '/?view=sideboard') await page.addInitScript(plan => {
    window.__TAPPS_SIDEBOARD__ = { id: 'example', plan, scale: 100, palette: 'standard', highContrast: false };
  }, payloads[fixture].sideboard_plan);
  if (name.includes('bookmark')) await page.addInitScript(() => {
    window.__TAPPS_BOOKMARK_RESULT__ = {created:true, bookmark:{id:42,turn:5}};
  });
  if (settings) await page.addInitScript((value) => { window.__TAPPS_SETTINGS__ = value; }, settings);
  if (bar) await page.addInitScript((value) => { window.__TAPPS_BAR__ = value; }, bar);
  page.on('pageerror', (e) => console.log('PAGE ERROR', name, e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', name, m.text()); });
  await page.route('https://api.scryfall.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: cardSvg }));
  await page.route('**/api/overlay', (route) => fixture === 'offline' ? route.abort() : route.fulfill({ status: 200, contentType: 'application/json', headers: { ETag: '"1"' }, body: JSON.stringify(payloads[fixture]) }));
  await page.goto(`http://127.0.0.1:5199${path}`);
  await page.waitForTimeout(400);
  if (steps) await steps(page);
  await page.waitForTimeout(250);
  if (['panel-flood-screw', 'rail-screw', 'bar-long-name'].includes(name)) {
    const status = page.locator('.fm-screw .fm-status, .v.zone-screw').first();
    const color = await status.evaluate(el => getComputedStyle(el).color);
    if (color !== 'rgb(245, 160, 82)') throw new Error(`${name}: unexpected Mana screw color ${color}`);
  }
  if (settings?.showBookmarkIcon === false && await page.locator('.live-bookmark-button').count()) {
    throw new Error(`${name}: bookmark button still present`);
  }
  if (name.startsWith('rail-') || name.startsWith('opp-rail')) {
    const rail = await page.locator('.rail').evaluate(el => [el.scrollHeight, el.clientHeight]);
    if (rail[0] > rail[1] + 1) throw new Error(`${name}: rail overflows ${rail}`);
  }
  if (name === 'minimal-all-pills' || name === 'minimal-long-name') {
    const sizes = await page.locator('.minimal .bar-name, .minimal .bar-pill .v, .minimal .bar-pill .v *')
      .evaluateAll(nodes => nodes.map(el => getComputedStyle(el).fontSize));
    if (!sizes.length || sizes.some(size => size !== '22px')) {
      throw new Error(`${name}: inconsistent Minimal text sizes: ${sizes.join(', ')}`);
    }
  }
  if (bar?.attached?.top) {
    const row = await page.locator('.bar-shell .bar').boundingBox();
    if (!row || row.y !== 0) throw new Error(`${name}: bar should touch the top edge`);
    if (name.includes('customize')) {
      const tray = await page.locator('.bar-tray').boundingBox();
      if (!tray || tray.y < row.height) throw new Error(`${name}: Customize should open below the bar`);
    }
  }
  if (name.includes('customize')) {
    const fits = await page.locator('.bar-shell.customizing').evaluate((shell) => {
      const controls = [...shell.querySelectorAll('.bar-edit, .bar-tray-btn')];
      const bounds = shell.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= innerHeight && bounds.left >= 0 && bounds.right <= innerWidth
        && controls.every((control) => {
          const box = control.getBoundingClientRect();
          // Equal 42px controls on different rows round a few millionths
          // apart after a fractional transform. Check both sizes.
          return control.offsetHeight === 42
            && Math.abs(box.height - controls[0].getBoundingClientRect().height) < 0.01
            && [...control.querySelectorAll('.k, .v, .bar-edit-name')].every((part) => {
              const rect = part.getBoundingClientRect();
              return rect.top >= box.top + 4 && rect.bottom <= box.bottom - 4;
            });
        });
    });
    if (!fits) throw new Error(`${name}: clipped or uneven Customize controls`);
  }
  if (name === 'panel-op100' || name === 'rail-flyout-contrast') {
    const color = await page.locator('.rail, .panel').first().evaluate(el => getComputedStyle(el).backgroundColor);
    if (color !== 'rgb(24, 28, 34)') throw new Error(`${name}: expected solid background, got ${color}`);
  }
  if (name.includes('hover')) {
    const fits = await page.locator('.hover').evaluate((tip) => {
      const box = tip.getBoundingClientRect();
      const image = tip.querySelector('.card-img');
      return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth
        && image.offsetHeight > 0 && getComputedStyle(image).objectFit === 'contain'
        && tip.lastElementChild.getBoundingClientRect().bottom <= box.bottom;
    });
    if (!fits) throw new Error(`${name}: clipped hover card`);
    if (name.startsWith('opp-') && !(await page.locator('.hover > img:only-child').count())) {
      throw new Error(`${name}: expected just the card image`);
    }
  }
  if (['bar-game', 'bar-open', 'bar-reordered', 'bar-nobg'].includes(name)) {
    const flat = await page.locator('.bar').evaluate((row) => {
      const items = [...row.querySelectorAll(':scope > [data-item]')];
      return items.every((item, index) => {
        const css = getComputedStyle(item);
        if ((css.backgroundImage !== 'none') !== (index > 0)) return false;
        if (!item.matches('.bar-btn')) return true;
        const eye = item.querySelector('svg');
        return css.borderWidth === '0px' && css.backgroundColor === 'rgba(0, 0, 0, 0)'
          && getComputedStyle(eye).stroke === getComputedStyle(row).color
          && eye.querySelectorAll('path').length === (item.getAttribute('aria-pressed') === 'true' ? 1 : 2);
      });
    });
    if (!flat) throw new Error(`${name}: unexpected panel button or divider`);
  }
  if (name === 'bar-open' || name === 'minimal-open') {
    const row = await page.locator('.bar').evaluate((el) => [el.offsetHeight, getComputedStyle(el.querySelector('.bar-btn')).fontSize]);
    if (row[0] !== 52 || row[1] !== '22px') throw new Error(`${name}: unexpected bar dimensions ${row}`);
  }
  if (name.endsWith('-name-limit')) {
    const fits = await page.locator('.bar-gear').evaluate((gear) => gear.getBoundingClientRect().right <= innerWidth);
    if (!fits) throw new Error(`${name}: long name pushed settings off screen`);
  }
  if (name.endsWith('-long-name') || name === 'bar-open' || name === 'minimal-open') {
    const button = page.locator('.bar-btn.opp');
    const fits = await button.evaluate((el) => {
      const label = el.querySelector('.bar-name');
      const style = getComputedStyle(el);
      return label.scrollWidth <= label.clientWidth && getComputedStyle(label).textDecorationLine === 'none'
        && style.boxShadow === 'none' && el.closest('.bar').getBoundingClientRect().right <= innerWidth;
    });
    if (!fits) throw new Error(`${name}: clipped or highlighted deck name`);
  }
  if (path === '/?view=sideboard') {
    const popup = page.locator('.sb-popup');
    if (await popup.evaluate(el => el.scrollWidth > el.clientWidth || [...el.querySelectorAll('.sb-body, .sb-grip')].some(child => child.scrollWidth > child.clientWidth))) {
      throw new Error(`${name}: clipped sideboard`);
    }
    await popup.screenshot({ path: `shots/${name}.png`, omitBackground: true });
  } else {
    await page.screenshot({ path: `shots/${name}.png`, omitBackground: false });
  }
  const h = await page.evaluate(() => { const bs = document.querySelector('.bar-shell'); if (bs) { const row = bs.querySelector('.bar'); return { bar: `${bs.offsetWidth}x${bs.offsetHeight}`, row: row.offsetHeight, overflow: Array.from(bs.querySelectorAll('*')).filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && !el.classList.contains('bar-name')).length }; } const r = document.querySelector('.opp-rail'); if (r) { const kids = Array.from(r.children); const cs = getComputedStyle(r); return { oppRailNatural: kids.reduce((s, k) => s + k.offsetHeight, 0) + parseFloat(cs.rowGap || cs.gap || 0) * (kids.length - 1) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) }; } const op = document.querySelector('.panel.opp'); if (op) { let t = 0; for (const c of op.children) t += c.classList.contains('list') ? (c.querySelector('.list-body')?.offsetHeight ?? 0) : c.offsetHeight; return { oppNatural: t }; } const p = document.querySelector('.panel'); const l = p?.querySelector('.list'); const b = p?.querySelector('.list-body'); return p ? { panel: p.offsetHeight, list: l?.clientHeight, rows: b?.offsetHeight, natural: b ? p.offsetHeight - l.clientHeight + b.offsetHeight : null } : null; });
  console.log(name, JSON.stringify(h));
  await ctx.close();
}
const board = async (page) => { await page.addStyleTag({ content: 'body{background:radial-gradient(900px 500px at 60% 40%, #4d6a8a 0%, #2d4a6a 45%, #6b3a2a 100%) !important}' }); };
const openPanel = async (page) => { await page.click('button[aria-label="Open the deck panel"]'); await page.mouse.move(400, 400); await page.waitForTimeout(100); };
await shot('rail-game', 'game', { width: 58, height: 305 });
await shot('rail-screw', 'screw', { width: 58, height: 350 }, null, '/', { railOrder: ['turn', 'land', 'library', 'flood'], palette: 'colorblind', highContrast: true });
const markMoment = async page => {
  await page.getByRole('button', { name: 'Bookmark this moment' }).click();
  await page.getByRole('status', { name: 'Turn 5 bookmarked' }).waitFor();
  const undo = await page.getByRole('button', { name: 'Undo' }).boundingBox();
  const toast = await page.locator('.live-bookmark-toast').boundingBox();
  if (!undo || !toast || undo.x < 0 || undo.y < 0 || undo.x + undo.width > toast.x + toast.width ||
    undo.y + undo.height > toast.y + toast.height) throw new Error('Bookmark Undo is clipped');
};
await shot('rail-bookmark', 'game', { width: 58, height: 305 }, markMoment);
await shot('panel-bookmark', 'game', { width: 583, height: 800 }, async page => {
  await openPanel(page);
  await markMoment(page);
});
await shot('rail-offline', 'offline', { width: 58, height: 305 });
await shot('rail-warn', 'game', { width: 58, height: 305 }, async (page) => { await page.evaluate(() => { const b = document.querySelector('.rail .bar'); b.className = 'bar warn'; b.firstElementChild.style.width = '45%'; document.querySelector('.rail .v.lib b').textContent = '27'; }); });
await shot('rail-low', 'game', { width: 58, height: 305 }, async (page) => { await page.evaluate(() => { const b = document.querySelector('.rail .bar'); b.className = 'bar low'; b.firstElementChild.style.width = '18%'; document.querySelector('.rail .v.lib b').textContent = '11'; }); });
await shot('panel-rail-rank', 'game', { width: 583, height: 740 }, openPanel, '/', { sessionRecord: 'off' });
await shot('panel-game', 'game', { width: 583, height: 560 }, openPanel);
async function checkPanelFit(page, windows) {
  await openPanel(page);
  await page.evaluate(() => document.fonts.ready);
  const list = page.locator('.panel .list');
  await list.evaluate((el, windows) => {
    const name = el.querySelector('.row .nm');
    const inter = [...document.fonts].some(face =>
      face.family.includes('Tapps Panel') && face.weight === '600' && face.status === 'loaded');
    if (!windows) {
      if (inter || getComputedStyle(el.querySelector('.mana img')).width !== '10px') {
        throw new Error('Windows panel styling applied to macOS');
      }
      return;
    }
    if (!inter || !getComputedStyle(name).fontFamily.includes('Tapps Panel')) throw new Error('Missing offline card font');
    const icon = el.querySelector('.mana img');
    const number = el.querySelector('.mana .gen');
    if (!icon?.naturalWidth || !number || parseFloat(getComputedStyle(number).fontSize) < 10.5 ||
        parseFloat(getComputedStyle(name).fontSize) !== 14.5) {
      throw new Error('Missing mana or undersized Windows card text');
    }
    for (const pip of [icon, number]) {
      const box = pip.getBoundingClientRect();
      const row = pip.closest('.row').getBoundingClientRect();
      // At the default size, 13px symbols leave just over four pixels above the divider.
      if (box.height < 11 || box.height >= 12 || row.bottom - box.bottom < 4) {
        throw new Error('Crowded or undersized Windows mana at default scale');
      }
    }
  }, windows);
  if (windows) await page.locator('.panel').evaluate(panel => {
    const deck = panel.querySelector('.head .deck b');
    const fontSize = el => parseFloat(getComputedStyle(el).fontSize);
    const cardSize = fontSize(panel.querySelector('.row .nm'));
    if (fontSize(deck) < cardSize) throw new Error('Deck title smaller than a card name');
    for (const selector of ['.head .turn', '.odd small', '.tools', '.ss-tag', '.fm-numbers', '.fm-scale']) {
      if (fontSize(panel.querySelector(selector)) < cardSize * 0.75) {
        throw new Error(`Windows label too small: ${selector}`);
      }
    }
    const turn = panel.querySelector('.head .turn').getBoundingClientRect();
    const controls = panel.querySelector('.head .ctl').getBoundingClientRect();
    const matchup = panel.querySelector('.head .deck > span').getBoundingClientRect();
    if (turn.top < controls.bottom || turn.left < matchup.right || deck.getBoundingClientRect().right > controls.left) {
      throw new Error('Overlapping Windows header');
    }
    const name = deck.querySelector('.deck-name');
    const original = name.textContent;
    name.textContent = original.repeat(10);
    const colors = deck.querySelector('.pips').getBoundingClientRect();
    if (colors.right > deck.getBoundingClientRect().right + 0.5 || colors.left < name.getBoundingClientRect().right) {
      throw new Error('Long deck name obscures mana colors');
    }
    name.textContent = original;
  });
  const height = await list.evaluate(el => {
    const panel = el.closest('.panel');
    const scale = parseFloat(getComputedStyle(panel).getPropertyValue('--scale'));
    // Use the room the list has to spare when it fits to find the first
    // whole window height that should fit all rows, including padding.
    const extra = el.getBoundingClientRect().bottom - el.firstElementChild.getBoundingClientRect().bottom;
    return Math.ceil(innerHeight - extra + parseFloat(getComputedStyle(el).paddingBottom) * scale);
  });
  await page.setViewportSize({ width: 496, height });
  if (await list.evaluate(el => el.scrollHeight > el.clientHeight)) throw new Error('Unnecessary deck scrollbar');
  // Move only the vertical clip away from the glyphs. Removing overflow
  // entirely changes antialiasing on the leftmost pixel of the first letter.
  const label = page.getByText('Emberheart Challenger', { exact: true });
  const body = label.locator('..');
  const regular = await body.screenshot();
  await label.evaluate(el => { el.style.paddingBlock = '6px'; el.style.marginBlock = '-6px'; });
  if (!regular.equals(await body.screenshot())) throw new Error('Clipped descender in Emberheart Challenger');
  await label.evaluate(el => { el.style.removeProperty('padding-block'); el.style.removeProperty('margin-block'); });
  await page.setViewportSize({ width: 496, height: height - 40 });
  if (await list.evaluate(el => el.scrollHeight <= el.clientHeight)) throw new Error('Long deck cannot scroll');
  await page.setViewportSize({ width: 496, height });
}
for (const os of ['macos', 'windows']) {
  await shot(`panel-fit-${os}`, 'game', { width: 496, height: 850 },
    page => checkPanelFit(page, os === 'windows'), '/', { dock: 'left' });
}
await shot('panel-hover', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.hover('.list-body .row:nth-of-type(4)'); });
await shot('panel-sideboard', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.click('.land-row'); await page.click('.side-row'); await page.mouse.move(10, 10); });
await shot('panel-left-hover', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('[aria-label="Dock"] button:has-text("Left")'); await page.click('button[aria-label="Close settings"]'); await page.hover('.list-body .row:nth-of-type(4)'); });
await shot('panel-flyout', 'game', { width: 583, height: 700 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); });
// Settings beside the rail: the window lends the rail a gutter (58 + 338 wide).
await shot('rail-editor-opponent', 'game', { width: 396, height: 1000 }, async (page) => {
  await page.click('.rail .gear');
  await page.click('.rail-editor summary');
  await page.click('.rail-editor .seg button:last-child');
});
await shot('rail-editor', 'game', { width: 396, height: 1000 }, async (page) => {
  await page.click('.rail .gear');
  await page.click('.rail-editor summary');
  const turn = page.locator('[data-stat="turn"]');
  await turn.dragTo(page.locator('[data-stat="library"]'));
  if (await page.locator('.rail .cell .k').first().textContent() !== 'Land') throw new Error('Rail drag failed');
  await page.click('[data-stat="today"]');
  await page.click('[data-stat="rank"]');
  await page.click('[data-stat="flood"]');
});
await shot('rail-flyout-contrast', 'game', { width: 396, height: 800 }, async (page) => {
  await page.click('.rail .gear');
}, '/', { highContrast: true, opacity: 0 });
await shot('rail-flyout', 'game', { width: 396, height: 700 }, async (page) => { await page.click('.rail button[aria-label="Overlay settings"]'); });
await shot('rail-flyout-left', 'game', { width: 396, height: 700 }, async (page) => { await page.click('.rail button[aria-label="Overlay settings"]'); await page.click('[aria-label="Dock"] button:has-text("Left")'); });
await shot('panel-brawl', 'brawl', { width: 583, height: 560 }, openPanel);
await shot('panel-final', 'final', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-unseen', 'unseen', { width: 583, height: 600 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-unseen-gap', 'gap', { width: 583, height: 600 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-idle', 'idle', { width: 583, height: 200 }, openPanel);
// Between the games of a Bo3: the plan in the library's place, and the last match's swaps without one.
await shot('panel-plan', 'plan', { width: 583, height: 520 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-plan-last', 'planLast', { width: 583, height: 480 }, async (page) => { await board(page); await openPanel(page); });
await shot('sideboard-history', 'planLast', { width: 464, height: 640 }, null, '/?view=sideboard');
await shot('sideboard-saved', 'plan', { width: 464, height: 640 }, null, '/?view=sideboard');
await shot('sideboard-ai', 'planAi', { width: 464, height: 740 }, null, '/?view=sideboard');
await shot('sideboard-mini', 'planLast', { width: 464, height: 640 }, async page => {
  await page.getByRole('button', { name: 'Minimize sideboard' }).click();
  await page.mouse.move(0, 0);
}, '/?view=sideboard');
await shot('panel-offline', 'offline', { width: 583, height: 200 }, openPanel);
await shot('rail-nobg', 'game', { width: 58, height: 305 }, board);
// The rail's own opacity slider: 0 leaves the rail bare while the panel keeps its default tint.
await shot('rail-op0', 'game', { width: 58, height: 305 }, async (page) => { await board(page); await page.evaluate(() => { const root = document.querySelector('.root'); root.classList.remove('has-bg'); root.classList.add('no-bg'); root.style.setProperty('--rail-alpha', '0'); }); });
await shot('panel-nobg', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-op100', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.evaluate(() => { const el = document.querySelector('input[aria-label="Expanded panel background opacity"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '100'); el.dispatchEvent(new Event('input', { bubbles: true })); }); await page.click('button[aria-label="Close settings"]'); });
await shot('panel-op20', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.evaluate(() => { const el = document.querySelector('input[aria-label="Expanded panel background opacity"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '20'); el.dispatchEvent(new Event('input', { bubbles: true })); }); await page.click('button[aria-label="Close settings"]'); });
await shot('panel-nobg-flyout', 'game', { width: 583, height: 560 }, async (page) => { await board(page); await openPanel(page); await page.click('button[aria-label="Settings"]'); });
await shot('panel-scale150', 'game', { width: 845, height: 720 }, async (page) => {
  await board(page);
  await openPanel(page);
  await page.click('button[aria-label="Settings"]');
  const slider = page.getByRole('slider', { name: 'Scale, percent' });
  async function checkScale(percent, factor) {
    const actual = await slider.evaluate(el => [
      el.valueAsNumber, Number(getComputedStyle(el.closest('.root')).getPropertyValue('--scale')),
    ]);
    if (actual[0] !== percent || actual[1] !== factor) throw new Error(`Expected ${percent}% at ${factor}, got ${actual}`);
  }
  await checkScale(118, 1);
  await slider.press('ArrowRight');
  await checkScale(120, 1.02);
  await page.getByRole('button', { name: 'Reset scale to 100%' }).click();
  await checkScale(100, 0.85);
  await slider.evaluate(el => {
    el.value = '150';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await checkScale(150, 0.85);
  await slider.dispatchEvent('change');
  await checkScale(150, 1.28);
  await page.click('button[aria-label="Close settings"]');
}, '/', { scale: 100 });
await shot('panel-all-lands', 'game', { width: 583, height: 640 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('text=Every land'); await page.click('button[aria-label="Close settings"]'); });
// Today's record footer: the Full style (the record widget's layout), and between games.
// The page cannot resize this viewport the way the overlay window follows its list, so these
// use each state's natural height (the `natural` value logged below): nothing scrolls, as in the app.
await shot('panel-today-split', 'game', { width: 583, height: 736 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('[aria-label="Today\'s record"] button:has-text("Full")'); await page.click('button[aria-label="Close settings"]'); });
await shot('panel-today-split-nobg', 'game', { width: 583, height: 736 }, async (page) => { await board(page); await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('[aria-label="Today\'s record"] button:has-text("Full")'); await page.click('button[aria-label="Close settings"]'); });
await shot('panel-today-nobg', 'game', { width: 583, height: 704 }, async (page) => { await board(page); await openPanel(page); });
await shot('panel-today-compact', 'game', { width: 583, height: 602 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('[aria-label="Density"] button:has-text("Compact")'); await page.click('button[aria-label="Close settings"]'); });
// The flood meter (Settings → Bottom of the panel → Flood meter): above today's record by default, below it, and in Mana screw.
await shot('panel-flood-below', 'game', { width: 583, height: 760 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); await page.click('[aria-label="Flood meter"] button:has-text("Below")'); await page.click('[aria-label="Today\'s record"] button:has-text("Full")'); await page.click('button[aria-label="Close settings"]'); });
await shot('panel-flood-screw', 'screw', { width: 583, height: 760 }, async (page) => { await board(page); await openPanel(page); });
// The opponent window (?view=opponent): its rail on the right edge (beside a
// left-docked deck panel), and its panel with the gutter on the board side.
const OPP = '/?view=opponent';
const openOpp = async (page) => { await page.click('button[aria-label="Open the opponent panel"]'); await page.mouse.move(10, 10); await page.waitForTimeout(100); };
await shot('opp-rail-all', 'game', { width: 58, height: 354 }, null, OPP,
  { opponentRailOrder: ['oppLands', 'oppLibrary', 'oppHand', 'oppGrave', 'oppMana'] });
await shot('opp-rail', 'game', { width: 58, height: 309 }, null, OPP);
await shot('opp-rail-empty', 'oppEmpty', { width: 58, height: 309 }, null, OPP);
await shot('opp-rail-brawl', 'oppBrawl', { width: 58, height: 309 }, board, OPP);
payloads.oppHistory = {
  ...payloads.game,
  state: { ...payloads.game.state, format_label: 'Standard Best-of-3 (Ranked)' },
  opponent: { ...payloads.game.opponent, opponent_history: [
    { game: 1, cards: [
      payloads.game.opponent.seen[0],
      { name: 'Island', type: 'Land', mana_cost: null, mana_value: 0, count: 0 },
      { name: 'Negate', type: 'Instant', mana_cost: '{1}{U}', mana_value: 2, count: 0 },
    ] },
    { game: 2, cards: payloads.game.opponent.seen.slice(1, 4) },
  ] },
};
payloads.oppNextGame = {
  ...payloads.oppHistory,
  state: { ...payloads.oppHistory.state, turn_number: 1 },
  opponent: {
    ...payloads.oppEmpty.opponent, colors: 'BR', opponent_history: payloads.oppHistory.opponent.opponent_history,
    deck: { label: 'Rakdos Midrange', source: 'match', matched_cards: null },
  },
};
await shot('opp-next-game', 'oppNextGame', { width: 583, height: 310 }, openOpp, OPP);
async function opponentHistory(page) {
  await board(page);
  await openOpp(page);
  await page.click('.opp-games button:nth-child(2)');
  await page.mouse.move(10, 10);
  const heights = await page.locator('.land-row, .revealed-row').evaluateAll(rows =>
    rows.map(row => row.getBoundingClientRect().height));
  // The first row after a heading has no 1px divider.
  if (heights.length !== 3 || Math.max(...heights) - Math.min(...heights) > 1) {
    throw new Error(`Uneven opponent land and reveal rows: ${heights}`);
  }
}
await shot('opp-history', 'oppHistory', { width: 583, height: 470 }, opponentHistory, OPP);
await shot('opp-history-compact', 'oppHistory', { width: 583, height: 470 }, opponentHistory, OPP, { density: 'compact' });
await shot('opp-panel', 'game', { width: 583, height: 400 }, async (page) => { await board(page); await openOpp(page); }, OPP);
await shot('opp-panel-hover', 'game', { width: 583, height: 393 }, async (page) => { await board(page); await openOpp(page); await page.hover('.list-body .row:nth-of-type(3)'); }, OPP);
// Short lists make the window shorter than a full-sized card. Resize with the tooltip open too.
for (const scale of [100, 150]) {
  const width = Math.round(583 * scale / 100);
  await shot(`opp-panel-hover-short-${scale}`, 'game', { width, height: 800 }, async (page) => {
    await board(page);
    await openOpp(page);
    await page.hover('.list-body .row:nth-of-type(3)');
    await page.setViewportSize({ width, height: Math.round(324 * scale / 100) });
  }, OPP, { scale });
}
await shot('opp-panel-colors', 'oppColors', { width: 583, height: 220 }, async (page) => { await board(page); await openOpp(page); }, OPP);
await shot('opp-panel-empty', 'oppEmpty', { width: 583, height: 200 }, async (page) => { await board(page); await openOpp(page); }, OPP);
await shot('opp-panel-brawl', 'oppBrawl', { width: 583, height: 240 }, async (page) => { await board(page); await openOpp(page); }, OPP);
// Opponent only (Settings → Panels): the opponent panel carries the ⚙, and the deck window is empty until the settings open in it.
await shot('opp-only-panel', 'game', { width: 583, height: 400 }, async (page) => { await board(page); await openOpp(page); }, OPP, { deckPanel: false });
await shot('opp-only-deck-window', 'game', { width: 396, height: 305 }, board, '/', { deckPanel: false });
await shot('opp-only-settings', 'game', { width: 396, height: 760 }, async (page) => { await board(page); await page.evaluate(() => window.dispatchEvent(new CustomEvent('tapps:overlay-open-settings'))); }, '/', { deckPanel: false });
await shot('opp-panel-nobg', 'game', { width: 583, height: 400 }, async (page) => { await board(page); await openOpp(page); await page.evaluate(() => { const root = document.querySelector('.root'); root.classList.remove('has-bg'); root.classList.add('no-bg'); }); }, OPP);
await shot('panel-flyout-opponent', 'game', { width: 583, height: 760 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); });
// The bar (?view=bar; the tracker's Settings → In-game overlay → When minimized): one floating strip in
// place of both rails. The window is exactly its content; these viewports leave room around it.
const BAR = '/?view=bar';
const noIcon = { showBookmarkIcon: false };
await shot('rail-no-icon', 'game', { width: 58, height: 269 }, null, '/', noIcon);
await shot('opp-rail-no-icon', 'game', { width: 58, height: 273 }, null, OPP, noIcon);
await shot('panel-no-icon', 'game', { width: 583, height: 560 }, openPanel, '/', noIcon);
await shot('opp-panel-no-icon', 'game', { width: 583, height: 400 }, openOpp, OPP, noIcon);
for (const minimized of ['bar', 'minimal']) {
  await shot(`${minimized}-no-icon`, 'game', { width: 800, height: 54 }, board, BAR, { minimized, ...noIcon });
}
await shot('bar-bookmark', 'game', { width: 1100, height: 54 }, markMoment, BAR, { minimized: 'bar' });
await shot('minimal-bookmark', 'game', { width: 1100, height: 54 }, markMoment, BAR, { minimized: 'minimal' });
const barOn = (extra = {}) => ({ minimized: 'bar', ...extra });
const everyPill = ['deck', 'opponent', 'land', 'library', 'today', 'turn', 'flood', 'oppLands', 'rank'];
const customize = async (page) => { await page.click('button[aria-label="Customize the bar"]'); await page.mouse.move(5, 90); };
await shot('bar-game', 'game', { width: 800, height: 54 }, null, BAR, barOn());
await shot('bar-game-board', 'game', { width: 800, height: 54 }, board, BAR, barOn());
await shot('bar-open', 'game', { width: 800, height: 54 }, board, BAR, barOn(), { deckOpen: true, opponentOpen: true });
await shot('bar-reordered', 'game', { width: 800, height: 54 }, board, BAR, barOn({ barOrder: ['land', 'opponent', 'library', 'deck', 'today'] }), { opponentOpen: true });
await shot('bar-idle', 'idle', { width: 740, height: 54 }, board, BAR, barOn());
await shot('bar-bare', 'barBare', { width: 740, height: 54 }, board, BAR, barOn());
await shot('bar-offline', 'offline', { width: 740, height: 54 }, board, BAR, barOn());
await shot('bar-all-pills', 'game', { width: 1366, height: 54 }, board, BAR, barOn({ barOrder: everyPill }));
await shot('bar-long-name', 'barLong', { width: 1920, height: 54 }, board, BAR, barOn({ barOrder: everyPill }));
await shot('bar-opponent-off', 'game', { width: 740, height: 54 }, board, BAR, barOn({ opponentPanel: false }));
await shot('bar-deck-off', 'game', { width: 740, height: 54 }, board, BAR, barOn({ deckPanel: false }));
await shot('bar-nobg', 'game', { width: 800, height: 54 }, board, BAR, barOn({ railOpacity: 0 }));
await shot('bar-nobg-all', 'barLong', { width: 1920, height: 54 }, board, BAR, barOn({ railOpacity: 0, barOrder: everyPill }));
await shot('bar-colorblind-contrast', 'game', { width: 1366, height: 54 }, board, BAR, barOn({ palette: 'colorblind', highContrast: true, barOrder: everyPill }));
await shot('bar-scale150', 'game', { width: 1200, height: 100 }, board, BAR, barOn({ scale: 150 }));
await shot('bar-customize', 'game', { width: 820, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, barOn());
await shot('bar-customize-above', 'game', { width: 820, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, barOn(), { trayAbove: true });
await shot('bar-customize-idle', 'idle', { width: 820, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, barOn());
await shot('bar-customize-all', 'game', { width: 1100, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, barOn({ barOrder: everyPill }));
await shot('bar-customize-nobg', 'game', { width: 820, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, barOn({ railOpacity: 0 }));
// A pill held mid-drag over the Hidden row.
await shot('bar-customize-drag', 'game', { width: 820, height: 120 }, async (page) => { await board(page); await customize(page); const box = await page.locator('.bar [data-item="land"]').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x - 60, box.y + 10, { steps: 4 }); }, BAR, barOn());
// Bar style in the deck window: folded it draws nothing, and the settings open in it.
await shot('bar-deck-window-settings', 'game', { width: 396, height: 800 }, async (page) => { await board(page); await page.evaluate(() => window.dispatchEvent(new CustomEvent('tapps:overlay-open-settings'))); }, '/', barOn());
// The minimal bar (the third "When minimized" choice): the same bar as one black-and-white line, 52 px tall.
const minimalOn = (extra = {}) => ({ minimized: 'minimal', ...extra });
await shot('minimal-game', 'game', { width: 900, height: 58 }, null, BAR, minimalOn());
await shot('minimal-game-board', 'game', { width: 900, height: 58 }, board, BAR, minimalOn());
await shot('minimal-open', 'game', { width: 900, height: 58 }, board, BAR, minimalOn(), { deckOpen: true, opponentOpen: true });
await shot('minimal-idle', 'idle', { width: 900, height: 58 }, board, BAR, minimalOn());
await shot('minimal-bare', 'barBare', { width: 900, height: 58 }, board, BAR, minimalOn());
await shot('minimal-offline', 'offline', { width: 900, height: 58 }, board, BAR, minimalOn());
await shot('minimal-all-pills', 'game', { width: 1366, height: 58 }, board, BAR, minimalOn({ barOrder: everyPill }));
await shot('minimal-long-name', 'barLong', { width: 1920, height: 58 }, board, BAR, minimalOn({ barOrder: everyPill }));
await shot('minimal-opponent-off', 'game', { width: 900, height: 58 }, board, BAR, minimalOn({ opponentPanel: false }));
await shot('minimal-nobg', 'game', { width: 900, height: 58 }, board, BAR, minimalOn({ minimalOpacity: 0 }));
await shot('minimal-nobg-all', 'barLong', { width: 1920, height: 58 }, board, BAR, minimalOn({ minimalOpacity: 0, barOrder: everyPill }));
await shot('minimal-colorblind-contrast', 'game', { width: 1366, height: 58 }, board, BAR, minimalOn({ palette: 'colorblind', highContrast: true, railOpacity: 30, barOrder: everyPill }));
await shot('minimal-scale150', 'game', { width: 1366, height: 86 }, board, BAR, minimalOn({ scale: 150 }));
await shot('minimal-customize', 'game', { width: 1100, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, minimalOn());
await shot('minimal-customize-above', 'game', { width: 1100, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, minimalOn(), { trayAbove: true });
await shot('minimal-customize-hidden', 'game', { width: 1366, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, minimalOn({ barOrder: ['deck', 'opponent'] }));
await shot('minimal-customize-all', 'game', { width: 1200, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, minimalOn({ barOrder: everyPill }));
await shot('minimal-customize-nobg', 'game', { width: 1100, height: 120 }, async (page) => { await board(page); await customize(page); }, BAR, minimalOn({ minimalOpacity: 0 }));
await shot('minimal-customize-drag', 'game', { width: 1100, height: 120 }, async (page) => { await board(page); await customize(page); const box = await page.locator('.bar [data-item="land"]').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x - 60, box.y + 6, { steps: 4 }); }, BAR, minimalOn());
for (const [style, on] of [['bar', barOn], ['minimal', minimalOn]]) {
  await shot(`${style}-large-customize`, 'game', { width: 1366, height: 240 },
    customize, BAR, on({ scale: 170 }));
  await shot(`${style}-large-name-limit`, 'barLong', { width: 1366, height: 110 },
    board, BAR, on({ scale: 200, barOrder: everyPill }));
  await shot(`${style}-default-long-name`, 'barLong', { width: 1366, height: 54 }, board, BAR, on());
  await shot(`${style}-name-limit`, 'barLong', { width: 1366, height: 54 }, board, BAR, on({ scale: 100, barOrder: everyPill }));
}
// Either bar attached to a screen edge (dock::bar_frame; the shell says which edges in BarInfo.attached).
// The viewport stands for a piece of the screen here: the page is pinned to the edges named, as the window would be.
const attached = (sides) => ({ attached: { top: false, bottom: false, left: false, right: false, ...sides } });
const pinned = (css, more) => async (page) => { await board(page); await page.addStyleTag({ content: `#root{position:fixed;height:auto;${css}}` }); if (more) await more(page); };
for (const [style, on] of [['bar', barOn], ['minimal', minimalOn]]) {
  await shot(`${style}-at-bottom`, 'game', { width: 980, height: 110 }, pinned('left:90px;right:0;bottom:0'), BAR, on(), attached({ bottom: true }));
  await shot(`${style}-at-top`, 'game', { width: 980, height: 110 }, pinned('left:90px;right:0;top:0'), BAR, on(), attached({ top: true }));
  await shot(`${style}-at-corner`, 'game', { width: 980, height: 110 }, pinned('left:0;right:0;bottom:0'), BAR, on(), attached({ bottom: true, left: true }));
  await shot(`${style}-at-corner-right`, 'game', { width: 980, height: 110 }, pinned('left:0;right:0;top:0'), BAR, on(), attached({ top: true, right: true }));
  await shot(`${style}-at-left`, 'game', { width: 980, height: 110 }, pinned('left:0;right:0;top:36px'), BAR, on(), attached({ left: true }));
  // Customize on an edge: the second row on the inner side, the bar's own row still on the edge.
  await shot(`${style}-at-bottom-customize`, 'game', { width: 1000, height: 130 }, pinned('left:0;right:0;bottom:0', customize), BAR, on(), { ...attached({ bottom: true, left: true }), trayAbove: true });
  await shot(`${style}-at-top-right-customize`, 'game', { width: 1000, height: 130 }, pinned('left:0;right:0;top:0', customize), BAR, on(), attached({ top: true, right: true }));
}
// The Deck tracker list (⚙ → Deck list → Deck tracker): the Stream Kit deck widget at the panel's width.
const trackerOn = (extra = {}) => ({ panelStyle: 'tracker', ...extra });
await shot('tracker-game', 'game', { width: 583, height: 420 }, openPanel, '/', trackerOn());
await shot('tracker-board-hover', 'game', { width: 583, height: 520 }, async (page) => { await board(page); await openPanel(page); await page.hover('.dt-row:nth-of-type(4)'); }, '/', trackerOn());
await shot('tracker-nobg', 'game', { width: 583, height: 420 }, async (page) => { await board(page); await openPanel(page); }, '/', trackerOn({ opacity: 0 }));
await shot('tracker-all-lands-compact', 'game', { width: 583, height: 420 }, openPanel, '/', trackerOn({ lands: 'all', density: 'compact' }));
await shot('tracker-final', 'final', { width: 583, height: 420 }, async (page) => { await board(page); await openPanel(page); }, '/', trackerOn());
await shot('tracker-unseen', 'unseen', { width: 583, height: 460 }, async (page) => { await board(page); await openPanel(page); }, '/', trackerOn());
await shot('tracker-brawl', 'brawl', { width: 583, height: 420 }, openPanel, '/', trackerOn({ dock: 'right' }));
await shot('tracker-colorblind-contrast', 'game', { width: 583, height: 420 }, openPanel, '/', trackerOn({ palette: 'colorblind', highContrast: true }));
await shot('tracker-plan', 'plan', { width: 583, height: 520 }, async (page) => { await board(page); await openPanel(page); }, '/', trackerOn());
await shot('tracker-idle', 'idle', { width: 583, height: 200 }, openPanel, '/', trackerOn());
await shot('tracker-flyout', 'game', { width: 583, height: 800 }, async (page) => { await openPanel(page); await page.click('button[aria-label="Settings"]'); }, '/', trackerOn());
await browser.close();
server.close();
