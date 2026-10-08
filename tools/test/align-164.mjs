/** 吹き出しの文字の揃え（#164 の 4）と、文字サイズの対数の目盛り（#164 の 3）の試験。
 * 要望：「セリフの文字を左揃え中央揃え、右揃え、上付き、下つきなどバランス調整したい」
 *        「最小文字、最大文字のバランスを取りたい」→ 決定：上限 400 のまま、目盛りを対数にして小さい側を細かく
 * A. 描き方（画素）：横書きの横の揃え（左・中央・右）と縦の揃え（上・中・下）。縦書きの各列の上寄せ・下寄せと、列のまとまりの位置
 * B. 欄：「文字」パレットの横の揃え・縦の揃え。押すと変わり、中央に戻すと値を持たない。元に戻すは1段。欄は今の値を映す
 * C. 操作層・spec・保存：balloon set（値・範囲外・描き文字は断る）・state detail（既定は出さない）・spec の往復・applySpec の検査・作業ファイル
 * D. 文字サイズの目盛り：つまみは 0〜1000、値は 10〜400。小さい側が細かい。−／＋・数字の欄は値のまま1ずつ・ちょうどの値
 * E. 英語の画面・MCP の引数
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/align-164.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => {
    // 吹き出しの枠の中で、文字の画素がある範囲（紙面の座標）
    window.__ink = async (id) => {
      state.sel = null; renderTo(canvas.getContext('2d'), false, state.paper);
      const o = state.objects.find(x => x.id === id), x = canvas.getContext('2d', { willReadFrequently: true });
      const x0 = Math.ceil(o.x + 6), y0 = Math.ceil(o.y + 6), w = Math.floor(o.w - 12), h = Math.floor(o.h - 12);
      const d = x.getImageData(x0, y0, w, h).data; let L = 1e9, R = -1, T = 1e9, B = -1;
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++){ const i = (yy * w + xx) * 4; if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90){ L = Math.min(L, xx); R = Math.max(R, xx); T = Math.min(T, yy); B = Math.max(B, yy); } }
      render(); return { L: L + x0, R: R + x0, T: T + y0, B: B + y0, cx: o.x + o.w / 2, cy: o.y + o.h / 2 };
    };
  });

  console.log('--- A. 描き方 ---');
  const a = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one' });
    // 枠線が文字の画素に混ざらないよう、枠の無い「文字だけ」で測る
    const add = await KomaAPI.call('balloon', { action: 'add', type: 'text', text: 'あい\nうえおかきくけ' });
    const id = add.balloonId;
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, x: 200, y: 300, w: 520, h: 420, size: 30 });
    const out = {};
    for (const h of ['left', 'center', 'right']) for (const v of ['top', 'middle', 'bottom']){
      await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignH: h, alignV: v });
      out[h + '/' + v] = await __ink(id);
    }
    // 縦書き
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, vertical: true, alignH: 'center', alignV: 'middle' });
    const vt = {};
    for (const [h, v] of [['center', 'top'], ['center', 'middle'], ['center', 'bottom'], ['left', 'middle'], ['right', 'middle']]){
      await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignH: h, alignV: v });
      vt[h + '/' + v] = await __ink(id);
    }
    return { out, vt };
  });
  const O = a.out;
  check(O['left/middle'].L < O['center/middle'].L - 30 && O['right/middle'].R > O['center/middle'].R + 30, '横書き：横の揃えで、文字が左・右へ寄る', JSON.stringify([O['left/middle'].L, O['center/middle'].L, O['right/middle'].R, O['center/middle'].R]));
  check(O['center/top'].T < O['center/middle'].T - 20 && O['center/bottom'].B > O['center/middle'].B + 20, '横書き：縦の揃えで、文字のまとまりが上・下へ寄る', JSON.stringify([O['center/top'].T, O['center/middle'].T, O['center/bottom'].B, O['center/middle'].B]));
  check(Math.abs((O['center/middle'].L + O['center/middle'].R) / 2 - O['center/middle'].cx) < 4, '中央・中央は枠の真ん中（以前と同じ）', JSON.stringify(O['center/middle']));
  const V = a.vt;
  check(V['center/top'].T < V['center/middle'].T - 20 && V['center/bottom'].B > V['center/middle'].B + 20, '縦書き：縦の揃えで、各列が上寄せ（天付き）・下寄せになる', JSON.stringify([V['center/top'].T, V['center/middle'].T, V['center/bottom'].B]));
  check(V['left/middle'].L < V['center/middle'].L - 30 && V['right/middle'].R > V['center/middle'].R + 30, '縦書き：横の揃えで、列のまとまりが左・右へ寄る', JSON.stringify([V['left/middle'].L, V['center/middle'].L, V['right/middle'].R]));

  console.log('--- B. 欄 ---');
  await page.evaluate(async () => {
    const i = state.objects.length - 1;
    await KomaAPI.call('balloon', { action: 'set', balloonId: state.objects[i].id, vertical: false, alignH: 'center', alignV: 'middle' });
    state.sel = { kind: 'obj', i }; syncInspector(); render();
  });
  const chips = () => page.evaluate(() => ({ h: [...document.querySelectorAll('#o-alignh button.on')].map(b => b.dataset.v), v: [...document.querySelectorAll('#o-alignv button.on')].map(b => b.dataset.v),
    pal: document.getElementById('o-alignh').closest('.palette').id, o: (({ alignH, alignV }) => ({ alignH, alignV }))(state.objects[state.sel.i]), undo: undoStack.length }));
  const b0 = await chips();
  await page.click('#o-alignh button[data-v="right"]'); await page.click('#o-alignv button[data-v="bottom"]'); await nextFrames(page);
  const b1 = await chips();
  await page.click('#o-alignh button[data-v="center"]'); await nextFrames(page);
  const b2 = await chips();
  check(b0.pal === 'pal-text' && JSON.stringify([b0.h, b0.v]) === JSON.stringify([['center'], ['middle']]), '「文字」パレットに横の揃え・縦の揃え。既定は中央・中央', JSON.stringify(b0));
  check(b1.o.alignH === 'right' && b1.o.alignV === 'bottom' && JSON.stringify([b1.h, b1.v]) === JSON.stringify([['right'], ['bottom']]) && b1.undo === b0.undo + 2, '押すと変わり、欄が今の値を映す。元に戻すは1回に1段', JSON.stringify(b1));
  check(b2.o.alignH === undefined && b2.o.alignV === 'bottom', '中央に戻すと値を持たない（既定）', JSON.stringify(b2.o));

  console.log('--- C. 操作層・spec・保存 ---');
  const c = await page.evaluate(async () => {
    const out = {};
    const id = state.objects[state.objects.length - 1].id;
    out.set = (await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignH: 'left', alignV: 'top' })).ok;
    out.bad = [await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignH: 'justify' }), await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignV: 'up' })].map(r => r.ok === false && r.error.code);
    const fx = await KomaAPI.call('balloon', { action: 'add', type: 'fx', text: 'ドン' });
    out.fx = (await KomaAPI.call('balloon', { action: 'set', balloonId: fx.balloonId, alignH: 'left' })).error?.code;
    const det = (await KomaAPI.call('state', { detail: true })).balloons;
    out.detail = det.filter(x => x.id === id).map(x => [x.alignH, x.alignV])[0];
    out.detailDefault = det.filter(x => x.id !== id).every(x => !('alignH' in x) && !('alignV' in x));
    const sp = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const all = [...sp.pages.flatMap(pg => (pg.panels || []).flatMap(p => p.balloons || [])), ...sp.pages.flatMap(pg => pg.looseBalloons || [])];
    const mine = all.find(x => x.id === id); out.spec = mine && [mine.alignH, mine.alignV];
    out.applied = (await KomaAPI.call('applySpec', sp)).ok;
    const o2 = state.objects.find(x => x.id === id); out.after = o2 && [o2.alignH, o2.alignV];
    const bad = JSON.parse(JSON.stringify(sp)); const t = [...bad.pages.flatMap(pg => (pg.panels || []).flatMap(p => p.balloons || [])), ...bad.pages.flatMap(pg => pg.looseBalloons || [])].find(x => x.id === id); t.alignV = 'up';
    out.badSpec = (await KomaAPI.call('applySpec', bad)).error?.code;
    const saved = await KomaAPI.call('project', { action: 'save' });
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, alignH: 'center', alignV: 'middle' });
    await KomaAPI.call('project', { action: 'load', data: saved.data });
    const o3 = state.objects.find(x => x.id === id); out.loaded = o3 && [o3.alignH, o3.alignV];
    return out;
  });
  check(c.set && JSON.stringify(c.bad) === JSON.stringify(['BAD_BALLOON_ALIGN', 'BAD_BALLOON_ALIGN']) && c.fx === 'BAD_BALLOON_ALIGN', 'balloon set で変えられ、決まった値以外と描き文字は断る', JSON.stringify(c));
  check(JSON.stringify(c.detail) === JSON.stringify(['left', 'top']) && c.detailDefault, 'state detail に出る（既定の吹き出しには出さない。以前の結果と同じ形）', JSON.stringify(c));
  check(JSON.stringify(c.spec) === JSON.stringify(['left', 'top']) && c.applied && JSON.stringify(c.after) === JSON.stringify(['left', 'top']), 'spec に書き出し、applySpec で読み戻しても残る', JSON.stringify(c));
  check(c.badSpec === 'BAD_BALLOON_ALIGN' && JSON.stringify(c.loaded) === JSON.stringify(['left', 'top']), 'applySpec も決まった値以外を断る。作業ファイルに入る', JSON.stringify(c));

  console.log('--- D. 文字サイズの目盛り ---');
  await page.evaluate(() => { const i = state.objects.findIndex(o => o.type === 'text'); state.sel = { kind: 'obj', i }; syncInspector(); render(); });
  const d0 = await page.evaluate(() => { const el = document.getElementById('o-size'), num = el.closest('.row').querySelector('.ninp');
    const size = state.objects[state.sel.i].size;
    return { min: el.min, max: el.max, nmin: num.min, nmax: num.max, pos: +el.value, want: logSliderPos('balloonSize', size), shown: num.value, size }; });
  check(d0.pos === d0.want && d0.shown === String(d0.size), '吹き出しを選ぶと、つまみの位置と数字の欄が今の大きさに合う', JSON.stringify(d0));
  check(d0.min === '0' && d0.max === '1000' && d0.nmin === '10' && d0.nmax === '400', 'つまみの位置は 0〜1000、値（数字の欄）は 10〜400（上限は今までどおり）', JSON.stringify(d0));
  const at = pos => page.evaluate(p => { const el = document.getElementById('o-size'); el.value = String(p); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return state.objects[state.sel.i].size; }, pos);
  const s0 = await at(0), s25 = await at(250), s50 = await at(500), s100 = await at(1000);
  check(s0 === 10 && s100 === 400 && s25 < 30 && s50 < 70, '目盛りは対数：左端 10・右端 400、真ん中でも 70 未満（小さい側を細かく動かせる）', JSON.stringify({ s0, s25, s50, s100 }));
  const fine = await page.evaluate(() => { const seen = new Set(); const el = document.getElementById('o-size'); for (let p = 0; p <= 1000; p++){ el.value = String(p); seen.add(sliderValue(el)); } return { small: [...seen].filter(v => v <= 40).length, big: [...seen].filter(v => v >= 300).length }; });
  check(fine.small >= 30, '10〜40 のどの大きさにも、つまみで届く', JSON.stringify(fine));
  const e1 = await page.evaluate(() => { const row = document.getElementById('o-size').closest('.row'); const num = row.querySelector('.ninp');
    num.value = '26'; num.dispatchEvent(new Event('change', { bubbles: true })); const a = state.objects[state.sel.i].size;
    row.querySelectorAll('.nbtn')[1].click(); const b = state.objects[state.sel.i].size;
    num.value = '399'; num.dispatchEvent(new Event('change', { bubbles: true })); const c = state.objects[state.sel.i].size;
    row.querySelectorAll('.nbtn')[1].click(); const d = state.objects[state.sel.i].size;
    // 305 は、つまみの位置を通すと 304 か 306 になってしまう数（位置の刻みが大きい側）。欄で打った値はそのまま使う
    num.value = '305'; num.dispatchEvent(new Event('change', { bubbles: true })); const e = state.objects[state.sel.i].size, shown305 = num.value;
    return { a, b, c, d, e, shown: num.value, shown305 }; });
  check(e1.a === 26 && e1.b === 27 && e1.c === 399 && e1.d === 400 && e1.e === 305 && e1.shown305 === '305', '数字の欄と ＋ は、値のまま1ずつ・ちょうどの値で動く（大きい側の 399→400・つまみの刻みの間の 305 も）', JSON.stringify(e1));

  console.log('--- E. 英語・MCP ---');
  const en = await page.evaluate(() => { setLang('en'); const r = ['o-alignh', 'o-alignv'].map(id => document.getElementById(id).closest('.row').querySelector('label').textContent); setLang('ja'); return r; });
  check(JSON.stringify(en) === JSON.stringify(['Horizontal align', 'Vertical align']), '英語：欄の名前', JSON.stringify(en));
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8');
  check((mcp.match(/alignH: z\.enum\(BALLOON_ALIGN_H\)/g) || []).length >= 3 && (mcp.match(/alignV: z\.enum\(BALLOON_ALIGN_V\)/g) || []).length >= 3, 'MCP の balloon と applySpec（コマの吹き出し・ページ直置き）に同じ引数');
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
