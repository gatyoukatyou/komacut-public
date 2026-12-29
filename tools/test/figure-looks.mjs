/*
 * 人形の表示「トゥーン」「青鉛筆」の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-looks.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 表：表示の表にトゥーン・青鉛筆があり、人形の欄とポーズ編集の選択肢も表から作る。名前は7言語
 * - B. トゥーン（Pillow）：同じ人形を線画・シルエット・陰影・トゥーンで書き出して比べる。
 *      線画の線はトゥーンでも黒いまま。トゥーンの黒い画素は線画の線の上だけ（隠れた線は出ない）。
 *      線の無い所は、明るい色と影の色の2段だけ（陰影はなだらか）
 * - C. 青鉛筆（Pillow）：線画の線は青で描き、黒い画素は無い。中は淡い青でなだらか
 * - D. WebGL が無いとき：トゥーンは線画と同じ絵、青鉛筆は線画を青で描く
 * - E. 書き出しと保存：動くコマの HTML でも同じ見え方。命令・保存・作品の仕様で使え、知らない表示は断る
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'figure-looks-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// 線画 L・シルエット S と比べる。人形の中（シルエットを縮めた所）から線のまわりを除いた所を「中」とする
const LOOK = `
import json, sys
from PIL import Image, ImageFilter
L, S, X = (Image.open(f).convert('RGB') for f in sys.argv[1:4]); b = tuple(json.loads(sys.argv[4]))
L, S, X = L.crop(b), S.crop(b), X.crop(b); w, h = L.size
g = lambda im: im.convert('L')
line = g(L).point(lambda v: 255 if v < 60 else 0)
near = line.filter(ImageFilter.MaxFilter(7))
sil = g(S).point(lambda v: 255 if v < 80 else 0).filter(ImageFilter.MinFilter(7))
lp, np_, sp, xp, xg = line.load(), near.load(), sil.load(), X.load(), g(X).load()
n_line = keep = n_dark = on_line = blue = black = 0; inner = []
for y in range(h):
    for x in range(w):
        r, gg, bb = xp[x, y]
        if lp[x, y]:
            n_line += 1; keep += xg[x, y] < 60; blue += (bb - r > 60 and bb > 120)
        if xg[x, y] < 60:
            n_dark += 1; on_line += np_[x, y] > 0
        if max(r, gg, bb) < 80: black += 1
        if sp[x, y] and not np_[x, y]: inner.append((r, gg, bb))
lv = [round((r * 299 + gg * 587 + bb * 114) / 1000) for r, gg, bb in inner]
two = json.loads(sys.argv[5]) if len(sys.argv) > 5 else None
out = { 'line': n_line, 'keep': round(keep / max(n_line, 1), 4), 'blue': round(blue / max(n_line, 1), 4), 'dark': n_dark,
        'onLine': round(on_line / max(n_dark, 1), 4), 'black': black, 'inner': len(lv),
        'mean': [round(sum(c[i] for c in inner) / max(len(inner), 1), 1) for i in range(3)],
        'levels': len(set(v // 4 for v in lv)) }
if two:
    hit = [sum(1 for v in lv if abs(v - t) <= 10) for t in two]
    out['two'] = round(sum(hit) / max(len(lv), 1), 4); out['each'] = [round(v / max(len(lv), 1), 4) for v in hit]
print(json.dumps(out))
`;
// 2枚の絵の違い（0〜1）と、違う画素の数（大きさが違えば A に合わせる）
const DIFF = `
import json, sys
from PIL import Image, ImageChops
A, B = (Image.open(f).convert('RGB') for f in sys.argv[1:3]); b = tuple(json.loads(sys.argv[3]))
if B.size != A.size: B = B.resize(A.size, Image.BILINEAR)
h = ImageChops.difference(A.crop(b), B.crop(b)).convert('L').histogram(); n = sum(h)
print(json.dumps({ 'mean': round(sum(i * v for i, v in enumerate(h)) / (n * 255), 5), 'px': sum(h[32:]) }))
`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await ctx.route(/^https?:/, r => r.abort());
const errs = [];
const page = await ctx.newPage(); collectPageErrors(page, errs);
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

console.log('--- A. 表 ---');
{
  const r = await page.evaluate(() => {
    const m = Object.fromEntries(FIG_MODES);
    const chips = id => [...document.querySelectorAll(`#${id} [data-fig-mode], #${id} [data-figedit-mode]`)].map(b => b.dataset.figMode || b.dataset.figeditMode);
    const names = k => ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].map(l => (I18N[l] || {})[k] || '');
    return { toon: m.toon, pencil: m.pencil, looks: typeof FIG_LOOKS === 'object' && !!FIG_LOOKS.toon && !!FIG_LOOKS.pencil,
      modes: FIG_MODES.map(x => x[0]), fig: chips('fig-modes'), edit: chips('figedit-modes'), nt: names('トゥーン'), np: names('青鉛筆') };
  });
  check(r.toon === 'トゥーン' && r.pencil === '青鉛筆' && r.looks, '表示の表にトゥーン・青鉛筆がある', JSON.stringify({ toon: r.toon, pencil: r.pencil, looks: r.looks }));
  check(r.fig.join() === r.modes.join() && r.edit.join() === r.modes.join(), '人形の欄とポーズ編集の表示の選択肢は、表から作る（同じ並び）', JSON.stringify({ fig: r.fig, edit: r.edit }));
  check([...r.nt, ...r.np].every(n => n && n !== 'トゥーン' && n !== '青鉛筆'), '名前の訳が7言語にある', [...r.nt, ...r.np].join(' / '));
  const en = await page.evaluate(() => {
    setLang('en');
    const t = k => { const b = document.querySelector(`#fig-modes [data-fig-mode="${k}"]`); return b ? b.textContent : ''; };
    const out = [t('toon'), t('pencil')]; setLang('ja'); return out;
  });
  check(en[0] === 'Toon' && en[1] === 'Blue pencil', '英語の画面で、表示の選択肢に訳が出る', en.join(' / '));
}

// 人形1体のコマを、表示を変えて書き出す。nogl で WebGL を使えなくする
const shoot = (mode, nogl = false) => page.evaluate(async ({ mode, nogl }) => {
  await KomaAPI.call('project', { action: 'clear' });
  await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
  const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id, preset: 'stand', model: 'dora' });
  const s = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, mode });
  const keep = { gl: FIG3D_GL.gl, none: FIG3D_GL.none };
  if (nogl){ FIG3D_GL.gl = null; FIG3D_GL.none = true; }
  try {
    const b = bbox(panelShape(0));
    return { ok: s.ok, code: s.error && s.error.code, png: (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl,
      box: [Math.round(b.x + 20), Math.round(b.y + 20), Math.round(b.x + b.w - 20), Math.round(b.y + b.h - 20)] };
  } finally { if (nogl){ FIG3D_GL.gl = keep.gl; FIG3D_GL.none = keep.none; } }
}, { mode, nogl });
const shots = {};
for (const m of ['line', 'silhouette', 'shaded', 'toon', 'pencil']) shots[m] = await shoot(m);
const F = Object.fromEntries(Object.entries(shots).map(([m, s]) => [m, save(`${m}.png`, s.png)]));
const box = JSON.stringify(shots.line.box);
const toonLv = await page.evaluate(() => typeof FIG_LOOKS === 'object' ? [FIG_LOOKS.toon.color, FIG_LOOKS.toon.shade].map(c => Math.round((c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 * 255)) : [247, 160]);

console.log('--- B. トゥーン ---');
{
  check(shots.toon.ok && shots.pencil.ok, '命令（figure set）でトゥーン・青鉛筆を選べる', [shots.toon.code, shots.pencil.code].filter(Boolean).join(','));
  const t = py(LOOK, [F.line, F.silhouette, F.toon, box, JSON.stringify(toonLv)]);
  const s = py(LOOK, [F.line, F.silhouette, F.shaded, box, JSON.stringify(toonLv)]);
  check(t.line > 3000 && t.inner > 20000, '前提：線画の線と人形の中を取れる', JSON.stringify({ line: t.line, inner: t.inner }));
  check(t.keep >= 0.95, '線画の線は、トゥーンでも黒いまま', JSON.stringify({ keep: t.keep }));
  check(t.onLine >= 0.97, 'トゥーンの黒い画素は線画の線の上だけ（隠れた線は出ない）', JSON.stringify({ dark: t.dark, onLine: t.onLine }));
  check(t.two >= 0.9 && t.each.every(v => v >= 0.05), '線の無い所は、明るい色と影の色の2段（どちらも 5% 以上）', JSON.stringify({ two: t.two, each: t.each, levels: t.levels }));
  check(s.two < 0.6, '比べる：陰影はなだらか（2段に分かれない。今までどおり）', JSON.stringify({ two: s.two, levels: s.levels }));
}

console.log('--- C. 青鉛筆 ---');
{
  const p = py(LOOK, [F.line, F.silhouette, F.pencil, box]);
  check(p.blue >= 0.9, '線画の線を青で描く', JSON.stringify({ blue: p.blue }));
  check(p.black === 0, '黒い画素は無い（線も持ち物も青）', String(p.black));
  const [r, g, b] = p.mean;
  check(r > 200 && b - r >= 4 && b - r <= 60 && p.levels >= 8, '中は淡い青でなだらか', JSON.stringify({ mean: p.mean, levels: p.levels }));
}

console.log('--- D. WebGL が無いとき ---');
{
  const t0 = await shoot('toon', true), p0 = await shoot('pencil', true);
  const d = py(DIFF, [F.line, save('toon-nogl.png', t0.png), box]);
  check(d.px === 0, 'トゥーンは線画と同じ絵になる', JSON.stringify(d));
  const p = py(LOOK, [F.line, F.silhouette, save('pencil-nogl.png', p0.png), box]);
  check(p.blue >= 0.9 && p.black === 0, '青鉛筆は線画を青で描く', JSON.stringify({ blue: p.blue, black: p.black }));
}

console.log('--- E. 書き出しと保存 ---');
{
  // 動くコマの HTML：開いて、描かれたキャンバスを書き出しの PNG と比べる
  await shoot('toon');
  const html = save('m.html', (await page.evaluate(() => KomaAPI.call('export', { what: 'html', inline: true }))).dataUrl);
  const hp = await ctx.newPage(); const herrs = []; collectPageErrors(hp, herrs);
  await hp.goto(pathToFileURL(html).href);
  await hp.waitForFunction(() => { const c = document.querySelector('canvas'); return c && c.width > 0; });
  await hp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const shot = await hp.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
  await hp.close();
  const d = py(DIFF, [F.toon, save('m-html.png', shot), box]);
  check(d.mean < 0.01 && herrs.length === 0, '動くコマの HTML でも同じ見え方', JSON.stringify({ d, herrs }));

  const r = await page.evaluate(async () => {
    const id = state.panels[0].layers.find(L => L.kind === 'figure').id;
    const set = await KomaAPI.call('figure', { action: 'set', layerId: id, mode: 'pencil' });
    const bad = await KomaAPI.call('figure', { action: 'set', layerId: id, mode: 'glow' });
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: saved });
    const loaded = state.panels[0].layers.find(L => L.kind === 'figure').mode;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const sp = await KomaAPI.call('applySpec', spec);
    const after = state.panels[0].layers.find(L => L.kind === 'figure');
    return { set: set.ok, bad: bad.ok === false && bad.error && bad.error.code, loaded, sp: sp.ok, specMode: after && after.mode,
      inSpec: JSON.stringify(spec).includes('"pencil"') };
  });
  check(r.set && r.loaded === 'pencil', '保存して開き直しても表示が残る', JSON.stringify({ set: r.set, loaded: r.loaded }));
  check(r.sp && r.inSpec && r.specMode === 'pencil', '作品の仕様（spec）で読み書きできる', JSON.stringify({ sp: r.sp, inSpec: r.inSpec, mode: r.specMode }));
  check(!!r.bad, '知らない表示は断る', String(r.bad));
}

check(errs.length === 0, '画面の例外なし', errs.slice(0, 3).join(' / '));
await browser.close();
if (!process.env.KOMA_KEEP_TMP) fs.rmSync(tmp, { recursive: true, force: true });   // KOMA_KEEP_TMP=1 で比べた画像を残す
else console.log(`比べた画像: ${tmp}`);
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
