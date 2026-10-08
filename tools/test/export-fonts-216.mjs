/** 書き出す前に、書き出すページの Web 書体が届くのを待つ（Komacut #216）。
 * 書き出しはページを切り替えてすぐ描いていたので、表示していないページの Web 書体は代わりの書体で書き出されていた。
 * 動くコマの HTML も、文字を書き出す時点の書体で画像に焼き込むので、同じ問題があった。
 * A. 表示していないページ（2ページ目）の書体も、書き出しで使われる：PNG（ページ指定）・ZIP・動くコマの HTML。
 *    「書き出した画像」と「そのページを一度表示してから書き出した画像」が同じになる（直す前は違った）
 * B. 書体が届かないときは、上限（EXPORT_LIMITS.fontWaitMs）で止め、代わりの書体で書き出し、fontsMissing とお知らせで知らせる
 * Google Fonts には接続しない：書体の CSS と書体ファイルの要求に、試験用の欧文書体を返す（fonts.mjs と同じ方法）。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/export-fonts-216.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const TEST_FONT = [process.env.KOMA_TEST_FONT, '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', '/System/Library/Fonts/Supplemental/Georgia.ttf'].filter(Boolean).find(f => fs.existsSync(f));
if (!TEST_FONT) { check(false, '試験用の欧文書体が見つかる', 'KOMA_TEST_FONT に .ttf のパスを指定してください'); process.exit(1); }
const FONT_BYTES = fs.readFileSync(TEST_FONT);
const TEXT = 'Round 1 ABC xyz';   // 偽の書体（欧文）で字形が変わる文字

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
async function open({ hangFonts = false } = {}) {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  const cors = { 'access-control-allow-origin': '*' };
  await page.route(/^https?:/, r => {
    const u = new URL(r.request().url());
    if (u.hostname === 'fonts.googleapis.com' && u.pathname === '/css2') {
      if (hangFonts) return;   // 返事をしない（届かない書体）
      const fams = u.searchParams.getAll('family').map(f => f.split(':')[0]);
      return r.fulfill({ status: 200, contentType: 'text/css', headers: cors,
        body: fams.map(f => `@font-face{font-family:'${f}';font-weight:100 900;src:url(https://fonts.gstatic.com/t/${encodeURIComponent(f)}.ttf) format('truetype');}`).join('\n') });
    }
    if (u.hostname === 'fonts.gstatic.com') return r.fulfill({ status: 200, contentType: 'font/ttf', headers: cors, body: FONT_BYTES });
    return r.abort();
  });
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);
  return { ctx, page, errs };
}
// 2ページの作品。2ページ目に、書体「筆文字」の文字。保存する
const { ctx: c0, page: p0 } = await open();
const work = await p0.evaluate(async (text) => {
  await KomaAPI.call('applyTemplate', { templateId: 'one' });
  await KomaAPI.call('pages', { action: 'add' });
  await KomaAPI.call('pages', { action: 'goto', index: 2 });
  await KomaAPI.call('applyTemplate', { templateId: 'one' });
  const r = await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'text', text });
  await KomaAPI.call('balloon', { action: 'set', balloonId: r.balloonId, font: 'brush', size: 60 });
  await KomaAPI.call('pages', { action: 'goto', index: 1 });
  return snapshot();
}, TEXT);
await c0.close();

const fresh = async (opts) => { const o = await open(opts); await o.page.evaluate(async (w) => { await KomaAPI.call('project', { action: 'load', data: w }); await KomaAPI.call('pages', { action: 'goto', index: 1 }); }, work); return o; };
const pngOfPage2 = page => page.evaluate(async () => { const r = await KomaAPI.call('export', { what: 'png', pages: [2], inline: true }); return { ok: r.ok, d: r.dataUrl, miss: r.fontsMissing || [] }; });
const htmlBalloon = page => page.evaluate(async () => {
  const r = await KomaAPI.call('export', { what: 'html', inline: true });
  const html = atob(r.dataUrl.split(',')[1]);
  const m = [...html.matchAll(/"k":"img","u":"(data:image\/[a-z]+;base64,[^"]+)"/g)].map(x => x[1]);
  return { ok: r.ok, last: m[m.length - 1] || '', miss: r.fontsMissing || [] };
});
// ZIP（無圧縮）の中の PNG を data URL で取り出す
const zipPngs = page => page.evaluate(async () => {
  const r = await KomaAPI.call('export', { what: 'zip', inline: true });
  const b = Uint8Array.from(atob(r.dataUrl.split(',')[1]), c => c.charCodeAt(0)), v = new DataView(b.buffer), pngs = [];
  for (let o = 0; o + 30 <= b.length && v.getUint32(o, true) === 0x04034b50;) {
    const size = v.getUint32(o + 18, true), n = v.getUint16(o + 26, true), x = v.getUint16(o + 28, true);
    const name = new TextDecoder().decode(b.subarray(o + 30, o + 30 + n)), data = b.subarray(o + 30 + n + x, o + 30 + n + x + size);
    if (/\.png$/.test(name)) { let s = ''; for (const c of data) s += String.fromCharCode(c); pngs.push('data:image/png;base64,' + btoa(s)); }
    o += 30 + n + x + size;
  }
  return { ok: r.ok, pngs, miss: r.fontsMissing || [] };
});
// 画像の差（画素の数）をページの中で比べる
const diff = (page, a, b) => page.evaluate(async ([a, b]) => {
  const load = u => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = u; });
  const [x, y] = await Promise.all([load(a), load(b)]); if (!x || !y) return -1;
  if (x.width !== y.width || x.height !== y.height) return 1e9;
  const c = document.createElement('canvas'); c.width = x.width; c.height = x.height; const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(x, 0, 0); const A = g.getImageData(0, 0, c.width, c.height).data; g.clearRect(0, 0, c.width, c.height); g.drawImage(y, 0, 0); const B = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) + Math.abs(A[i + 3] - B[i + 3]) > 96) n++;
  return n;
}, [a, b]);

try {
  console.log('--- A. 表示していないページの書体も、書き出しで使われる ---');
  {
    // 基準：2ページ目を一度表示して書体を読み込んでから書き出したもの
    const { ctx, page } = await fresh();
    await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'goto', index: 2 }); });
    await page.waitForFunction(() => document.fonts.check('500 40px "Yuji Syuku"', 'Round'), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'goto', index: 1 }); });
    const refPng = await pngOfPage2(page), refHtml = await htmlBalloon(page);
    await ctx.close();
    // 直してあるか：新しく開いて、1ページ目を表示したまま書き出す
    const o1 = await fresh(); const png = await pngOfPage2(o1.page);
    const dPng = await diff(o1.page, png.d, refPng.d);
    check(png.ok && dPng >= 0 && dPng < 50 && png.miss.length === 0, 'PNG（2ページ目を指定）：表示していなくても、表示後と同じ書体で書き出す', `差の画素 ${dPng}`);
    await o1.ctx.close();
    const o2 = await fresh(); const zipR = await zipPngs(o2.page);
    const dZip = zipR.pngs.length === 2 ? await diff(o2.page, zipR.pngs[1], refPng.d) : -1;
    check(zipR.ok && dZip >= 0 && dZip < 50 && zipR.miss.length === 0, 'ZIP（全ページ）：2ページ目を、表示後と同じ書体で書き出す', `差の画素 ${dZip}`);
    await o2.ctx.close();
    const o3 = await fresh(); const h = await htmlBalloon(o3.page);
    const dHtml = await diff(o3.page, h.last, refHtml.last);
    check(h.ok && dHtml >= 0 && dHtml < 50 && h.miss.length === 0, '動くコマの HTML：2ページ目の吹き出しを、表示後と同じ書体で焼き込む（読む人にも同じ書体で見える）', `差の画素 ${dHtml}`);
    await o3.ctx.close();
  }

  console.log('--- B. 書体が届かないとき ---');
  {
    const { ctx, page, errs } = await fresh({ hangFonts: true });
    await page.evaluate(() => { EXPORT_LIMITS.fontWaitMs = 600; });
    const t0 = Date.now(); const r = await pngOfPage2(page); const ms = Date.now() - t0;
    check(r.ok && r.miss.length === 1 && ms < 4000, '上限で止めて代わりの書体で書き出し、届かなかった書体を fontsMissing で返す', JSON.stringify({ ms, miss: r.miss }));
    await page.evaluate(() => { document.getElementById('toast').hidden = true; document.getElementById('ex-scope').value = 'all'; });
    await page.evaluate(() => exportAllPagesZip());
    await page.waitForTimeout(300);
    const t = await page.evaluate(() => ({ shown: !document.getElementById('toast').hidden, text: document.getElementById('toast').textContent }));
    check(t.shown && /^⚠ 書体（.+）を読み込めなかったので、代わりの書体で書き出しました。 /.test(t.text) && /ZIPで保存しました/.test(t.text), '画面の書き出しでも、届かなかった書体をお知らせに出す', t.text);
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
