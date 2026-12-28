/*
 * 集中線を人形の後ろに描く試験と、層の一覧の補足の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/focus-behind-figure.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 描く順の決まり：集中線は、それより下にある人形・吹き出し・描き文字より先に描く（人形 → 吹き出し・描き文字の順。
 *      同じ種類どうしは並びどおり）。人形と集中線の間に見えている画像があれば、人形は画像の下のまま。
 *      集中線より上の層・見えない集中線・ほかのトーンでは並びを変えない
 * - B. 書き出し（Pillow）：人形・吹き出しのあるコマで、集中線を最後に選ぶ（層の並びは 人形→吹き出し→集中線）。
 *      集中線を隠して書き出したものと比べ、人形の中（同じ人形をシルエットで書き出して求めた範囲）は同じ、人形の線は残る、
 *      吹き出しの中は同じ、まわりには線が増える。人形の表示は線画とトゥーン。動くコマの書き出しの並びも同じ決まり。
 *      人形の上に画像を重ねたコマ（人形→画像→集中線）では、人形は画像に隠れたまま（人形を隠したものと同じ）
 * - C. 層の一覧：集中線の行の補足に「人形・吹き出し・描き文字の下に描く」と出る（下に人形・吹き出し・描き文字があるときだけ）。
 *      狭い欄でも切らずに折り返す。集中線が一番下のとき・ほかのトーンには出ない。訳は7言語
 * - D. 保存の中身は変えない：層の並びと項目はそのまま
 *
 * 外部には接続しない（要求はすべて止める）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { console.log('FAIL Pillow が要る（python3 -m pip install pillow）'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-figure-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };
const HINT = '人形・吹き出し・描き文字の下に描く';

// A（集中線あり）と R（集中線を隠したもの）を比べる。S は同じ人形をシルエットで書き出したもの（集中線は隠す）。
// inside：シルエットの暗い所を内側に縮めた範囲（人形の中）の画素数と、そのうち A と R で違う画素の数
// lines：R で暗い画素（人形の線）のうち、A でも暗い割合。balloon：吹き出しの中で違う画素の数。ring：まわりの暗い画素の割合
const COMPARE = `
import json, sys
from PIL import Image, ImageChops, ImageFilter
A = Image.open(sys.argv[1]).convert('L'); R = Image.open(sys.argv[2]).convert('L'); S = Image.open(sys.argv[3]).convert('L'); q = json.loads(sys.argv[4])
fb = tuple(q['figure']); bb = tuple(q['balloon']); rb = tuple(q['ring'])
m = S.crop(fb).point(lambda v: 255 if v < 128 else 0).filter(ImageFilter.MinFilter(9)).load()
a = A.crop(fb).load(); r = R.crop(fb).load(); n = k = ln = lk = 0
for y in range(fb[3] - fb[1]):
    for x in range(fb[2] - fb[0]):
        if m[x, y]:
            n += 1; k += abs(a[x, y] - r[x, y]) > 24
        if r[x, y] < 100:
            ln += 1; lk += a[x, y] < 100
h = ImageChops.difference(A.crop(bb), R.crop(bb)).histogram()
ink = lambda im: round(sum(im.crop(rb).histogram()[:128]) / ((rb[2] - rb[0]) * (rb[3] - rb[1])), 4)
print(json.dumps({ 'inside': { 'n': n, 'px': k }, 'lines': { 'n': ln, 'keep': round(lk / ln, 4) if ln else 0 },
                   'balloon': sum(h[24:]), 'ring': { 'a': ink(A), 'r': ink(R) } }))
`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await ctx.route(/^https?:/, r => r.abort());
const errs = [];
const page = await ctx.newPage(); collectPageErrors(page, errs);
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

console.log('--- A. 描く順の決まり ---');
{
  const r = await page.evaluate(() => {
    if (typeof layerDraw !== 'function') return { none: true };
    const T = (tone, more = {}) => ({ kind: 'tone', tone, ...more }), O = { kind: 'object' }, F = { kind: 'figure' }, I = { kind: 'image' };
    const ord = layers => layerDraw({ layers }).o.join('');
    const tail = layerDraw({ layers: [F, O, O, T('focus')] });
    const free = layerDraw({ layers: [I, { kind: 'figure', clip: false }, T('focus'), O] });
    return {
      last: ord([F, O, O, T('focus')]), tail: tail.t,
      mixed: ord([O, F, I, F, T('focus'), O]), above: ord([I, T('focus'), F, O]),
      first: ord([T('focus'), F, O]), hidden: ord([F, O, T('focus', { visible: false })]),
      speed: ord([F, O, T('speedH')]), dots: ord([F, O, T('dotM')]),
      free: free.o.join(''), freeH: free.h,
      imgOver: ord([F, I, T('focus')]), imgHidden: ord([F, { kind: 'image', visible: false }, T('focus')]), imgUnder: ord([I, F, T('focus')])
    };
  });
  check(!r.none, '描く順を決める関数がある');
  check(r.last === '3012' && r.tail === 2, '最後の集中線は、下にある人形・吹き出し・描き文字より先に描く（人形 → 吹き出しの順）', JSON.stringify({ o: r.last, t: r.tail }));
  check(r.mixed === '124305', '人形は吹き出しより先に描く。同じ種類どうしは並びどおり。画像と、見えている画像より下の人形は、集中線の下のまま', r.mixed);
  check(r.imgOver === '012' && r.imgHidden === '120' && r.imgUnder === '021', '人形と集中線の間に見えている画像があれば、人形は画像の下のまま（隠した画像・人形より下の画像なら上へ）', `${r.imgOver} ${r.imgHidden} ${r.imgUnder}`);
  check(r.above === '0123', '集中線より上にある人形・吹き出しは並びどおり', r.above);
  check(r.first === '012' && r.hidden === '012', '集中線が一番下・見えない集中線では並びを変えない', `${r.first} ${r.hidden}`);
  check(r.speed === '012' && r.dots === '012', 'ほかのトーン（流線・網点）では並びを変えない', `${r.speed} ${r.dots}`);
  check(r.free === '0213' && r.freeH === 2, 'はみ出す人形も集中線の後に描く（集中線はコマの中に描く通しに入る）', JSON.stringify({ o: r.free, h: r.freeH }));
}

// 人形・吹き出しのあるコマに、最後に集中線を選ぶ。集中線あり／隠したもの／シルエット（集中線を隠す）で書き出す
const makeWork = async mode => page.evaluate(async mode => {
  await KomaAPI.call('project', { action: 'clear' });
  await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
  const pid = state.panels[0].id;
  const f = await KomaAPI.call('figure', { action: 'add', panelId: pid, preset: 'stand' });
  const fm = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, mode });
  const b = bbox(panelShape(0));
  const bl = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'まって！' });
  const B = { x: Math.round(b.x + b.w * 0.06), y: Math.round(b.y + b.h * 0.06), w: Math.round(b.w * 0.3), h: Math.round(b.h * 0.14) };
  await KomaAPI.call('balloon', { action: 'set', balloonId: bl.balloonId, ...B, size: 40 });
  const s = await KomaAPI.call('setPanel', { panelId: pid, bg: 'focus' });
  const p = state.panels[0];
  const order = p.layers.map(L => L.kind + (L.tone ? ':' + L.tone : ''));
  const keys = p.layers.map(L => Object.keys(L).sort().join(','));
  const saved = (await KomaAPI.call('project', { action: 'save' })).data;
  const A = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const moving = movingPageData().items.map(it => it.k === 'tone' ? `tone:${it.tone}` : it.k);
  const savedAfter = (await KomaAPI.call('project', { action: 'save' })).data;
  const t = p.layers.find(L => L.kind === 'tone' && L.tone === 'focus'); t.visible = false;
  const R = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const L = p.layers.find(x => x.kind === 'figure'), keep = L.mode; L.mode = 'silhouette';
  const S = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  L.mode = keep; t.visible = true;
  return { ok: s.ok && fm.ok, order, keys, moving, sameSave: saved === savedAfter, A, R, S, box: { x: b.x, y: b.y, w: b.w, h: b.h }, B };
}, mode);
const inset = (r, f) => [Math.round(r.x + r.w * f), Math.round(r.y + r.h * f), Math.round(r.x + r.w * (1 - f)), Math.round(r.y + r.h * (1 - f))];

for (const mode of ['line', 'toon']) {
  console.log(`--- B. 書き出し（人形の表示：${mode}） ---`);
  const w = await makeWork(mode);
  const A = save(`${mode}-a.png`, w.A), R = save(`${mode}-r.png`, w.R), S = save(`${mode}-s.png`, w.S);
  const b = w.box, cx = b.x + b.w / 2;
  const q = {
    figure: [Math.round(cx - b.w * 0.25), Math.round(b.y + 4), Math.round(cx + b.w * 0.25), Math.round(b.y + b.h - 4)],
    balloon: inset(w.B, 0.2),
    ring: [Math.round(b.x + 8), Math.round(b.y + b.h * 0.45), Math.round(b.x + b.w * 0.2), Math.round(b.y + b.h * 0.6)]
  };
  const r = py(COMPARE, [A, R, S, JSON.stringify(q)]);
  check(w.ok && w.order.join('>') === 'figure>object>tone:focus', '前提：層の並びは 人形→吹き出し→集中線', w.order.join('>'));
  check(r.inside.n > 5000 && r.inside.px <= r.inside.n * 0.002, '人形の中に集中線が入らない（集中線を隠したものと同じ）', JSON.stringify(r.inside));
  check(r.lines.n > 200 && r.lines.keep >= 0.98, '人形の線が残る', JSON.stringify(r.lines));
  check(r.balloon === 0, '吹き出しの中に集中線が入らない', String(r.balloon));
  check(r.ring.a > r.ring.r + 0.05, 'まわりには集中線が描かれる', JSON.stringify(r.ring));
  if (mode === 'line') {
    const m = w.moving, ti = m.indexOf('tone:focus'), fi = m.indexOf('fig'), li = m.lastIndexOf('img');
    check(ti >= 0 && fi > ti && li > fi, '動くコマの書き出しでも、集中線 → 人形 → 吹き出しの順に描く', m.join(' '));
    check(w.sameSave, '書き出しても保存の中身は変わらない');
    check(w.keys.every(k => !/draw|order/i.test(k)), '層に新しい項目は足さない', JSON.stringify(w.keys));
  }
}

console.log('--- B. 書き出し（人形の上に画像を重ねたコマ） ---');
{
  // 人形 → 画像（コマいっぱい）→ 集中線。集中線あり／人形を隠したもので書き出す
  const w = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    await KomaAPI.call('figure', { action: 'add', panelId: pid, preset: 'stand' });
    const cv = document.createElement('canvas'); cv.width = cv.height = 16;
    const x = cv.getContext('2d'); x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 16, 16);
    await KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: cv.toDataURL('image/png') });
    await KomaAPI.call('setPanel', { panelId: pid, bg: 'focus' });
    const p = state.panels[0], ls = p.layers;
    const fi = ls.findIndex(L => L.kind === 'figure'), ii = ls.findIndex(L => L.kind === 'image');
    if (ii < fi) ls.splice(fi + 1, 0, ...ls.splice(ii, 1));   // 画像を人形の上に置く
    const t = ls.find(L => L.tone === 'focus'); if (t) { ls.splice(ls.indexOf(t), 1); ls.push(t); }   // 集中線は一番上
    render();
    const order = ls.map(L => L.kind + (L.tone ? ':' + L.tone : ''));
    const A = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const F = ls.find(L => L.kind === 'figure'); F.visible = false;
    const Z = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    F.visible = true;
    const b = bbox(panelShape(0));
    return { order, A, Z, box: [Math.round(b.x), Math.round(b.y), Math.round(b.x + b.w), Math.round(b.y + b.h)] };
  });
  const r = py(`
import json, sys
from PIL import Image, ImageChops
A = Image.open(sys.argv[1]).convert('L'); Z = Image.open(sys.argv[2]).convert('L'); b = tuple(json.loads(sys.argv[3]))
print(json.dumps({ 'px': sum(ImageChops.difference(A.crop(b), Z.crop(b)).histogram()[24:]) }))
`, [save('img-a.png', w.A), save('img-z.png', w.Z), JSON.stringify(w.box)]);
  check(w.order.join('>') === 'figure>image>tone:focus', '前提：層の並びは 人形→画像→集中線', w.order.join('>'));
  check(r.px === 0, '人形は画像に隠れたまま（人形を隠したものと同じ）', JSON.stringify(r));
}

console.log('--- C. 層の一覧の補足 ---');
{
  // コマを選んで一覧を描き、行ごとの補足を読む（一覧は手前が上）
  // pick：選ぶ層（figure＝人形を選び、集中線は選んでいない形・focus＝集中線を選ぶ）
  const rows = (pick = 'figure') => page.evaluate(pick => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    if (typeof openPalette === 'function') openPalette('pal-layer');
    const p = state.panels[0];
    state.selLayer = (p.layers.find(L => pick === 'focus' ? L.tone === 'focus' : L.kind === pick) || {}).id || null; render();
    return [...document.querySelectorAll('#layers .lay[data-layer]')].map(r => {
      const L = p.layers.find(x => x.id === r.dataset.layer) || {};
      const e = r.querySelector('.laysub') || {};
      return { k: L.kind + (L.tone ? ':' + L.tone : ''), on: r.classList.contains('on'), sub: e.textContent || '', cut: e.scrollWidth > e.clientWidth + 1 };
    });
  }, pick);
  await makeWork('line');
  let s = await rows();
  const focusSub = s.find(x => x.k === 'tone:focus');
  check(focusSub && !focusSub.on && focusSub.sub === HINT, '集中線の行の補足に、下に描くことが出る', JSON.stringify(s));
  check(s.filter(x => x.sub.includes(HINT)).length === 1, 'ほかの行には出ない', JSON.stringify(s));
  // 不透明度を変えると、補足に続けて出る
  await page.evaluate(() => { state.panels[0].layers.find(L => L.tone === 'focus').opacity = 60; });
  s = await rows();
  const op = s.find(x => x.k === 'tone:focus') || {};
  check(op.sub === `${HINT}・不透明度 60%`, '不透明度は補足に続けて出る', JSON.stringify(op));
  check(String(op.sub).startsWith(HINT) && op.cut === false, '補足は切らずに折り返す（欄の幅に収まる）', JSON.stringify(op));
  // 選んだ行（不透明度は欄に出る）にも補足が出る
  s = await rows('focus');
  const on = s.find(x => x.k === 'tone:focus') || {};
  check(on.on && on.sub === HINT, '選んだ集中線の行にも補足が出る（不透明度は欄に出る）', JSON.stringify(on));
  // 集中線を一番下へ動かすと、並びどおりに描くので補足は出ない
  await page.evaluate(() => { const ls = state.panels[0].layers, j = ls.findIndex(L => L.tone === 'focus'); ls.unshift(...ls.splice(j, 1)); });
  s = await rows();
  check(s.every(x => !x.sub.includes(HINT)), '集中線が一番下なら補足は出ない', JSON.stringify(s));
  // 網点（ほかのトーン）には出ない
  await page.evaluate(async () => { await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: 'dotM' }); });
  s = await rows();
  check(s.some(x => x.k === 'tone:dotM') && s.every(x => !x.sub.includes(HINT)), '網点の行には出ない', JSON.stringify(s));
  // 訳：7言語にあり、英語の画面で訳が出る
  await makeWork('line');
  const tr = await page.evaluate(h => {
    const names = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].map(l => (I18N[l] || {})[h] || '');
    const p = state.panels[0], id = p.layers.find(L => L.tone === 'focus').id;
    setLang('en'); state.sel = { kind: 'panel', i: 0 }; syncInspector(); state.selLayer = p.layers.find(L => L.kind === 'figure').id; render();
    const r = document.querySelector(`#layers .lay[data-layer="${id}"] .laysub`);
    const en = r ? r.textContent : '';
    setLang('ja');
    return { names, en };
  }, HINT);
  check(tr.names.every(n => n && n !== HINT), '補足の訳が7言語にある', tr.names.join(' / '));
  check(tr.en === 'Drawn under mannequins, bubbles and sound effects', '英語の画面で、補足に訳が出る', tr.en);
}

check(errs.length === 0, '画面の例外なし', errs.slice(0, 3).join(' / '));
await browser.close();
if (!process.env.KOMA_KEEP_TMP) fs.rmSync(tmp, { recursive: true, force: true });   // KOMA_KEEP_TMP=1 で比べた画像を残す
else console.log(`比べた画像: ${tmp}`);
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
