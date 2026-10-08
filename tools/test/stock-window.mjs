// #33 Stage B: stock management window (separate non-modal list).
// Core origin/filter/usage units, window open/follow/place/delete/export,
// undo discipline, old-format compat, JA/EN, narrow screens.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { assetOrigin, filterStockAssets, stockUsage, normalizeAsset,
  STOCK_MAX_COUNT, STOCK_MAX_CHARS } = core;
const out = process.env.KOMA_STOCK_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-stockwin-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// ---- A. core units (Node, no browser) ----
{
  check(assetOrigin({ origin: 'hand' }) === 'hand', 'origin hand passes');
  check(assetOrigin({ origin: 'ai' }) === 'ai', 'origin ai passes');
  check(assetOrigin({ origin: 'upload' }) === 'upload', 'origin upload passes');
  check(assetOrigin({}) === 'unknown', 'missing origin is unknown');
  check(assetOrigin({ origin: 'future-x' }) === 'unknown', 'future origin is harmless unknown');
  check(assetOrigin({ origin: 42 }) === 'unknown', 'non-string origin is unknown');
  const list = [
    { id: 'a', at: 30, origin: 'hand' }, { id: 'b', at: 10, origin: 'ai' },
    { id: 'c', at: 20 }, { id: 'd', at: 40, origin: 'upload' },
  ];
  check(filterStockAssets(list, { order: 'new', origin: 'all' }).map((x) => x.id).join('') === 'dacb',
    'new-first order');
  check(filterStockAssets(list, { order: 'old', origin: 'all' }).map((x) => x.id).join('') === 'bcad',
    'old-first order');
  check(filterStockAssets(list, { order: 'new', origin: 'hand' }).map((x) => x.id).join('') === 'a',
    'origin filter hand');
  check(filterStockAssets(list, { order: 'new', origin: 'unknown' }).map((x) => x.id).join('') === 'c',
    'origin filter unknown');
  const u = stockUsage([{ bytes: 100 }, { bytes: 300 }]);
  check(u.count === 2 && u.bytes === 400, 'usage counts', JSON.stringify({ n: u.count, b: u.bytes }));
  check(Math.abs(u.countRate - 2 / STOCK_MAX_COUNT) < 1e-9 && Math.abs(u.bytesRate - 400 / STOCK_MAX_CHARS) < 1e-9,
    'usage rates use stock limits');
  check(normalizeAsset({ src: 'data:image/png;base64,xx', origin: 'hand' }).origin === 'hand',
    'normalize keeps origin');
  check(normalizeAsset({ src: 'data:image/png;base64,xx' }).origin === '', 'normalize defaults missing origin');
  check(normalizeAsset({ src: 'data:image/png;base64,xx', origin: 7 }).origin === '', 'normalize drops non-string origin');
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // seed: hand (paint) + upload (add) + ai (spec roundtrip keeps origin)
  const seed = await page.evaluate(async () => {
    const o = {};
    const p = await KomaAPI.call('assets', { action: 'paint', requestId: 'sw-hand',
      image: { w: 32, h: 32 }, ops: [{ tool: 'pen', points: [[2, 2]], color: '#ff0000', widthPx: 6 }] });
    const tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
    const r = await KomaAPI.call('assets', { action: 'add', src: tiny, prompt: 'up' });
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    spec.assets.push({ id: 'seed-ai', src: tiny, prompt: 'ai art', at: 3, w: 8, h: 8,
                       bytes: tiny.length, fmt: 'png', ext: 'png', origin: 'ai' });
    await KomaAPI.call('applySpec', spec);
    const list = await KomaAPI.call('assets', { action: 'list' });
    o.origins = Object.fromEntries(list.assets.map((a) => [a.id, a.origin]));
    o.doc = typeof list.doc === 'string';
    o.fp = list.assets.every((a) => /^asset:[^:]+:[0-9a-f]{8}$/.test(a.fp || ''));
    return o;
  });
  check(seed.origins && Object.values(seed.origins).sort().join(',') === 'ai,hand,upload',
    'origins stamped per inflow', JSON.stringify(seed.origins));
  check(seed.doc && seed.fp, 'list exposes doc and fingerprints');

  // ---- B. open/close/sort/filter change nothing ----
  for (const mode of ['hand', 'ai']) {
    await page.evaluate(async (m) => {
      await KomaAPI.call('project', { action: 'ui', mode: m });
      showTab('asset');
    }, mode);
    const vis = await page.evaluate(() => {
      const r = document.getElementById('stock-manage').getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    check(vis, `manage entry visible in ${mode} mode`);
  }
  const stable = await page.evaluate(async () => {
    const s1 = JSON.stringify(await KomaAPI.call('state', { detail: true }));
    const u1 = undoStack.length;
    document.getElementById('stock-manage').click();
    document.getElementById('stockwin-sort').value = 'old';
    document.getElementById('stockwin-sort').dispatchEvent(new Event('change'));
    document.getElementById('stockwin-filter').value = 'hand';
    document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
    document.getElementById('stockwin-filter').value = 'all';
    document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
    document.getElementById('stockwin-close').click();
    const s2 = JSON.stringify(await KomaAPI.call('state', { detail: true }));
    return { same: s1 === s2, undoSame: undoStack.length === u1,
             wasOpen: !document.getElementById('stock-window').hidden };
  });
  check(!stable.wasOpen && stable.same && stable.undoSame, 'open/sort/filter/close change no work or undo');

  // ---- C. sort and filter show the right rows ----
  await page.click('#stock-manage');
  const rows = await page.evaluate(async () => {
    const ids = (sel) => [...document.querySelectorAll('#stockwin-grid .stock .ops button[data-act="use"]')]
      .map((b) => b.dataset.id);
    document.getElementById('stockwin-sort').value = 'new';
    document.getElementById('stockwin-sort').dispatchEvent(new Event('change'));
    const newest = ids();
    document.getElementById('stockwin-sort').value = 'old';
    document.getElementById('stockwin-sort').dispatchEvent(new Event('change'));
    const oldest = ids();
    const counts = {};
    for (const f of ['all', 'hand', 'ai', 'upload', 'unknown']) {
      document.getElementById('stockwin-filter').value = f;
      document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
      counts[f] = document.querySelectorAll('#stockwin-grid .stock').length;
    }
    document.getElementById('stockwin-filter').value = 'all';
    document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
    const use = document.getElementById('stockwin-use').textContent;
    return { newest, oldest, counts, use };
  });
  check(rows.newest.length === 3 && rows.oldest.length === 3 &&
        rows.newest[0] === rows.oldest[rows.oldest.length - 1] &&
        rows.newest[rows.newest.length - 1] === rows.oldest[0],
    'new/old orders mirror each other', JSON.stringify({ n: rows.newest, o: rows.oldest }));
  check(rows.counts.all === 3 && rows.counts.hand === 1 && rows.counts.ai === 1 &&
        rows.counts.upload === 1 && rows.counts.unknown === 0,
    'origin filters match inflow kinds', JSON.stringify(rows.counts));
  check(/3件/.test(rows.use) && /上限30件/.test(rows.use) && /%/.test(rows.use),
    'usage bar shows counts, limits and rates', rows.use);

  // ---- D. follow: additions while open appear ----
  await page.evaluate(async () => {
    await KomaAPI.call('assets', { action: 'paint', requestId: 'sw-follow',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] });
  });
  await page.waitForFunction(() => document.querySelectorAll('#stockwin-grid .stock').length === 4, null, { timeout: 5000 }).catch(() => {});
  const followed = await page.evaluate(() => document.querySelectorAll('#stockwin-grid .stock').length);
  check(followed === 4, 'window follows additions while open', `n=${followed}`);

  // ---- E. place via window, then delete with confirm + undo ----
  const placeNoSel = await page.evaluate(async () => {
    state.sel = null;
    const btn = [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .find((b) => b.dataset.act === 'use');
    btn.click();
    await new Promise((r) => setTimeout(r, 300));
    return document.getElementById('stockwin-msg').textContent;
  });
  check(/コマ/.test(placeNoSel), 'place without panel warns instead', placeNoSel);
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; });
  const pid = await page.evaluate(() => state.panels[0].id);
  const uP = await page.evaluate(() => undoStack.length);
  await page.evaluate(() => {
    [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .find((b) => b.dataset.act === 'use').click();
  });
  await page.waitForFunction((id) => {
    const p = state.panels.find((x) => x.id === id);
    return p && p.layers.some((L) => L.kind === 'image');
  }, pid, { timeout: 15000 });
  const placed = await page.evaluate((id) => ({
    has: state.panels.find((x) => x.id === id).layers.some((L) => L.kind === 'image'),
    undo: undoStack.length,
  }), pid);
  check(placed.has && placed.undo === uP + 1, 'window place uses setPanel path with one undo');
  // two-step delete confirm
  const target = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .filter((b) => b.dataset.act === 'del');
    return btns[btns.length - 1].dataset.id;
  });
  const del1 = await page.evaluate((id) => {
    const u0 = undoStack.length, n0 = state.assets.length;
    const btn = [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .find((b) => b.dataset.act === 'del' && b.dataset.id === id);
    btn.click();
    return { armed: btn.textContent, gone: !state.assets.some((x) => x.id === id),
             undo: undoStack.length - u0, assets: state.assets.length - n0 };
  }, target);
  check(/本当に/.test(del1.armed) && !del1.gone && del1.undo === 0 && del1.assets === 0,
    'first delete click only arms', JSON.stringify({ armed: del1.armed, gone: del1.gone }));
  const uD = await page.evaluate(() => undoStack.length);
  await page.evaluate((id) => {
    [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .find((b) => b.dataset.act === 'del' && b.dataset.id === id).click();
  }, target);
  await page.waitForFunction((id) => !state.assets.some((x) => x.id === id), target, { timeout: 5000 });
  const del2 = await page.evaluate((id) => ({ undo: undoStack.length, back1: state.assets.length }), target);
  check(del2.undo === uD + 1, 'confirmed delete costs one undo');
  await page.evaluate(async () => { await KomaAPI.call('undo'); });
  const back = await page.evaluate((id) => state.assets.some((x) => x.id === id), target);
  check(back, 'undo restores window-deleted asset');

  // ---- F. export via window download ----
  const dlBtn = await page.evaluate(() => {
    const b = [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
      .find((x) => x.dataset.act === 'dl');
    return b ? b.dataset.id : null;
  });
  check(!!dlBtn, 'window rows offer export');
  if (dlBtn) {
    const dl = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.evaluate(() => {
        [...document.querySelectorAll('#stockwin-grid .stock .ops button')]
          .find((x) => x.dataset.act === 'dl').click();
      }),
    ]).then(([d]) => d).catch(() => null);
    check(!!dl && /stock-.*\.png/.test(dl ? dl.suggestedFilename() : ''), 'window export downloads PNG',
      dl ? dl.suggestedFilename() : 'no download');
    if (dl) await dl.delete();
  }

  // ---- G. eviction notice mirrored in the window ----
  const tiny = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
  await page.evaluate(async (src) => {
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const base = spec.assets.map((a, i) => ({ ...a, id: 'fill-' + i }));
    while (base.length < 30) base.push({ id: 'fill-x' + base.length, src, prompt: '', at: base.length });
    await KomaAPI.call('applySpec', { ...spec, assets: base });
  }, tiny);
  const filled = await page.evaluate(() => state.assets.length);
  check(filled === 30, 'stock filled to 30 for eviction', `n=${filled}`);
  await page.evaluate(async () => {
    await KomaAPI.call('assets', { action: 'paint', requestId: 'sw-evict',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[0, 0]], color: '#123456', widthPx: 2 }] });
  });
  await page.waitForFunction(() => /古い1件/.test(document.getElementById('stockwin-msg').textContent), null, { timeout: 5000 }).catch(() => {});
  const evictMsg = await page.evaluate(() => document.getElementById('stockwin-msg').textContent);
  check(/古い1件/.test(evictMsg), 'window mirrors eviction notice', evictMsg);
  await page.evaluate(async () => { await KomaAPI.call('undo'); });

  // ---- H. old-format work without origin ----
  const H = await page.evaluate(async () => {
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    const d = JSON.parse(data);
    d.assets.forEach((a) => { delete a.origin; });
    const u0 = undoStack.length;
    const r = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(d) });
    const list = await KomaAPI.call('assets', { action: 'list' });
    document.getElementById('stockwin-filter').value = 'unknown';
    document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
    const shown = document.querySelectorAll('#stockwin-grid .stock').length;
    const meta = document.querySelector('#stockwin-grid .stock .meta').textContent;
    document.getElementById('stockwin-filter').value = 'all';
    document.getElementById('stockwin-filter').dispatchEvent(new Event('change'));
    return { ok: r.ok, origins: [...new Set(list.assets.map((a) => a.origin))],
             shown, total: list.assets.length, meta, undo: undoStack.length - u0 };
  });
  check(H.ok && H.origins.length === 1 && H.origins[0] === '', 'old data loads with blank origin', JSON.stringify(H.origins));
  check(H.shown === H.total && H.total > 0 && /不明/.test(H.meta), 'blank origins display as unknown', `${H.shown}/${H.total} ${H.meta.slice(-40)}`);
  check(H.undo === 1, 'old-format load costs only its own undo');

  await page.screenshot({ path: path.join(out, 'stockwin-wide.png') });
  console.log('PASS screenshot stockwin-wide', path.join(out, 'stockwin-wide.png'));

  // ---- I. EN labels + narrow screen ----
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => ({
    entry: document.getElementById('stock-manage').textContent,
    title: document.querySelector('#stock-window .stockwin-head strong').textContent,
    close: document.getElementById('stockwin-close').textContent,
  }));
  check(enLabels.entry === 'Manage assets' && enLabels.title === 'Manage assets' && enLabels.close === 'Close',
    'EN window chrome', JSON.stringify(enLabels));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  // main stays interactive while the window is open (no backdrop swallowing)
  // Phase 7: 左右入れ替えは手動モードの部品（AIモードでは出さない）
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'hand' }); });
  const swap0 = await page.evaluate(() => document.querySelector('main').classList.contains('swap'));
  await page.click('#btn-swap');
  const swap1 = await page.evaluate(() => document.querySelector('main').classList.contains('swap'));
  check(swap1 !== swap0, 'main stays clickable with window open');
  await page.click('#btn-swap');
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(async () => {
      await KomaAPI.call('assets', { action: 'paint', requestId: 'sw-narrow',
        image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }] });
      showTab('asset');
    });
    await narrow.click('#stock-manage');
    const nv = await narrow.evaluate(() => {
      const w = document.getElementById('stock-window').getBoundingClientRect();
      const save = [...document.querySelectorAll('#stockwin-grid .stock .ops button')];
      const inView = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.x >= 0 && r.x + r.width <= 360;
      };
      return { open: w.width > 0 && w.x >= 0 && w.x + w.width <= 360, rows: save.length,
               btnsInView: save.every(inView) };
    });
    check(nv.open && nv.rows === 3 && nv.btnsInView, 'narrow window fits with usable buttons', JSON.stringify(nv));
    await narrow.screenshot({ path: path.join(out, 'stockwin-narrow.png') });
    console.log('PASS screenshot stockwin-narrow', path.join(out, 'stockwin-narrow.png'));
  } finally { await narrow.close(); }

  // ---- J. MCP list carries origin/doc/fp ----
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'stockwin-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const j = (r) => JSON.parse(r.content[0].text);
    await client.callTool({ name: 'assets', arguments: { action: 'paint', requestId: 'sw-mcp',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#00ff00', widthPx: 3 }] } });
    const list = j(await client.callTool({ name: 'assets', arguments: { action: 'list' } }));
    check(typeof list.doc === 'string' && list.assets.length === 1 && list.assets[0].origin === 'hand' &&
          /^asset:[^:]+:[0-9a-f]{8}$/.test(list.assets[0].fp || ''),
      'MCP list exposes origin/doc/fp', JSON.stringify({ doc: !!list.doc, origin: list.assets[0] && list.assets[0].origin }));
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_STOCK_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Stock window: ${failures} failures`); process.exitCode = failures ? 1 : 0;
