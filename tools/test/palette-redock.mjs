/** Issue #130: free palettes can return to their own side dock. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const chrome = [process.env.KOMA_CHROMIUM, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', chromium.executablePath()]
  .filter(Boolean).find(file => fs.existsSync(file));
if (!chrome) { console.log('SKIP Chromium is unavailable'); process.exit(0); }
let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + detail}`);
  if (!ok) failures++;
};
const browser = await chromium.launch({ executablePath: chrome });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, route => route.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);

  const state = () => page.evaluate(() => {
    const layer = document.getElementById('pal-layer');
    const tone = document.getElementById('pal-tone');
    return { free:layer.classList.contains('free'), side:layer.parentElement.id,
      button:getComputedStyle(layer.querySelector('.pal-dock')).display,
      saved:JSON.parse(localStorage.getItem('koma-ui') || '{}'),
      toneFree:tone.classList.contains('free'),
      undo:undoStack.length, work:snapshot() };
  });
  const drag = async (from, to) => {
    const b = await page.locator(from).boundingBox();
    if (!b) throw new Error(`${from} is not visible`);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  };
  await page.locator('#win-menu-btn').click();
  await page.locator('#win-free').check();
  const original = await state();
  await page.locator('#pal-layer .grip').scrollIntoViewIfNeeded();
  await drag('#pal-layer .grip', { x: 590, y: 250 });
  const floated = await state();
  check(floated.free && floated.button !== 'none' && floated.saved.pal?.['pal-layer']?.free === true,
    'dragging a palette out exposes its individual return button', JSON.stringify(floated.saved.pal?.['pal-layer']));

  // A second free palette and a named layout must remain unchanged when only one returns.
  const other = await page.evaluate(() => {
    UIPREF.pal['pal-tone'] = { free:true, x:1020, y:300, w:260, h:230 };
    saveUI(); applyPalPrefs();
    saveLayout('別の配置');
    return JSON.stringify({ tone:UIPREF.pal['pal-tone'], layouts:UIPREF.layouts });
  });
  await page.locator('#pal-layer .pal-dock').click();
  const returned = await state();
  const otherAfter = await page.evaluate(() => JSON.stringify({ tone:UIPREF.pal['pal-tone'], layouts:UIPREF.layouts }));
  check(!returned.free && returned.side === 'dock-right' && returned.button === 'none',
    'individual button returns the palette to the right dock', JSON.stringify(returned));
  check(otherAfter === other && returned.toneFree,
    'other floating palette and saved layout stay unchanged');
  check(returned.work === original.work && returned.undo === original.undo,
    'returning a palette leaves artwork and Undo untouched');

  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  const reloaded = await state();
  check(!reloaded.free && reloaded.side === 'dock-right' && reloaded.toneFree,
    'only the returned palette stays docked after reload');

  await page.locator('#pal-layer .grip').scrollIntoViewIfNeeded();
  await drag('#pal-layer .grip', { x: 575, y: 230 });
  const dock = await page.locator('#dock-right').boundingBox();
  await drag('#pal-layer .grip', { x:dock.x + dock.width / 2, y:dock.y + 95 });
  const dropped = await state();
  check(!dropped.free && dropped.side === 'dock-right' && dropped.toneFree,
    'dropping a free palette onto its original dock returns only that palette');

  const bad = await page.evaluate(async () => {
    const before=JSON.stringify(UIPREF.pal), undo=undoStack.length;
    const response=await KomaAPI.call('project',{action:'ui',paletteId:'no-such-palette',dock:true});
    return { code:response.error?.code, same:before===JSON.stringify(UIPREF.pal), undo:undoStack.length===undo };
  });
  check(bad.code === 'BAD_PALETTE' && bad.same && bad.undo,
    'unknown palette is rejected without changing preferences or Undo', JSON.stringify(bad));

  // #158：制作モードをなくしたので、素材ストックの居場所は左の「素材」の組だけ。ネーム列を開いていても同じ
  const stock = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'ui',names:true});
    UIPREF.pal['pal-stock']={ free:true, x:600, y:200 }; saveUI(); applyPalPrefs();
    const back=await KomaAPI.call('project',{action:'ui',paletteId:'pal-stock',dock:true});
    await KomaAPI.call('project',{action:'ui',names:false});
    return { back:back.palette, after:document.getElementById('pal-stock').parentElement.id };
  });
  check(stock.back?.docked && stock.back.side === 'left' && stock.after === 'dock-left',
    'asset stock returns to the left column (also while the storyboard column is open)', JSON.stringify(stock));
  await page.evaluate(() => setLang('en'));
  check(await page.locator('#pal-layer .pal-dock').getAttribute('aria-label') === 'Return to the side menu',
    'return control has an English accessible name');
  check(errors.length === 0, 'browser reports no page errors', errors.join('; '));
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
