// #20 S6: gradT (top-dark gradient) mirrors grad.
// Core tables, preview/output pixel match + inversion, over/opacity parity,
// save/spec/MCP roundtrip, undo, JA/EN, screenshots.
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
const core = await import(pathToFileURL(path.join(root, 'src/core.mjs')).href);
const { TONES, TONE_GROUPS } = core;
const out = process.env.KOMA_TONE_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-tone-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// ---- A. core tables (Node) ----
{
  check(TONES.some((t) => t[0] === 'gradT'), 'TONES has gradT');
  check(TONES.length === 18, 'TONES count 18', String(TONES.length));
  const base = TONE_GROUPS.find((g) => g[0] === '地色');
  check(!!base && base[1].join(',').includes('grad,gradT'), 'gradT next to grad in base group', base && base[1].join(','));
  check(TONES.find((t) => t[0] === 'gradT')[1] === 'グラデ（上が濃い）', 'gradT label');
  check(TONES.some((t) => t[0] === 'gradT'), 'gradT passes TONES.some validation');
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

  // ---- B. chip placement + labels (mirror the real flow: select a panel) ----
  await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); showTab('sel');
  });
  const chip = await page.evaluate(() => {
    const el = document.querySelector('.tone[data-bg="gradT"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const prev = el.previousElementSibling;
    return { label: el.textContent, visible: r.width > 0, prevBg: prev && prev.dataset.bg };
  });
  check(!!chip && chip.visible && chip.prevBg === 'grad', 'gradT chip next to grad', JSON.stringify(chip));
  // preview pixels inverted vs grad (canvas readback, same renderer)
  const prev = await page.evaluate(() => {
    const shot = (kind) => {
      const c = tonePreview(kind);
      const x = c.getContext('2d');
      const top = x.getImageData(10, 4, 60, 4).data;
      const bot = x.getImageData(10, 36, 60, 4).data;
      const mean = (d) => { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i]; return s / (d.length / 4); };
      return { top: mean(top), bot: mean(bot) };
    };
    return { grad: shot('grad'), gradT: shot('gradT') };
  });
  check(prev.grad.top > prev.grad.bot && prev.gradT.top < prev.gradT.bot, 'preview inverted',
    `grad ${prev.grad.top.toFixed(0)}/${prev.grad.bot.toFixed(0)} gradT ${prev.gradT.top.toFixed(0)}/${prev.gradT.bot.toFixed(0)}`);

  // ---- C. setPanel validation + save/load roundtrip ----
  const C = await page.evaluate(async () => {
    const o = {};
    const pid = state.panels[0].id;
    o.ok = (await KomaAPI.call('setPanel', { panelId: pid, bg: 'gradT' })).ok;
    o.bad = (await KomaAPI.call('setPanel', { panelId: pid, bg: 'nope' })).error.code;
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'none' });
    const r = await KomaAPI.call('project', { action: 'load', data });
    const st = await KomaAPI.call('state', { detail: true });
    o.round = { ok: r.ok, bg: st.panels[0].bg };
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    o.specBg = spec.pages[0].panels[0].layers;
    return o;
  });
  check(C.ok, 'setPanel accepts gradT');
  check(C.bad === 'BAD_TONE', 'unknown tone still rejected', C.bad);
  check(C.round.ok && C.round.bg === 'gradT', 'save/load keeps gradT');
  check(C.specBg.some((L) => L.kind === 'tone' && L.tone === 'gradT'), 'spec layers carry gradT');

  // ---- D. export pixels: inversion, over parity, opacity ----
  const grab = async (name, layers, extra = {}) => {
    await page.evaluate(async ({ ls, ex }) => {
      const st = await KomaAPI.call('state', { detail: true });
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layers: ls, ...ex });
    }, { ls: layers, ex: extra });
    const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
    const f = path.join(out, name);
    fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
    return f;
  };
  // solid red data URL built in-page (shared by the grabs below)
  const redUrl = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 8, 8);
    return c.toDataURL('image/png');
  });
  const bandRows = async (f) => {
    const g = await page.evaluate(() => {
      const poly = panelShape(0);
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    });
    return execFileSync('python3', ['-c', String.raw`
from PIL import Image
import json, sys
im = Image.open(sys.argv[1]).convert('L')
g = json.loads(sys.argv[2])
px = im.load()
def mean(y0, y1):
    s = n = 0
    for y in range(int(y0), int(y1)):
        for x in range(int(g['x0']), int(g['x1'])):
            s += px[x, y]; n += 1
    return s / max(n, 1)
h = g['y1'] - g['y0']
print(json.dumps({ 'top': mean(g['y0'], g['y0'] + h * 0.2), 'bot': mean(g['y1'] - h * 0.2, g['y1']) }))
`, f, JSON.stringify(g)], { encoding: 'utf8' });
  };
  const fT = await grab('gradT.png', [{ kind: 'tone', tone: 'gradT' }]);
  const fG = await grab('grad.png', [{ kind: 'tone', tone: 'grad' }]);
  const rT = JSON.parse(await bandRows(fT));
  const rG = JSON.parse(await bandRows(fG));
  check(rT.top < rT.bot - 10, 'gradT top dark, bottom light', JSON.stringify(rT));
  check(rG.top > rG.bot + 10, 'grad top light, bottom dark (control)', JSON.stringify(rG));
  // over parity: same direction relation over a red image
  const fTo = await grab('gradT-over.png', [
    { kind: 'image', src: redUrl }, { kind: 'tone', tone: 'gradT' }], { bgFront: true });
  const rTo = JSON.parse(await bandRows(fTo));
  check(rTo.top < rTo.bot, 'gradT over keeps dark-top direction', JSON.stringify(rTo));
  // opacity parity with grad
  const fO1 = await grab('gradT-op.png', [{ kind: 'tone', tone: 'gradT', opacity: 50 }]);
  const pxEq = (a, b) => execFileSync('python3', ['-c',
    `from PIL import Image
print(open(${JSON.stringify(a)},'rb').read() != open(${JSON.stringify(b)},'rb').read())`], { encoding: 'utf8' }).trim();
  check(pxEq(fT, fO1) === 'True', 'opacity changes gradT rendering');
  for (const f of [fT, fG, fTo, fO1]) fs.rmSync(f);

  // ---- E. chip click + undo, EN, narrow, MCP ----
  await page.evaluate(() => showTab('sel'));
  const E = await page.evaluate(async () => {
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: 'gray' });
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const u0 = undoStack.length;
    const chipEl = document.querySelector('.tone[data-bg="gradT"]');
    chipEl.click();
    await new Promise((r) => setTimeout(r, 300));
    const st = await KomaAPI.call('state', { detail: true });
    const bg = st.panels[0].bg;
    const pushed = undoStack.length - u0;
    await KomaAPI.call('undo');
    const back = (await KomaAPI.call('state', { detail: true })).panels[0].bg;
    return { bg, pushed, net: undoStack.length - u0, back };
  });
  check(E.bg === 'gradT' && E.pushed === 1 && E.net === 0, 'chip sets gradT with one undo');
  check(E.back === 'gray', 'undo restores previous tone', E.back);
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabel = await page.evaluate(() => {
    const el = document.querySelector('.tone[data-bg="gradT"] span');
    return el ? el.textContent : null;
  });
  check(enLabel === 'Gradient (dark top)', 'EN tone label', enLabel);
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  await page.evaluate(async () => {
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: 'gradT' });
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); showTab('sel');
    document.getElementById('bg-chips').scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'tone-wide.png') });
  console.log('PASS screenshot tone-wide', path.join(out, 'tone-wide.png'));
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(async () => {
      await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: 'gradT' });
      state.sel = { kind: 'panel', i: 0 }; syncInspector(); showTab('sel');
      document.getElementById('bg-chips').scrollIntoView({ block: 'center' });
    });
    await narrow.waitForTimeout(300);
    const nv = await narrow.evaluate(() => {
      const el = document.querySelector('.tone[data-bg="gradT"]');
      const r = el ? el.getBoundingClientRect() : { width: 0 };
      return r.width > 0;
    });
    check(nv, 'narrow shows gradT chip');
    await narrow.screenshot({ path: path.join(out, 'tone-narrow.png') });
    console.log('PASS screenshot tone-narrow', path.join(out, 'tone-narrow.png'));
  } finally { await narrow.close(); }
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'tone-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const j = (r) => JSON.parse(r.content[0].text);
    const st = j(await client.callTool({ name: 'state', arguments: {} }));
    const pid = st.panels[0].id;
    const ok = j(await client.callTool({ name: 'setPanel', arguments: { panelId: pid, bg: 'gradT' } }));
    check(ok.ok === true, 'MCP setPanel accepts gradT');
    const st2 = j(await client.callTool({ name: 'state', arguments: {} }));
    check(st2.panels[0].bg === 'gradT', 'MCP state shows gradT');
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_TONE_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Tone gradT: ${failures} failures`); process.exitCode = failures ? 1 : 0;
