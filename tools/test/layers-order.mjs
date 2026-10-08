// #54 第3弾 PR-A: レイヤーの整理（背景チップの分類別独立層・描画順・レイヤーUI拡大）の回帰試験。
// Pillow 別実装で「地色の上に柄が載る」描画順を実測する。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { toneGroupOf, TONE_GROUPS } = core;
const out = process.env.KOMA_LAYERS_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-layers-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };

console.log('\n--- 0. 分類はトーン名から導出（core単体） ---');
{
  check(toneGroupOf('gradT') === '地色' && toneGroupOf('dotM') === '網・柄' && toneGroupOf('focus') === '効果線',
        'toneGroupOf が分類を返す', [toneGroupOf('gradT'), toneGroupOf('dotM'), toneGroupOf('focus')].join(','));
  check(toneGroupOf('unknown') === '', '未知のトーンは空');
  check(TONE_GROUPS.length === 3, '3分類');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 1440, height = 1000, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', mode: 'hand' }); });
  // #194：幅 760px 以下の指の端末はスマホの画面になる。ここでは「PC の画面」（縦に積む組み方）を確かめる
  if (touch && width <= 760) await page.evaluate(() => KomaAPI.call('project', { action: 'ui', layout: 'pc' }));
  return { ctx, page, errs };
}
const { ctx, page, errs } = await open();
const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
const tonesOf = () => page.evaluate(() => state.panels[0].layers.filter(L => L.kind === 'tone').map(L => L.tone));
const chip = k => page.evaluate(k => document.querySelector(`#bg-chips .tone[data-bg="${k}"]`).click(), k);

console.log('\n--- 1. 背景チップ：分類ごとに独立した層になる ---');
{
  await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false }); state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector(); });
  await chip('white');
  check(JSON.stringify(await tonesOf()) === '["white"]', '地色を選ぶと地色層ができる', JSON.stringify(await tonesOf()));
  await chip('dotM');
  const t2 = await tonesOf();
  check(t2.length === 2 && t2[0] === 'white' && t2[1] === 'dotM', '柄を選ぶと別層が増える（地色は不変）', JSON.stringify(t2));
  await chip('black');
  const t3 = await tonesOf();
  check(JSON.stringify(t3) === '["black","dotM"]', '地色を選び直すと地色層だけ置換', JSON.stringify(t3));
  await chip('focus');
  const t4 = await tonesOf();
  check(t4.length === 3 && t4[2] === 'focus', '効果線も別層', JSON.stringify(t4));
  await chip('none');
  const t5 = await tonesOf();
  check(JSON.stringify(t5) === '["dotM","focus"]', '「なし」は地色層だけ外す（柄・効果線は残る）', JSON.stringify(t5));
  // 地色の既定位置は最背面（先頭）
  await chip('gradT');
  const pos = await page.evaluate(() => { const L = state.panels[0].layers; return { i: L.findIndex(x => x.kind === 'tone' && x.tone === 'gradT'), len: L.length }; });
  check(pos.i === 0, '地色は最背面（先頭）に入る', JSON.stringify(pos));
}

console.log('\n--- 2. 描画順は層の順（Pillow別実装） ---');
{
  // 地色 white の上に柄 dotM → ドットが見える／逆順だと地色が柄を隠す
  const renderLayers = async (toneOrder) => {
    await page.evaluate(async (tones) => {
      await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
      const pid = state.panels[0].id;
      const layers = tones.map((k, i) => ({ id: 't' + i, kind: 'tone', tone: k, opacity: 100, visible: true }));
      await KomaAPI.call('setPanel', { panelId: pid, layers });
    }, toneOrder);
    return page.evaluate(() => {
      const c = offscreen(); renderTo(c.getContext('2d'), false);
      const q = panelShape(0); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const p of q) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      const m = 40; // 枠線を除いた内側
      return { data: c.toDataURL(), box: [Math.round(x0 + m), Math.round(y0 + m), Math.round(x1 - m), Math.round(y1 - m)] };
    });
  };
  const darkCount = (file, box) => Number(execFileSync('python3', ['-c', `from PIL import Image
im=Image.open(${JSON.stringify(file)}).convert('RGB'); px=im.load()
c=0
for y in range(${box[1]},${box[3]}):
  for x in range(${box[0]},${box[2]}):
    r,g,b=px[x,y]
    if r<160 and g<160 and b<160: c+=1
print(c)`], { encoding: 'utf8' }).trim());
  const a = await renderLayers(['white', 'dotM']);   // 地色→柄（柄が上）
  const b = await renderLayers(['dotM', 'white']);   // 柄→地色（地色が上）
  const fa = path.join(out, 'order-base-then-pattern.png'); fs.writeFileSync(fa, Buffer.from(a.data.split(',')[1], 'base64'));
  const fb = path.join(out, 'order-pattern-then-base.png'); fs.writeFileSync(fb, Buffer.from(b.data.split(',')[1], 'base64'));
  const ca = darkCount(fa, a.box), cb = darkCount(fb, b.box);
  check(ca > 50, '地色の上に柄が載る（ドットが見える）', `dark=${ca}`);
  check(cb < ca / 4, '層順を逆にすると地色が柄を隠す（描画順＝層順）', `base-top dark=${cb}`);
}

console.log('\n--- 3. 「背景だけ外す」は現行どおり（トーン全層＋最下画像） ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, layers: [
      { id: 'bg', kind: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
      { id: 'fg', kind: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
      { id: 'tone1', kind: 'tone', tone: 'white', opacity: 100 },
      { id: 'tone2', kind: 'tone', tone: 'dotM', opacity: 100 },
    ] });
    await KomaAPI.call('balloon', { action:'add', type: 'bubble', text: 'ふきだし', panelId: pid });
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
    document.getElementById('btn-bg-del').click();
  });
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const L = state.panels[0].layers;
    return { kinds: L.map(x => x.kind + (x.src ? ':img' : '')), ids: L.map(x => x.id), objects: state.objects.length };
  });
  check(after.kinds.filter(k => k === 'tone').length === 0, 'トーン全層が外れる', JSON.stringify(after.kinds));
  check(!after.ids.includes('bg') && after.ids.includes('fg'), '最下の背景画像だけ外れ、他の画像は残る', JSON.stringify(after.ids));
  check(after.objects === 1, '吹き出しは残る', String(after.objects));
}

console.log('\n--- 4. 旧データ（トーン1層）の読み込みと分類表示 ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    spec.pages[0].panels[0] = { layers: [{ id: 'old1', kind: 'tone', tone: 'dotM', opacity: 100, visible: true }] };
    await KomaAPI.call('applySpec', spec);
    const L = state.panels[0].layers.filter(x => x.kind === 'tone');
    return { n: L.length, tone: L[0] && L[0].tone, grp: L[0] && toneGroupOf(L[0].tone) };
  });
  check(r.n === 1 && r.tone === 'dotM' && r.grp === '網・柄', '旧データの1層はそのまま読め、分類は名前から導出', JSON.stringify(r));
}

console.log('\n--- 5. API/MCP: setPanel bg は既存トーン層を書き換えない ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, layers: [{ id: 'd', kind: 'tone', tone: 'dotM', opacity: 100, visible: true }] });
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'gradT' });
    const after = state.panels[0].layers.filter(x => x.kind === 'tone').map(x => x.tone);
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'none' });
    const after2 = state.panels[0].layers.filter(x => x.kind === 'tone').map(x => x.tone);
    return { after, after2 };
  });
  check(JSON.stringify(r.after) === '["gradT","dotM"]', 'bg:gradT は地色層を足し、網・柄を書き換えない', JSON.stringify(r.after));
  check(JSON.stringify(r.after2) === '["dotM"]', 'bg:none は地色層だけ外す', JSON.stringify(r.after2));
}

console.log('\n--- 6. レイヤーUIの拡大と狭幅/coarse ---');
{
  const r = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
    const b = document.querySelector('#layers .laybtn');
    if (!b) return { none: true };
    const cs = getComputedStyle(b); const re = b.getBoundingClientRect();
    return { w: Math.round(re.width), h: Math.round(re.height), fs: cs.fontSize, minW: cs.minWidth };
  });
  check(!r.none && r.w >= 28 && r.h >= 24 && parseFloat(r.fs) >= 14, 'レイヤーの操作ボタンが大きい（通常）', JSON.stringify(r));
  await ctx.close();
  const nar = await open({ width: 360, height: 780, touch: true });
  await nar.page.evaluate(async () => {
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'grad' });
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
  });
  const r2 = await nar.page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
    const b = document.querySelector('#layers .laybtn'); const re = b.getBoundingClientRect();
    return { w: Math.round(re.width), h: Math.round(re.height), sw: document.documentElement.scrollWidth, iw: window.innerWidth, coarse: matchMedia('(pointer:coarse)').matches };
  });
  check(r2.coarse && r2.w >= 32 && r2.h >= 32 && r2.sw <= r2.iw, '360px+coarse でも大きく・横スクロール無し', JSON.stringify(r2));
  check(nar.errs.length === 0, 'narrow+coarseでJS例外0', nar.errs.join(';'));
  await nar.ctx.close();
}

console.log('\n--- 7. 全判型で地色＋柄を重ねられる ---');
{
  const { ctx: c2, page: p2, errs: e2 } = await open();
  const shapes = ['v', 'v45', 'sq', 'wide', 'blog'];
  const res = await p2.evaluate(async (shapes) => {
    const list = [];
    for (const shape of shapes) {
      const tpl = TEMPLATES.find(t => t.shapes.includes(shape)); if (!tpl) { list.push({ shape, missing: true }); continue; }
      await KomaAPI.call('setPage', { shape });
      await KomaAPI.call('applyTemplate', { templateId: tpl.id, keepContent: false });
      const pid = state.panels[0].id;
      await KomaAPI.call('setPanel', { panelId: pid, bg: 'grad' });
      await KomaAPI.call('setPanel', { panelId: pid, bg: 'dotM' });
      await KomaAPI.call('setPanel', { panelId: pid, bg: 'focus' });
      const tones = state.panels[0].layers.filter(x => x.kind === 'tone').map(x => toneGroupOf(x.tone));
      list.push({ shape, tones });
    }
    return list;
  }, shapes);
  for (const r of res) check(!r.missing && r.tones && r.tones.includes('地色') && r.tones.includes('網・柄') && r.tones.includes('効果線'),
    `${r.shape}: 地色/網・柄/効果線が共存`, JSON.stringify(r.tones));
  check(e2.length === 0, '全判型でJS例外0', e2.join(';'));
  await c2.close();
}

check(errs.length === 0, 'JS例外0（メイン文脈）', errs.join(';'));
await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
