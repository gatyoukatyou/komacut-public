// #20 items 3+4: right-click removes the hit image layer; "background only"
// removes tone layers + the bottom image layer. Shared op-layer paths.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { layerDrawRect, pointInRectRot } = core;
const out = process.env.KOMA_LAYER_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-layer-remove-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// ---- A. core hit-math units (Node) ----
{
  const r = layerDrawRect(0, 0, 100, 100, { sx: 10, sy: 0, scale: 100, rot: 0 }, 50, 50);
  check(r.cx === 60 && r.cy === 50 && r.w === 100 && r.h === 100, 'cover rect math', JSON.stringify(r));
  const r2 = layerDrawRect(0, 0, 100, 200, { scale: 50 }, 50, 50);
  check(r2.w === 100 && r2.h === 100, 'cover rect math matches drawLayerImage');
  check(pointInRectRot(60, 50, r) && !pointInRectRot(111, 50, r), 'axis hit/miss');
  check(pointInRectRot(5, 1, { cx: 0, cy: 0, w: 10, h: 2, rot: 45 }) === false, 'rotated corner misses');
  check(pointInRectRot(0, 0, { cx: 0, cy: 0, w: 10, h: 10, rot: 45 }), 'rotated center hits');
  check(pointInRectRot(5, 0, { cx: 0, cy: 0, w: 10, h: 10, rot: 45 }), 'rotated edge hits');
  check(!pointInRectRot(8, 0, { cx: 0, cy: 0, w: 10, h: 10, rot: 45 }), 'rotated outside misses');
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // paper -> screen mapping (inverse of ptFromEvent) + panel bboxes
  const setup2img = await page.evaluate(async () => {
    const mk = (color) => {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 8, 8);
      return c.toDataURL('image/png');
    };
    const red = mk('#ff0000'), blue = mk('#0000ff');
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    // bottom red full-cover + top blue half-size centered
    const r = await KomaAPI.call('setPanel', { panelId: pid, layers: [
      { kind: 'image', src: red },
      { kind: 'image', src: blue, scale: 50 },
    ] });
    const s2 = await KomaAPI.call('state', { detail: true });
    const layers = s2.panels[0].layers.filter((L) => L.kind === 'image');
    return { pid, ok: r.ok, ids: layers.map((L) => L.id), red, blue };
  });
  check(setup2img.ok && setup2img.ids.length === 2, 'two image layers placed', JSON.stringify(setup2img.ids));
  const toScreen = await page.evaluate(() => {
    const r = canvas.getBoundingClientRect();
    const t = -VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const k = VIEW.k || 1;
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, co, si, k, W: PW(), H: PH() };
  });
  const scr = (px, py) => {
    const ax = (px - toScreen.W / 2) * toScreen.k, ay = (py - toScreen.H / 2) * toScreen.k;
    return [toScreen.cx + ax * toScreen.co + ay * toScreen.si,
            toScreen.cy + (-ax * toScreen.si + ay * toScreen.co)];
  };
  const box0 = await page.evaluate(() => {
    const poly = panelShape(0);
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  });
  const cx = (box0.x0 + box0.x1) / 2, cy = (box0.y0 + box0.y1) / 2;
  const corner = [box0.x0 + (box0.x1 - box0.x0) * 0.12, (box0.y0 + box0.y1) / 2];

  // ---- B. right-click opens the context menu; "remove image" removes the hit layer ----
  const u0 = await page.evaluate(() => undoStack.length);
  const n0 = await page.evaluate(() => stockBytes(state.assets));
  const [rcx, rcy] = scr(cx, cy);
  await page.mouse.click(rcx, rcy, { button: 'right' });
  const menuOpen = await page.evaluate(() => {
    const m = document.getElementById('ctx-menu');
    const acts = [...m.querySelectorAll('button')].map(b => b.dataset.act);
    return { open: m && !m.hidden, acts, selected: state.sel && state.sel.kind === 'panel' && state.sel.i === 0 };
  });
  check(menuOpen.open && menuOpen.acts.join(',') === 'delete,erase,front,back,vis,bgdel,select',
        'right-click opens the context menu (no immediate delete)', JSON.stringify(menuOpen.acts));
  check(menuOpen.selected, 'right-click selects the clicked panel');
  await page.evaluate(() => document.querySelector('#ctx-menu [data-act="delete"]').click());
  await page.waitForFunction((ids) => !state.panels[0].layers.some((L) => L.id === ids[1]), setup2img.ids, { timeout: 5000 });
  const B = await page.evaluate((ids) => ({
    topGone: !state.panels[0].layers.some((L) => L.id === ids[1]),
    bottomKept: state.panels[0].layers.some((L) => L.id === ids[0]),
    undo: undoStack.length, assets: stockBytes(state.assets),
    menuClosed: document.getElementById('ctx-menu').hidden,
  }), setup2img.ids);
  check(B.topGone && B.bottomKept, 'menu "remove image" removes the hit layer only');
  check(B.menuClosed, 'menu closes after running an item');
  check(B.undo === u0 + 1, 'one undo for the menu removal');
  check(B.assets === n0, 'stock untouched by removal');
  // corner hits only the full-cover bottom layer
  const [qcx, qcy] = scr(...corner);
  await page.mouse.click(qcx, qcy, { button: 'right' });
  await page.waitForFunction(() => { const m = document.getElementById('ctx-menu'); return m && !m.hidden; }, null, { timeout: 5000 });
  await page.evaluate(() => document.querySelector('#ctx-menu [data-act="delete"]').click());
  await page.waitForFunction((ids) => !state.panels[0].layers.some((L) => L.id === ids[0]), setup2img.ids, { timeout: 5000 });
  const B2 = await page.evaluate((ids) => ({ gone: !state.panels[0].layers.some((L) => L.id === ids[0]) }), setup2img.ids);
  check(B2.gone, 'corner menu "remove image" removes the only-hit layer');
  // undo restores order and ids
  await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); });
  const BU = await page.evaluate((ids) => ({
    both: ids.every((id) => state.panels[0].layers.some((L) => L.id === id)),
    order: state.panels[0].layers.filter((L) => L.kind === 'image').map((L) => L.id).join(',') === ids.join(','),
  }), setup2img.ids);
  check(BU.both && BU.order, 'undo restores ids and order');
  // balloon and outside clicks: no removal, no undo (selection follows the
  // pre-existing pointerdown path, which this change leaves untouched)
  const snapL = () => page.evaluate(() => JSON.stringify(state.panels.map((p) => p.layers)));
  const snapU = () => page.evaluate(() => undoStack.length);
  const snapN = () => page.evaluate(() => stockBytes(state.assets));
  const bl = await page.evaluate(async () => {
    const r = await KomaAPI.call('balloon', { action:'add', panelId: state.panels[0].id, type: 'bubble', text: 'X', clip: 'free' });
    return r.balloonId;
  });
  const NB = { layers: await snapL(), u: await snapU(), n: await snapN() };
  const bo = await page.evaluate((id) => {
    const o = state.objects.find((x) => x.id === id);
    return o ? [o.x + o.w / 2, o.y + o.h / 2] : null;
  }, bl);
  const [bcx, bcy] = scr(...bo);
  await page.mouse.click(bcx, bcy, { button: 'right' });
  await page.waitForTimeout(300);
  const NB2 = { same: (await snapL()) === NB.layers && (await snapU()) === NB.u && (await snapN()) === NB.n,
                menuHidden: await page.evaluate(() => document.getElementById('ctx-menu').hidden) };
  check(NB2.same && NB2.menuHidden, 'balloon right-click: no change, no menu');
  await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'delete', balloonId: id }); }, bl);
  const [ox, oy] = scr(5, 5);
  const NB3 = { layers: await snapL(), u: await snapU() };
  await page.mouse.click(ox, oy, { button: 'right' });
  await page.waitForTimeout(300);
  const NB4 = { same: (await snapL()) === NB3.layers && (await snapU()) === NB3.u,
                menuHidden: await page.evaluate(() => document.getElementById('ctx-menu').hidden) };
  check(NB4.same && NB4.menuHidden, 'outside-panel right-click: no change, no menu');

  // ---- C. existing button now uses the op path ----
  // (mirrors the real flow: selecting a panel syncs the inspector incl. button state)
  await page.evaluate(() => showTab('sel'));
  const C = await page.evaluate(async (ids) => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const u0 = undoStack.length;
    document.getElementById('btn-img-del').click();
    await new Promise((r) => setTimeout(r, 500));
    return { gone: !state.panels[0].layers.some((L) => L.id === ids[1]),
             kept: state.panels[0].layers.some((L) => L.id === ids[0]), undo: undoStack.length - u0 };
  }, setup2img.ids);
  check(C.gone && C.kept && C.undo === 1, 'button removes selected-or-top via op path');
  // empty panel: no junk undo, no change
  await page.evaluate(async (ids) => {
    for (const id of ids) await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'delete', layerId: id });
  }, setup2img.ids);
  const CE = await page.evaluate(async () => {
    const u0 = undoStack.length;
    const s0 = JSON.stringify(state.panels[0].layers);
    document.getElementById('btn-img-del').click();
    await new Promise((r) => setTimeout(r, 500));
    return { same: JSON.stringify(state.panels[0].layers) === s0, undo: undoStack.length - u0 };
  });
  check(CE.same && CE.undo === 0, 'button on imageless panel changes nothing');
  await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); });

  // ---- D. background-only button ----
  const D = await page.evaluate(async () => {
    const o = {};
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    const mk = (color) => {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 8, 8);
      return c.toDataURL('image/png');
    };
    await KomaAPI.call('setPanel', { panelId: pid, layers: [
      { kind: 'image', src: mk('#ff0000') },
      { kind: 'image', src: mk('#00ff00') },
      { kind: 'tone', tone: 'dotM' },
    ] });
    const bl = await KomaAPI.call('balloon', { action:'add', panelId: pid, type: 'bubble', text: '残る', clip: 'free' });
    const before = (await KomaAPI.call('state', { detail: true })).panels[0].layers;
    o.before = { tones: before.filter((L) => L.kind === 'tone').length,
                 imgs: before.filter((L) => L.kind === 'image').length, balloon: !!bl.balloonId };
    const u0 = undoStack.length, n0 = stockBytes(state.assets);
    showTab('sel');
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    document.getElementById('btn-bg-del').click();
    await new Promise((r) => setTimeout(r, 800));
    const after = (await KomaAPI.call('state', { detail: true })).panels[0];
    o.after = { tones: after.layers.filter((L) => L.kind === 'tone').length,
                imgs: after.layers.filter((L) => L.kind === 'image').length,
                undo: undoStack.length - u0, assets: stockBytes(state.assets) - n0,
                msg: document.getElementById('msg').textContent };
    o.balloonKept = (await KomaAPI.call('state', { detail: true })).balloons.some((x) => x.id === bl.balloonId);
    return o;
  });
  check(D.before.tones === 1 && D.before.imgs === 2 && D.before.balloon, 'bg fixture ready');
  check(D.after.tones === 0 && D.after.imgs === 1, 'bg-only removes tones + bottom image');
  check(D.after.undo === 1 && D.after.assets === 0, 'one undo, stock untouched');
  check(/トーン1層/.test(D.after.msg) && /背景画像1層/.test(D.after.msg) && /他の画像/.test(D.after.msg),
    'message tells what was removed', D.after.msg);
  check(D.balloonKept, 'balloon kept');
  // single image kept as one-piece
  const S1 = await page.evaluate(async () => {
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    const mk = () => {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = '#0000ff'; x.fillRect(0, 0, 8, 8);
      return c.toDataURL('image/png');
    };
    await KomaAPI.call('setPanel', { panelId: pid, layers: [{ kind: 'image', src: mk() }, { kind: 'tone', tone: 'gray' }] });
    const u0 = undoStack.length;
    document.getElementById('btn-bg-del').click();
    await new Promise((r) => setTimeout(r, 800));
    const after = (await KomaAPI.call('state', { detail: true })).panels[0];
    return { tones: after.layers.filter((L) => L.kind === 'tone').length,
             imgs: after.layers.filter((L) => L.kind === 'image').length,
             undo: undoStack.length - u0, msg: document.getElementById('msg').textContent };
  });
  check(S1.tones === 0 && S1.imgs === 1 && S1.undo === 1, 'single image kept, tones removed');
  check(/一枚絵/.test(S1.msg), 'one-piece notice shown', S1.msg);
  // nothing removable: no undo, message only
  const N1 = await page.evaluate(async () => {
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layers: [] });
    const u0 = undoStack.length;
    document.getElementById('btn-bg-del').click();
    await new Promise((r) => setTimeout(r, 500));
    return { undo: undoStack.length - u0, msg: document.getElementById('msg').textContent };
  });
  check(N1.undo === 0 && /外せる背景がありません/.test(N1.msg), 'empty background warns without undo');
  // op-layer equivalence: same removal declaratively (src via spec withImages,
  // the documented path for full layer data)
  const OP = await page.evaluate(async () => {
    const mk = (color) => {
      const c = document.createElement('canvas'); c.width = 8; c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 8, 8);
      return c.toDataURL('image/png');
    };
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, layers: [
      { kind: 'image', src: mk('#ff0000') }, { kind: 'image', src: mk('#00ff00') }, { kind: 'tone', tone: 'dotM' },
    ] });
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const cur = spec.pages[0].panels[0].layers;
    const keep = cur.filter((L) => !(L.kind === 'tone' || L.id === cur.find((x) => x.kind === 'image').id));
    const u0 = undoStack.length;
    const r = await KomaAPI.call('setPanel', { panelId: pid, layers: keep });
    const after = (await KomaAPI.call('state', { detail: true })).panels[0].layers;
    return { ok: r.ok, tones: after.filter((L) => L.kind === 'tone').length,
             imgs: after.filter((L) => L.kind === 'image').length, undo: undoStack.length - u0,
             idsKept: after.every((L) => keep.some((k) => k.id === L.id)) };
  });
  check(OP.ok && OP.tones === 0 && OP.imgs === 1 && OP.undo === 1 && OP.idsKept, 'declarative layers removal in one undo');

  // ---- E. export pixels after removals + i18n + narrow ----
  const png = await page.evaluate(async () => {
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layers: [
      { kind: 'image', src: (() => {
        const c = document.createElement('canvas'); c.width = 8; c.height = 8;
        const x = c.getContext('2d'); x.fillStyle = '#0000ff'; x.fillRect(0, 0, 8, 8);
        return c.toDataURL('image/png'); })() },
    ] });
    return (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  });
  const pf = path.join(out, 'placed.png');
  fs.writeFileSync(pf, Buffer.from(png.split(',')[1], 'base64'));
  const px = execFileSync('python3', ['-c',
    `from PIL import Image
im=Image.open(${JSON.stringify(pf)}).convert('RGB')
print(im.size)`], { encoding: 'utf8' }).trim();
  check(/^\(\d+, \d+\)$/.test(px), 'export after removals opens', px);
  await page.screenshot({ path: path.join(out, 'layer-wide.png') });
  console.log('PASS screenshot layer-wide', path.join(out, 'layer-wide.png'));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => ({
    bg: [...document.querySelectorAll('button')].find((b) => b.id === 'btn-bg-del').textContent,
    del: document.getElementById('btn-img-del').textContent,
  }));
  check(enLabels.bg === 'Remove background only' && enLabels.del === 'Remove image', 'EN labels', JSON.stringify(enLabels));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    // mirror the real flow: selecting a panel syncs the inspector (buttons live there)
    await narrow.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); });
    const nv = await narrow.evaluate(() => {
      const b = document.getElementById('btn-bg-del').getBoundingClientRect();
      const d = document.getElementById('btn-img-del').getBoundingClientRect();
      return b.width > 0 && d.width > 0;
    });
    check(nv, 'narrow shows both buttons');
    await narrow.screenshot({ path: path.join(out, 'layer-narrow.png') });
    console.log('PASS screenshot layer-narrow', path.join(out, 'layer-narrow.png'));
  } finally { await narrow.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_LAYER_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Layer remove: ${failures} failures`); process.exitCode = failures ? 1 : 0;
