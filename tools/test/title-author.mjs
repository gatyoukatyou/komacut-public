// #20改善1: author font/size independent + author on next line.
// Core units, API validation, GUI controls, two-line rendering (Pillow),
// paths (spec/undo/duplicate/old-data), EN, MCP, screenshots.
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
const { resolveAuthorFont, clampAuthorSize, titleBandHeight, titleBandLines,
  TITLE_BAND_RATIO, DEFAULT_AUTHOR_FONT, DEFAULT_AUTHOR_SIZE,
  MIN_TITLE_SIZE, MAX_TITLE_SIZE, PAGES } = core;
const out = process.env.KOMA_TITLE_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-title-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// ---- A. core units (Node) ----
{
  check(resolveAuthorFont('heavy') === 'heavy', 'resolve known author font');
  check(resolveAuthorFont('nope') === 'sans' && resolveAuthorFont(null) === 'sans', 'unknown author font falls back');
  check(clampAuthorSize(55) === 55 && clampAuthorSize(30) === 30 && clampAuthorSize(100) === 100, 'author size bounds kept');
  check(clampAuthorSize(29) === 30 && clampAuthorSize(101) === 100, 'author size rounded into range');
  check(clampAuthorSize('x') === 55, 'non-numeric author size falls back to 55');
  check(clampAuthorSize(null) === 30, 'null coerces like titleSize (spec path handles omission separately)');
  check(clampAuthorSize('70') === 70, 'numeric string coerced like titleSize');
  check(titleBandLines('t', 'a') === 2 && titleBandLines('t', '') === 1 && titleBandLines('', 'a') === 1 &&
        titleBandLines('', '') === 0 && titleBandLines('  ', ' ') === 0, 'band line counts');
  check(titleBandHeight(1920) === 115, 'single-arg band unchanged (compat)');
  const expect = { v: [115, 230], v45: [81, 162], sq: [65, 130], wide: [92, 184], blog: [96, 192] };
  let bandOk = true;
  const table = [];
  for (const [shape, H] of Object.entries({ v: 1920, v45: 1350, sq: 1080, wide: 1530, blog: 1600 })) {
    const one = titleBandHeight(H), two = titleBandHeight(H, 2);
    table.push(`${shape}:${one}->${two}`);
    if (one !== expect[shape][0] || two !== expect[shape][1]) bandOk = false;
  }
  check(bandOk, 'band heights old/new per shape', table.join(' '));
  console.log('PASS band table', table.join(' '));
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

  // ---- B. API validation ----
  const B = await page.evaluate(async () => {
    const o = {};
    const bad = async (args) => (await KomaAPI.call('setPage', args)).error.code;
    o.font = await bad({ authorFont: 'nope' });
    o.fontNum = await bad({ authorFont: 7 });
    o.size29 = await bad({ authorSize: 29 });
    o.size101 = await bad({ authorSize: 101 });
    o.sizeStr = await bad({ authorSize: '70' });
    o.sizeNaN = await bad({ authorSize: NaN });
    const u0 = undoStack.length;
    const s1 = JSON.stringify(await KomaAPI.call('state', { detail: true }));
    await KomaAPI.call('setPage', { authorFont: 'nope' });
    await KomaAPI.call('setPage', { titleSize: 101 });
    const sameWork = JSON.stringify(await KomaAPI.call('state', { detail: true })) === s1;
    // M-18: 拒否された setPage は undo を消費しない（作品も履歴も不変）
    o.unchanged = sameWork && undoStack.length === u0;
    const nul = await KomaAPI.call('setPage', { authorFont: null, authorSize: null });
    const s = await KomaAPI.call('state', { detail: true });
    o.nul = { ok: nul.ok, af: s.authorFont, as: s.authorSize };
    const good = await KomaAPI.call('setPage', { authorFont: 'heavy', authorSize: 80 });
    const s2 = await KomaAPI.call('state', { detail: true });
    o.good = { ok: good.ok, af: s2.authorFont, as: s2.authorSize };
    return o;
  });
  check(B.font === 'BAD_AUTHOR_FONT' && B.fontNum === 'BAD_AUTHOR_FONT', 'BAD_AUTHOR_FONT', `${B.font},${B.fontNum}`);
  check(B.size29 === 'BAD_AUTHOR_SIZE' && B.size101 === 'BAD_AUTHOR_SIZE' &&
        B.sizeStr === 'BAD_AUTHOR_SIZE' && B.sizeNaN === 'BAD_AUTHOR_SIZE', 'BAD_AUTHOR_SIZE bounds+types');
  check(B.unchanged, 'rejected setPage changes no work (undo parity with titleSize)');
  check(B.nul.ok && B.nul.af === 'sans' && B.nul.as === 55, 'null returns to defaults');
  check(B.good.ok && B.good.af === 'heavy' && B.good.as === 80, 'valid setPage applies');
  // applySpec validation + defaults + roundtrip
  const S = await page.evaluate(async () => {
    const o = {};
    o.badFont = (await KomaAPI.call('applySpec', { pages: [{ template: 'v4', authorFont: 'x' }] })).error.code;
    o.badSize = (await KomaAPI.call('applySpec', { pages: [{ template: 'v4', authorSize: 200 }] })).error.code;
    await KomaAPI.call('applySpec', { pages: [{ template: 'v4', title: 'T', showTitle: true,
      titleFont: 'heavy', titleSize: 80, author: '作：A', authorFont: 'pop', authorSize: 70 }] });
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec.pages[0];
    o.round = { af: spec.authorFont, as: spec.authorSize };
    await KomaAPI.call('applySpec', { pages: [{ template: 'v4' }] });
    const s = await KomaAPI.call('state', { detail: true });
    o.reset = { af: s.authorFont, as: s.authorSize };
    return o;
  });
  check(S.badFont === 'BAD_AUTHOR_FONT' && S.badSize === 'BAD_AUTHOR_SIZE', 'applySpec rejects bad author fields');
  check(S.round.af === 'pop' && S.round.as === 70, 'spec roundtrips author fields');
  check(S.reset.af === 'sans' && S.reset.as === 55, 'omitted spec returns to defaults');
  // duplicate carries the fields
  const D = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { authorFont: 'maru', authorSize: 77 });
    const n0 = (await KomaAPI.call('state', {})).pages;
    await KomaAPI.call('pages', { action: 'duplicate' });
    const s = await KomaAPI.call('state', { detail: true });
    return { n: (await KomaAPI.call('state', {})).pages - n0, af: s.authorFont, as: s.authorSize };
  });
  check(D.n === 1 && D.af === 'maru' && D.as === 77, 'duplicated page keeps author fields');

  // ---- C. GUI controls ----
  await page.evaluate(() => openPalette('pal-pageinfo'));
  const C = await page.evaluate(() => {
    const o = {};
    o.fontOpts = [...document.getElementById('g-authorfont').options].map((x) => x.value).join(',');
    o.sizeMin = document.getElementById('g-authorsize').min;
    o.sizeMax = document.getElementById('g-authorsize').max;
    return o;
  });
  // FONTS が12種に拡大されたので、期待値は core の正本から取る（旧6種の並びは不変）
  const expectedFonts = core.FONTS.map((f) => f[0]).join(',');
  check(C.fontOpts === expectedFonts, 'author font options match FONTS', C.fontOpts);
  check(C.sizeMin === '30' && C.sizeMax === '100', 'author size slider bounds');
  // font change pushes one undo and restores
  const F = await page.evaluate(async () => {
    document.getElementById('g-authorfont').value = 'heavy';
    const u0 = undoStack.length;
    document.getElementById('g-authorfont').dispatchEvent(new Event('change'));
    const changed = (await KomaAPI.call('state', { detail: true })).authorFont;
    const pushed = undoStack.length - u0;
    await KomaAPI.call('undo');
    const back = (await KomaAPI.call('state', { detail: true })).authorFont;
    return { changed, pushed, popped: undoStack.length - u0, back };
  });
  check(F.changed === 'heavy' && F.pushed === 1 && F.popped === 0 && F.back !== 'heavy', 'font change applies and undoes',
    JSON.stringify({ c: F.changed, pushed: F.pushed }));
  // enhanceSlider plus/minus on author size
  const plus = await page.evaluate(() => {
    const el = document.getElementById('g-authorsize-v');
    const btns = [...el.parentElement.querySelectorAll('.nbtn')];
    return btns.length;
  });
  check(plus === 2, 'author size has enhanceSlider buttons');
  const SL = await page.evaluate(async () => {
    const before = (await KomaAPI.call('state', { detail: true })).authorSize;
    const u0 = undoStack.length;
    const el = document.getElementById('g-authorsize-v');
    [...el.parentElement.querySelectorAll('.nbtn')][1].click();
    const after = (await KomaAPI.call('state', { detail: true })).authorSize;
    const pushed = undoStack.length - u0;
    await KomaAPI.call('undo');
    const back = (await KomaAPI.call('state', { detail: true })).authorSize;
    return { before, after, back, pushed, popped: undoStack.length - u0 };
  });
  check(SL.after === SL.before + 1 && SL.pushed === 1 && SL.popped === 0 && SL.back === SL.before,
    'slider plus steps once and undoes',
    JSON.stringify({ b: SL.before, a: SL.after }));
  // direct numeric input + invalid reverts
  const NI = await page.evaluate(async () => {
    const el = document.getElementById('g-authorsize-v');
    const num = el.parentElement.querySelector('.ninp');
    const set = async (v) => {
      num.focus(); num.value = v;
      num.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      return (await KomaAPI.call('state', { detail: true })).authorSize;
    };
    const v90 = await set('90');
    const vBad = await set('abc');
    return { v90, vBad };
  });
  check(NI.v90 === 90 && NI.vBad === 90, 'direct input commits, invalid reverts');
  // GUI reflects API changes
  await page.evaluate(async () => { await KomaAPI.call('setPage', { authorFont: 'pop', authorSize: 66 }); });
  const SY = await page.evaluate(() => ({
    f: document.getElementById('g-authorfont').value,
    s: document.getElementById('g-authorsize').value,
  }));
  check(SY.f === 'pop' && SY.s === '66', 'controls follow API state');

  // ---- D. rendering (Pillow): two lines, confinement, shapes ----
  // The band area never overlaps panels, so ink inside the band rows is title/author only.
  const grab = async (name, args) => {
    await page.evaluate(async (x) => {
      await KomaAPI.call('setPage', x);
      // Webフォントは遅延読込。見出し・作者に使う書体を宣言 → stylesheet の読込待ち →
      // フォント読込 の順で確実にする（OSフォント任せだと環境で字形・字幅が変わる）
      const fams = { heavy: FONTMAP.heavy, pop: FONTMAP.pop, gothicB: FONTMAP.gothicB, brush: FONTMAP.brush };
      for (const id of [x.titleFont, x.authorFont]) if (id && fams[id]) { try { ensureFont(id); } catch (_) {} }
      const links = [...document.head.querySelectorAll('link[rel=stylesheet]')].filter(l => /fonts\.googleapis\.com/.test(l.href));
      await Promise.all(links.map(l => l.sheet ? Promise.resolve() : new Promise(r => {
        l.addEventListener('load', r, { once: true }); l.addEventListener('error', r, { once: true }); setTimeout(r, 6000);
      })));
      if (document.fonts) {
        for (const id of [x.titleFont, x.authorFont]) if (id && fams[id])
          await document.fonts.load(`700 80px ${fams[id]}`, '第1話出会い').catch(() => {});
        await document.fonts.ready.catch(() => {});
      }
    }, args);
    const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
    fs.writeFileSync(path.join(out, name), Buffer.from(d.split(',')[1], 'base64'));
  };
  await grab('both.png', { title: '第1話 出会い', showTitle: true, titleFont: 'heavy', titleSize: 80,
    author: '作：ガチョウ課長', authorFont: 'pop', authorSize: 70, credit: '', showCredit: false });
  await grab('author-only.png', { title: '', showTitle: true, author: '作：ガチョウ課長', authorFont: 'sans',
    authorSize: 55, credit: '', showCredit: false });
  await grab('title-only.png', { title: '第1話', showTitle: true, titleSize: 60, author: '', credit: '', showCredit: false });
  await grab('long-author.png', { title: '短', showTitle: true, titleSize: 60,
    author: '作：あいうえおかきくけこさしすせそたちつてと', authorSize: 70, credit: '', showCredit: false });
  const geo = await page.evaluate(() => ({ W: PW(), H: PH(), margin: state.margin,
    band1: titleBandHeight(PH(), 1), band2: titleBandHeight(PH(), 2) }));
  const py = String.raw`
from PIL import Image
import json, sys
d, g = sys.argv[1], json.loads(sys.argv[2])
W, m, b1, b2 = g['W'], g['margin'], g['band1'], g['band2']
def bandrows(n, band):
    im = Image.open(d+'/'+n).convert('L')
    w, h = im.size
    px = im.load()
    xs, ys = [], []
    for y in range(m, m+band):
        for x in range(w):
            if px[x, y] < 128:
                xs.append(x); ys.append(y)
    if not xs: return None
    return { 'x0': min(xs), 'x1': max(xs), 'y0': min(ys), 'y1': max(ys) }
both = bandrows('both.png', b2)
ao = bandrows('author-only.png', b1)
to = bandrows('title-only.png', b1)
lg = bandrows('long-author.png', b2)
print(json.dumps({ 'both': both, 'ao': ao, 'to': to, 'lg': lg }))
`;
  const R = JSON.parse(execFileSync('python3', ['-c', py, out, JSON.stringify(geo)], { encoding: 'utf8' }));
  const m = geo.margin, rowH = geo.band1, inner = geo.W - 2 * m;
  const inside2 = (b) => b && b.x0 >= m - 4 && b.x1 <= geo.W - m + 4 && b.y0 >= m - 2 && b.y1 <= m + geo.band2 + 2;
  check(inside2(R.both), 'both rows confined to the 2-line band', JSON.stringify(R.both));
  check(R.both && (R.both.y1 - R.both.y0) > rowH * 0.8,
    'both rows actually use two lines', JSON.stringify({ y0: R.both && R.both.y0, y1: R.both && R.both.y1 }));
  check(R.ao && (R.ao.y1 - R.ao.y0) <= rowH + 6, 'author-only stays one line', JSON.stringify(R.ao));
  check(R.to && (R.to.y1 - R.to.y0) <= rowH + 6, 'title-only stays one line', JSON.stringify(R.to));
  check(R.ao && R.to && R.lg, 'single rows render');
  // title row centered, author row right: column bboxes of the band halves
  const cols = execFileSync('python3', ['-c', String.raw`
from PIL import Image
import json, sys
d, geo = sys.argv[1], json.loads(sys.argv[2])
def diffcols(n, y0, y1):
    im = Image.open(d+'/'+n).convert('L')
    w, _ = im.size
    px = im.load()
    xs = [x for y in range(y0, y1) for x in range(w) if px[x, y] < 128]
    return [min(xs), max(xs)] if xs else None
m, rowH = geo['margin'], geo['band1']
# 見出し行の中央寄せは、作者行が混ざらない title-only.png で測る
# （2行の both.png の上半分は、書体の字幅次第で作者行の上端が入り込む）
print(json.dumps({ 'top': diffcols('title-only.png', m, m+rowH),
                   'bot': diffcols('both.png', m+rowH, m+rowH*2), 'W': geo['W'], 'm': m }))
`, out, JSON.stringify(geo)], { encoding: 'utf8' });
  const CB = JSON.parse(cols);
  check(CB.top && Math.abs((CB.top[0] + CB.top[1]) / 2 - geo.W / 2) < 12, 'title row centered', JSON.stringify(CB.top));
  check(CB.bot && Math.abs(CB.bot[1] - (geo.W - m)) <= 8, 'author row right-aligned', JSON.stringify(CB.bot));
  const lgW = R.lg ? R.lg.x1 - R.lg.x0 : 0;
  check(lgW > inner * 0.45, 'long author uses full width (no 45% cut)', `w=${lgW}`);
  // max sizes on every shape stay inside the band
  for (const shape of ['v', 'v45', 'sq', 'wide', 'blog']) {
    await page.evaluate(async (s) => {
      await KomaAPI.call('setPage', { shape: s });
      await KomaAPI.call('applyTemplate', { templateId: (await KomaAPI.call('templates')).templates[0].id });
      await KomaAPI.call('setPage', { title: '第1話出会いと別れ', showTitle: true, titleSize: 100,
        author: '作：とても長い作者名テスト', authorSize: 100, credit: '', showCredit: false });
    }, shape);
    const g = await page.evaluate(() => ({ W: PW(), H: PH(), margin: state.margin,
      band: titleBandHeight(PH(), 2) }));
    const f = path.join(out, `max-${shape}.png`);
    const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
    fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
    const leak = execFileSync('python3', ['-c', String.raw`
from PIL import Image
import json, sys
im = Image.open(sys.argv[1]).convert('L')
g = json.loads(sys.argv[2])
w, h = im.size
px = im.load()
xs, ys = [], []
for y in range(g['margin'], g['margin'] + g['band']):
    for x in range(w):
        if px[x, y] < 128:
            xs.append(x); ys.append(y)
box = [min(xs), min(ys), max(xs), max(ys)] if xs else None
ok = (not box) or (box[0] >= g['margin'] - 4 and box[2] <= g['W'] - g['margin'] + 4)
print(json.dumps({ 'box': box, 'ok': ok }))
`, f, JSON.stringify(g)], { encoding: 'utf8' });
    const LK = JSON.parse(leak);
    check(LK.ok, `${shape} max sizes stay in band`, JSON.stringify(LK.box));
  }
  for (const n of ['both.png', 'base-both.png', 'author-only.png', 'base-author-only.png',
                   'title-only.png', 'base-title-only.png', 'long-author.png', 'base-long-author.png']) {
    if (fs.existsSync(path.join(out, n))) fs.rmSync(path.join(out, n));
  }
  for (const shape of ['v', 'v45', 'sq', 'wide', 'blog']) {
    fs.rmSync(path.join(out, `max-${shape}.png`));
  }
  await page.screenshot({ path: path.join(out, 'title-wide.png') });
  console.log('PASS screenshot title-wide', path.join(out, 'title-wide.png'));

  // ---- E. EN labels + narrow + MCP ----
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#pal-pageinfo .row label')].map((e) => e.textContent);
    return rows;
  });
  check(enLabels.includes('Author font') && enLabels.includes('Author size'), 'EN author labels', enLabels.join('/'));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(async () => {
      await KomaAPI.call('setPage', { title: '第1話', showTitle: true, author: '作：A' });
      openPalette('pal-pageinfo');
    });
    // narrow quirk (pre-existing): range inputs collapse like the title size slider.
    // Assert parity with the title controls plus usable ± buttons instead.
    const nv = await narrow.evaluate(() => {
      const w = (id) => document.getElementById(id).getBoundingClientRect().width;
      const plus = [...document.querySelectorAll('.numctl .nbtn')];
      return { titleFont: w('g-titlefont') > 0, authorFont: w('g-authorfont') > 0,
               titleSlider: w('g-titlesize'), authorSlider: w('g-authorsize'),
               plusBtns: plus.length };
    });
    check(nv.titleFont && nv.authorFont, 'narrow shows font selects');
    check(nv.titleSlider === nv.authorSlider, 'author slider parity with title slider', `title=${nv.titleSlider} author=${nv.authorSlider}`);
    check(nv.plusBtns >= 2, 'narrow keeps ± buttons usable');
    await narrow.screenshot({ path: path.join(out, 'title-narrow.png') });
    console.log('PASS screenshot title-narrow', path.join(out, 'title-narrow.png'));
  } finally { await narrow.close(); }
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'title-author-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const j = (r) => JSON.parse(r.content[0].text);
    const r = j(await client.callTool({ name: 'setPage', arguments: { authorFont: 'heavy', authorSize: 88 } }));
    check(r.ok === true, 'MCP setPage author fields accepted');
    const s = j(await client.callTool({ name: 'state', arguments: { detail: true } }));
    check(s.authorFont === 'heavy' && s.authorSize === 88, 'MCP state reflects author fields');
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_TITLE_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Title author: ${failures} failures`); process.exitCode = failures ? 1 : 0;
