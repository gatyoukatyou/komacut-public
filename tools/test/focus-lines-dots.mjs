/*
 * 集中線の重なり順と、極細の網点の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/focus-lines-dots.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 描く順の決まり：集中線の層は、それより下にある人形・吹き出し・描き文字（object 層）より先に描く。見えない集中線・ほかのトーンでは並びを変えない。
 *      集中線は人形も絵とみなして白で塗らない（ほかのトーンは今のまま）
 * - B. 書き出し（Pillow）：人形・吹き出し・描き文字のあるコマで、集中線を最後に選ぶ（層の並びは 人形→吹き出し→描き文字→集中線）。
 *      集中線を隠して書き出したものと比べ、吹き出しの中・描き文字は同じ、人形の線は残る、真ん中（線の届かない所）は同じ、まわりには線が増える。
 *      画像の上に重ねたコマ・コマの重なり順を変えたページ（別の描き方の経路）でも、吹き出しの中は同じ。動くコマの書き出しの並びも同じ決まり
 * - C. 保存の中身は変えない：層の並びと項目はそのまま
 * - D. 極細の網点（Pillow）：「ドット細」より粒が小さく、数が多い（同じ面積で2倍近く）。命令・作品の仕様で選べ、トーンの一覧に出る。名前は7言語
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-dots-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// A（集中線あり）と R（集中線を隠したもの）を範囲ごとに比べる。d_ は違い（0〜1）と違う画素の数、k_ は R で暗い画素のうち A でも暗い割合、
// i_ は暗い画素の割合、m_ は A の明るさの中央値。f_ は描き文字が描いた画素（R と、描き文字も隠した Z で違う画素。縁は除く）のうち、A で変わった画素の数
const COMPARE = `
import json, sys
from PIL import Image, ImageChops, ImageFilter
A = Image.open(sys.argv[1]).convert('L'); R = Image.open(sys.argv[2]).convert('L'); q = json.loads(sys.argv[3])
Z = Image.open(sys.argv[4]).convert('L') if len(sys.argv) > 4 else None
def drawn(b):
    # 縁の半透明の画素は下の線が少し透けるので、描いた範囲を2画素ずつ内側に縮めてから比べる
    m = ImageChops.difference(R.crop(b), Z.crop(b)).point(lambda v: 255 if v > 24 else 0).filter(ImageFilter.MinFilter(5)).load()
    a = A.crop(b).load(); r = R.crop(b).load(); n = k = 0
    for y in range(b[3] - b[1]):
        for x in range(b[2] - b[0]):
            if m[x, y]:
                n += 1; k += abs(a[x, y] - r[x, y]) > 24
    return { 'n': n, 'px': k }
def diff(b):
    h = ImageChops.difference(A.crop(b), R.crop(b)).histogram(); n = (b[2] - b[0]) * (b[3] - b[1])
    return { 'mean': round(sum(i * v for i, v in enumerate(h)) / (n * 255), 5), 'px': sum(h[24:]) }
def keep(b):
    a = A.crop(b).load(); r = R.crop(b).load(); n = k = 0
    for y in range(b[3] - b[1]):
        for x in range(b[2] - b[0]):
            if r[x, y] < 100:
                n += 1; k += a[x, y] < 100
    return { 'n': n, 'keep': round(k / n, 4) if n else 0 }
def ink(im, b):
    c = im.crop(b); return round(sum(c.histogram()[:128]) / ((b[2] - b[0]) * (b[3] - b[1])), 4)
def mid(b):
    h = A.crop(b).histogram(); n = sum(h); s = 0
    for i, v in enumerate(h):
        s += v
        if s * 2 >= n: return i
out = {}
for k, b in q.items():
    out[k] = diff(b) if k.startswith('d_') else keep(b) if k.startswith('k_') else mid(b) if k.startswith('m_') else drawn(b) if k.startswith('f_') else { 'a': ink(A, b), 'r': ink(R, b) }
print(json.dumps(out))
`;
// 網点の粒：範囲の中の暗い粒（つながった画素）を数え、平均と最大の画素数、暗い画素の割合を返す（縁に触れる粒は数えない）
const DOTS = `
import json, sys
from PIL import Image
b = json.loads(sys.argv[2]); im = Image.open(sys.argv[1]).convert('L').crop(tuple(b)); w, h = im.size; px = im.load()
seen = bytearray(w * h); comps = []
for y in range(h):
    for x in range(w):
        if seen[y * w + x] or px[x, y] >= 128: continue
        st = [(x, y)]; seen[y * w + x] = 1; n = 0; edge = False
        while st:
            cx, cy = st.pop(); n += 1
            if cx in (0, w - 1) or cy in (0, h - 1): edge = True
            for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                if 0 <= nx < w and 0 <= ny < h and not seen[ny * w + nx] and px[nx, ny] < 128:
                    seen[ny * w + nx] = 1; st.append((nx, ny))
        if not edge: comps.append(n)
print(json.dumps({ 'count': len(comps), 'mean': round(sum(comps) / len(comps), 2) if comps else 0, 'max': max(comps) if comps else 0,
                   'cover': round(sum(im.histogram()[:128]) / (w * h), 4) }))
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
    return {
      last: ord([F, O, O, T('focus')]), mid: ord([F, O, T('focus'), I]), first: ord([T('focus'), O, F]),
      hidden: ord([O, I, T('focus', { visible: false })]), speed: ord([F, O, T('speedH')]), dots: ord([F, O, T('dotM')]),
      tail: layerDraw({ layers: [F, O, O, T('focus')] }).t,
      overFig: toneOver([F, T('focus')], 1), overImg: toneOver([I, T('focus')], 1), overNone: toneOver([O, T('focus')], 1),
      dotFig: toneOver([F, T('dotM')], 1), speedFig: toneOver([F, T('speedH')], 1)
    };
  });
  check(!r.none, '描く順を決める関数がある');
  check(r.last === '3012' && r.tail === 2, '最後の集中線は、下にある人形・吹き出し・描き文字より先に描く（吹き出しは並びどおり、集中線の上）', JSON.stringify({ o: r.last, t: r.tail }));
  check(r.mid === '2013', '集中線の上にある層（画像）は、その後に描く', r.mid);
  check(r.first === '012' && r.hidden === '012', '集中線が一番下・見えない集中線では並びを変えない', `${r.first} ${r.hidden}`);
  check(r.speed === '012' && r.dots === '012', 'ほかのトーン（流線・網点）では並びを変えない', `${r.speed} ${r.dots}`);
  check(r.overFig === true && r.overImg === true && r.overNone === false, '集中線は人形・画像の上では白で塗らない（下が吹き出しだけなら今までどおり白で塗る）', JSON.stringify([r.overFig, r.overImg, r.overNone]));
  check(r.dotFig === false && r.speedFig === false, 'ほかのトーンは、人形の上でも今までどおり', JSON.stringify([r.dotFig, r.speedFig]));
}

// 人形・吹き出し・描き文字のあるコマに、最後に集中線を選ぶ。集中線あり／隠したもので書き出す
const makeWork = async ({ template = 'one', image = false, reorder = false } = {}) => page.evaluate(async ({ template, image, reorder }) => {
  await KomaAPI.call('project', { action: 'clear' });
  await KomaAPI.call('applyTemplate', { templateId: template, keepContent: false });
  const pid = state.panels[0].id;
  if (image) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 16;
    const x = cv.getContext('2d'); x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 16, 16);
    await KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: cv.toDataURL('image/png') });
  } else await KomaAPI.call('figure', { action: 'add', panelId: pid, preset: 'stand' });
  const b = bbox(panelShape(0));
  const bl = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'まって！' });
  const B = { x: Math.round(b.x + b.w * 0.06), y: Math.round(b.y + b.h * 0.06), w: Math.round(b.w * 0.4), h: Math.round(b.h * 0.18) };
  await KomaAPI.call('balloon', { action: 'set', balloonId: bl.balloonId, ...B, size: 48 });
  const fx = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'fx', text: 'ドン' });
  const X = { x: Math.round(b.x + b.w * 0.55), y: Math.round(b.y + b.h * 0.72), w: Math.round(b.w * 0.36), h: Math.round(b.h * 0.14) };
  await KomaAPI.call('balloon', { action: 'set', balloonId: fx.balloonId, ...X, size: 140 });
  const s = await KomaAPI.call('setPanel', { panelId: pid, bg: 'focus' });
  if (image) await KomaAPI.call('setPanel', { panelId: pid, bgFront: true });   // 画像があると集中線は画像の下に入るので、絵の上に出す
  if (reorder) await KomaAPI.call('pages', { action: 'moveElement', elementId: pid, dir: 1 });   // コマの重なり順を変える（別の描き方の経路）
  const p = state.panels[0], els = P().elements || [];
  const canonical = els.every((el, i) => { const c = canonicalElements(P())[i]; return c && el.t === c.t && el.id === c.id; });
  const order = p.layers.map(L => L.kind + (L.tone ? ':' + L.tone : ''));
  const keys = p.layers.map(L => Object.keys(L).sort().join(','));
  const saved = (await KomaAPI.call('project', { action: 'save' })).data;
  const A = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const savedAfter = (await KomaAPI.call('project', { action: 'save' })).data;
  const t = p.layers.find(L => L.kind === 'tone' && L.tone === 'focus'); if (t) t.visible = false;
  const R = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const fl = p.layers.find(L => L.kind === 'object' && L.objectId === fx.balloonId); if (fl) fl.visible = false;
  const Z = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  if (fl) fl.visible = true; if (t) t.visible = true;
  return { ok: s.ok, order, keys, sameSave: saved === savedAfter, canonical, A, R, Z, box: { x: b.x, y: b.y, w: b.w, h: b.h }, B, X };
}, { template, image, reorder });
const inset = (r, f) => [Math.round(r.x + r.w * f), Math.round(r.y + r.h * f), Math.round(r.x + r.w * (1 - f)), Math.round(r.y + r.h * (1 - f))];

console.log('--- B. 書き出し（人形のコマ） ---');
{
  const w = await makeWork();
  const A = save('fig-a.png', w.A), R = save('fig-r.png', w.R), Z = save('fig-z.png', w.Z);
  const b = w.box, cx = b.x + b.w / 2, cy = b.y + b.h / 2, half = Math.hypot(b.w, b.h) * 0.13 / Math.SQRT2;   // 線は対角線の 14% より外から
  const q = {
    d_balloon: inset(w.B, 0.2), f_fx: inset(w.X, 0),
    d_center: [Math.round(cx - half), Math.round(cy - half), Math.round(cx + half), Math.round(cy + half)],
    k_figure: [Math.round(cx - b.w * 0.18), Math.round(b.y + b.h * 0.08), Math.round(cx + b.w * 0.18), Math.round(b.y + b.h * 0.7)],
    i_ring: [Math.round(b.x + 8), Math.round(b.y + b.h * 0.45), Math.round(b.x + b.w * 0.2), Math.round(b.y + b.h * 0.6)]
  };
  const r = py(COMPARE, [A, R, JSON.stringify(q), Z]);
  check(w.ok && w.order.join('>') === 'figure>object>object>tone:focus', '前提：層の並びは 人形→吹き出し→描き文字→集中線', w.order.join('>'));
  check(r.d_balloon.px === 0, '吹き出しの中に集中線が入らない（隠したものと同じ）', JSON.stringify(r.d_balloon));
  check(r.f_fx.n > 2000 && r.f_fx.px === 0, '描き文字に集中線が重ならない（描き文字が描いた画素は、集中線を隠したものと同じ）', JSON.stringify(r.f_fx));
  check(r.k_figure.n > 200 && r.k_figure.keep >= 0.98, '人形の線が残る（白で塗らない）', JSON.stringify(r.k_figure));
  check(r.d_center.px === 0, '真ん中（線の届かない所）は透けている（隠したものと同じ）', JSON.stringify(r.d_center));
  check(r.i_ring.a > r.i_ring.r + 0.05, 'まわりには集中線が描かれる', JSON.stringify(r.i_ring));
  check(w.sameSave, '書き出しても保存の中身は変わらない');
  check(w.keys.every(k => !/draw|order/i.test(k)), '層に新しい項目は足さない', JSON.stringify(w.keys));

  // 動くコマの書き出し（HTML・GIF・動画）の並び：集中線は吹き出し・描き文字より先、白で塗らない
  const m = await page.evaluate(() => {
    const d = movingPageData();
    return d.items.map(it => it.k === 'tone' ? `tone:${it.tone}:${it.mode}` : it.k);
  });
  const ti = m.findIndex(k => k.startsWith('tone:focus')), last = m.lastIndexOf('img');
  check(ti >= 0 && m[ti] === 'tone:focus:over' && m.slice(ti + 1).filter(k => k === 'img').length >= 2 && last > ti,
    '動くコマの書き出しでも、集中線は吹き出し・描き文字より先に描き、白で塗らない', m.join(' '));
}

console.log('--- B. 書き出し（画像の上に重ねたコマ・重なり順を変えたページ） ---');
{
  const w = await makeWork({ image: true });
  const A = save('img-a.png', w.A), R = save('img-r.png', w.R), Z = save('img-z.png', w.Z);
  const b = w.box;
  const r = py(COMPARE, [A, R, JSON.stringify({ d_balloon: inset(w.B, 0.2), f_fx: inset(w.X, 0),
    m_ring: [Math.round(b.x + 8), Math.round(b.y + b.h * 0.45), Math.round(b.x + b.w * 0.2), Math.round(b.y + b.h * 0.6)] }), Z]);
  check(w.order.join('>') === 'image>object>object>tone:focus', '前提：層の並びは 画像→吹き出し→描き文字→集中線', w.order.join('>'));
  check(r.d_balloon.px === 0 && r.f_fx.n > 2000 && r.f_fx.px === 0, '画像の上でも、吹き出しの中・描き文字に集中線が入らない', JSON.stringify([r.d_balloon, r.f_fx]));
  check(r.m_ring > 120 && r.m_ring < 200, '画像は透けて見える（白で塗らない）', `中央値 ${r.m_ring}`);

  const v = await makeWork({ template: 'tb', reorder: true });
  const A2 = save('re-a.png', v.A), R2 = save('re-r.png', v.R), Z2 = save('re-z.png', v.Z);
  const r2 = py(COMPARE, [A2, R2, JSON.stringify({ d_balloon: inset(v.B, 0.2), f_fx: inset(v.X, 0) }), Z2]);
  check(!v.canonical, '前提：コマの重なり順を変えたページ', JSON.stringify(v.canonical));
  check(r2.d_balloon.px === 0 && r2.f_fx.n > 1000 && r2.f_fx.px === 0, '重なり順を変えたページでも、吹き出しの中・描き文字に集中線が入らない', JSON.stringify([r2.d_balloon, r2.f_fx]));
}

console.log('--- C. 開いた作品（保存の中身はそのまま） ---');
{
  // 集中線を吹き出しの上に置いた作品を保存し、開き直す。並びは保存したまま、描くときだけ吹き出しを上にする
  const r = await page.evaluate(async () => {
    const before = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: before });
    const again = (await KomaAPI.call('project', { action: 'save' })).data;
    const p = JSON.parse(again).pages[0].panels[0];
    return { same: before === again, order: p.layers.map(L => L.kind + (L.tone ? ':' + L.tone : '')).join('>') };
  });
  check(r.same && r.order.endsWith('tone:focus'), '開き直して保存しても中身は同じ（層の並びは保存したまま）', r.order);
}

console.log('--- D. 極細の網点 ---');
{
  const r = await page.evaluate(async () => {
    const out = {};
    for (const k of ['dotS', 'dotXS']) {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
      const s = await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: k });
      const b = bbox(panelShape(0));
      out[k] = { ok: s.ok, code: s.error && s.error.code, png: (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl,
        box: [Math.round(b.x + b.w * 0.3), Math.round(b.y + b.h * 0.3), Math.round(b.x + b.w * 0.3) + 240, Math.round(b.y + b.h * 0.3) + 240] };
    }
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const sp = await KomaAPI.call('applySpec', spec);
    const after = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: saved });
    const t = TONES.find(x => x[0] === 'dotXS'), g = TONE_GROUPS.find(x => x[1].includes('dotXS'));
    const chip = document.querySelector('#bg-chips .tone[data-bg="dotXS"]');
    const names = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].map(l => (I18N[l] || {})['ドット極細'] || '');
    return { out, label: t && t[1], group: g && g[0], afterS: g && g[1][g[1].indexOf('dotXS') - 1], chip: !!chip, names, sp: sp.ok,
      spec: JSON.stringify(after).includes('"dotXS"'), loaded: (state.panels[0].layers || []).some(L => L.kind === 'tone' && L.tone === 'dotXS') };
  });
  check(r.out.dotXS.ok, '命令（setPanel）で極細の網点を選べる', r.out.dotXS.code || '');
  const S = py(DOTS, [save('dotS.png', r.out.dotS.png), JSON.stringify(r.out.dotS.box)]);
  const X = py(DOTS, [save('dotXS.png', r.out.dotXS.png), JSON.stringify(r.out.dotXS.box)]);
  check(S.count > 300, '前提：ドット細の粒を数えられる', JSON.stringify(S));
  check(X.count >= S.count * 1.8, '同じ面積で、粒の数がドット細の 1.8 倍以上', `極細 ${X.count}・細 ${S.count}`);
  check(X.mean > 0 && X.mean <= S.mean * 0.75 && X.max < S.mean, '粒がドット細より小さい', `平均 ${X.mean}（細 ${S.mean}）・最大 ${X.max}`);
  check(X.cover > 0.1 && X.cover < 0.3, '濃さは網点の範囲（暗い画素 10〜30%）', String(X.cover));
  check(r.label === 'ドット極細' && r.group === '網・柄' && r.afterS === 'dotS' && r.chip, 'トーンの一覧の「網・柄」に、ドット細の次に出る', JSON.stringify({ label: r.label, group: r.group, chip: r.chip }));
  check(r.sp && r.spec && r.loaded, '作品の仕様（spec）で読み書きでき、保存して開き直しても残る', JSON.stringify({ sp: r.sp, spec: r.spec, loaded: r.loaded }));
  check(r.names.every(n => n && n !== 'ドット極細'), '名前の訳が7言語にある', r.names.join(' / '));
  const en = await page.evaluate(() => {
    setLang('en');
    const s = document.querySelector('#bg-chips .tone[data-bg="dotXS"] span');
    const text = s ? s.textContent : '';
    setLang('ja');
    return text;
  });
  check(en === 'Dots extra fine', '英語の画面で、トーンの一覧に訳が出る', en);
}

check(errs.length === 0, '画面の例外なし', errs.slice(0, 3).join(' / '));
await browser.close();
if (!process.env.KOMA_KEEP_TMP) fs.rmSync(tmp, { recursive: true, force: true });   // KOMA_KEEP_TMP=1 で比べた画像を残す
else console.log(`比べた画像: ${tmp}`);
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
