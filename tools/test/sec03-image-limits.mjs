/** 画像の取り込みの上限と、異常な入力の拒否（セキュリティ監査 SEC-03/04）。旧監査 M-14・M-16・M-29 も。
 * A. core（ブラウザ不要）：形式の見分け（先頭のバイト）・data URL の大きさ・上限の境界値の直前と直後・コマ数と頂点数・素材の大きさの申告を信じない
 * B. 操作層（setPanel）：大きすぎる幅・中身の偽装・SVG・壊れた画像・動く画像の全コマの画素の上限。断っても作品・undo・保存は変わらない
 * C. 画面のファイル選択：拡張子と種類を偽った中身・大きすぎる画像は、層を足さず理由を出す
 * D. 作品ファイル：上限を超える画像・コマ数・頂点数を含む作品は、重い処理の前に断り、元の作品のまま（頂点9,990個で12秒止まっていた）
 * E. AI が URL で返した画像：時間切れ・大きすぎる本文（大きさの申告なし）・画像でない中身を断る。キーも Cookie も付けない
 * F. CLI/MCP：上限を超える画像ファイルと作業ファイルは、丸ごと読む前に断る
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/sec03-image-limits.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';
import { StudioDriver } from '../src/driver.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const sig = { png:[0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A], jpeg:[0xFF,0xD8,0xFF,0xE0], gif:[...Buffer.from('GIF89a')], webp:[...Buffer.from('RIFF'),0,0,0,0,...Buffer.from('WEBP')] };
  check(Object.entries(sig).every(([k, b]) => C.sniffImageType(Uint8Array.from(b)) === k), '先頭のバイトで PNG・JPEG・GIF・WebP を見分ける');
  check(['<svg xmlns="http://www.w3.org/2000/svg">', '<!doctype html><script>', 'GIF87b', 'RIFF....WAVE', ''].every(t => C.sniffImageType(Uint8Array.from(Buffer.from(t))) === null),
    'SVG・HTML・似て非なる始まり・空は、どの形式にもならない');
  const bufs = [Buffer.alloc(0), Buffer.from([1]), Buffer.from([1, 2]), Buffer.from([1, 2, 3]), Buffer.from(sig.png.concat([9, 9, 9, 9, 9]))];
  check(bufs.slice(1).every(b => C.dataUrlInfo('data:image/png;base64,' + b.toString('base64')).bytes === b.length), 'data URL の中身の大きさを、復号せずに正しく数える（= の数によらない）');
  check(C.dataUrlInfo('data:image/png;base64,' + bufs[4].toString('base64')).head[0] === 0x89 && C.dataUrlInfo('https://x/y.png') === null, '先頭のバイトを取り出す。data URL でなければ null');
  const lim = { ...C.IMAGE_LIMITS, maxBytes: 100 };
  const head = Uint8Array.from(sig.png);
  check(C.checkImageBytes({ bytes: 100, head }, lim).ok && C.checkImageBytes({ bytes: 101, head }, lim).error.code === 'IMAGE_TOO_LARGE', '大きさは上限ちょうどまで通り、1バイト超えると断る');
  check(C.checkImageBytes({ bytes: 0, head }).error.code === 'BAD_IMAGE', '中身が空なら断る');
  const L = C.IMAGE_LIMITS;
  const sz = (w, h, f) => C.checkImageSize({ width: w, height: h, frames: f });
  check(sz(L.maxSide, 1).ok && sz(L.maxSide + 1, 1).error.code === 'IMAGE_TOO_LARGE' && sz(1, L.maxSide + 1).error.code === 'IMAGE_TOO_LARGE', `一辺 ${L.maxSide}px は通り、${L.maxSide + 1}px は断る（幅も高さも）`);
  check(sz(7071, 7071).ok && sz(7072, 7071).error.code === 'IMAGE_TOO_LARGE', `画素数は ${L.maxPixels / 1e6}M 画素まで（7071×7071 は通り、7072×7071 は断る）`);
  check(sz(1000, 1000, 100).ok && sz(1000, 1000, 101).error.code === 'IMAGE_TOO_LARGE' && sz(10, 10, L.maxFrames + 1).error.code === 'IMAGE_TOO_LARGE',
    '動く画像は全コマの画素の合計とコマ数で断る（境界の直前は通る）');
  check(sz(0, 10).error.code === 'BAD_IMAGE' && sz(NaN, 10).error.code === 'BAD_IMAGE', '大きさの分からない画像は断る');
  const panels = n => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, poly: [[0, 0], [1, 0], [1, 1]] }));
  check(C.pageShapeProblem(panels(C.PANELS_MAX_PER_PAGE), []) === null && C.pageShapeProblem(panels(C.PANELS_MAX_PER_PAGE + 1), []).code === 'TOO_MANY_PANELS', `1ページのコマは ${C.PANELS_MAX_PER_PAGE} 個まで`);
  const poly = n => Array.from({ length: n }, (_, i) => [Math.cos(i), Math.sin(i)]);
  check(C.pageShapeProblem([{ id: 'a', poly: poly(C.POLY_MAX_POINTS) }], []) === null && C.pageShapeProblem([{ id: 'a', poly: poly(C.POLY_MAX_POINTS + 1) }], []).code === 'TOO_MANY_POINTS'
    && C.pageShapeProblem([], [{ kind: 'image', liftPoly: poly(C.POLY_MAX_POINTS + 1) }]).code === 'TOO_MANY_POINTS', `コマと引き上げた形の頂点は ${C.POLY_MAX_POINTS} 個まで`);
  const a = C.normalizeAsset({ id: 'a1', src: 'data:image/png;base64,' + 'A'.repeat(4000), bytes: 1 });
  check(a && a.bytes === a.src.length, '素材の大きさは中身から数え、作品ファイルの申告（bytes:1）を信じない（M-16）', String(a && a.bytes));
}

// Pillow で試験の画像を作る（別の実装で作った画像を読ませる）
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP ブラウザの部分（Pillow なし）'); process.exit(failures ? 1 : 0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-sec03-'));
const py = code => execFileSync('python3', ['-c', code], { cwd: tmp });
py(`
from PIL import Image
Image.new('RGB',(12001,1),(200,30,30)).save('wide-over.png')
Image.new('RGB',(12000,1),(30,200,30)).save('wide-max.png')
Image.new('RGB',(64,48),(30,30,200)).save('ok.png')
# コマごとに色を変える（同じに見えるコマは Pillow がまとめてしまう）
fr=[Image.new('RGB',(1000,1000),((i*37)%256,(i*91)%256,120)) for i in range(101)]
fr[0].save('anim-over.gif',save_all=True,append_images=fr[1:],duration=40,loop=0)
fr=[Image.new('RGB',(80,60),((i*40)%256,(i*90)%256,200)) for i in range(6)]
fr[0].save('anim-ok.gif',save_all=True,append_images=fr[1:],duration=80,loop=0)
assert Image.open('anim-over.gif').n_frames==101 and Image.open('anim-ok.gif').n_frames==6
`);
const b64 = f => fs.readFileSync(path.join(tmp, f)).toString('base64');
const du = (f, mime = 'image/png') => `data:${mime};base64,` + b64(f);
const okPng = du('ok.png');
const broken = 'data:image/png;base64,' + Buffer.from(fs.readFileSync(path.join(tmp, 'ok.png')).subarray(0, 40)).toString('base64');
const fakePng = 'data:image/png;base64,' + Buffer.from('<!doctype html><script>alert(1)</script>').toString('base64');
const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>').toString('base64');

// AI が URL で返す画像のための、手元の偽のサーバー（file:// から取りに来るので CORS を許す）
const hits = [];
const srv = http.createServer((q, r) => {
  hits.push({ url: q.url, auth: q.headers.authorization || '', cookie: q.headers.cookie || '', key: q.headers['x-api-key'] || '' });
  const h = { 'access-control-allow-origin': '*' };
  if (q.url === '/ok.png'){ r.writeHead(200, { ...h, 'content-type': 'image/png' }); return r.end(fs.readFileSync(path.join(tmp, 'ok.png'))); }
  if (q.url === '/html-as-png'){ r.writeHead(200, { ...h, 'content-type': 'image/png' }); return r.end('<!doctype html><p>not an image</p>'); }
  if (q.url === '/huge-chunked'){ r.writeHead(200, { ...h, 'content-type': 'image/png' }); let n = 0; const t = setInterval(() => { r.write(Buffer.alloc(4096, 0x89)); if ((n += 4096) > 64 * 1024){ clearInterval(t); r.end(); } }, 1); return; }
  if (q.url === '/huge-declared'){ r.writeHead(200, { ...h, 'content-type': 'image/png', 'content-length': String(40 * 1024 * 1024) }); return r.write(Buffer.alloc(16)); }
  if (q.url === '/slow'){ r.writeHead(200, { ...h, 'content-type': 'image/png' }); return; }   // 本文を送らない
  r.writeHead(404, h); r.end();
});
await new Promise(res => srv.listen(0, '127.0.0.1', res));
const base = `http://127.0.0.1:${srv.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.goto('file://' + studio); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  const pid = await page.evaluate(() => state.panels[0].id);
  // 保存：file:// は作品をブラウザに保存しない（#258）。最後に作業ファイルとして保存した中身（比べる元）と、共有の保存場所に作品が無いこと
  const snapshot = () => page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length,
    saved: JSON.stringify([typeof FILE_WORK === 'undefined' ? null : FILE_WORK.savedJson, localStorage.getItem('koma-studio')]) }));
  const setImg = src => page.evaluate(([pid, src]) => KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: src }), [pid, src]);

  console.log('--- B. 操作層（setPanel） ---');
  const b0 = await snapshot();
  const rOver = await setImg(du('wide-over.png'));
  check(rOver.ok === false && rOver.error.code === 'IMAGE_TOO_LARGE' && /12001/.test(rOver.error.message), '幅 12001px の画像は IMAGE_TOO_LARGE で断る（理由に大きさが出る）', JSON.stringify(rOver.error));
  const rFake = await setImg(fakePng);
  // 新しいコードは IMAGE_TOO_LARGE だけ。形式の違いは、これまでのコード（IMAGE_DECODE_FAILED）のまま理由を文言で伝える
  check(rFake.ok === false && rFake.error.code === 'IMAGE_DECODE_FAILED' && /形式が分かりません/.test(rFake.error.message), 'data:image/png と名乗る HTML は、形式が分からない理由を出して断る', JSON.stringify(rFake.error));
  const rSvg = await setImg(svg);
  check(rSvg.ok === false && rSvg.error.code === 'IMAGE_DECODE_FAILED' && /形式が分かりません/.test(rSvg.error.message), 'SVG は取り込まない', JSON.stringify(rSvg.error));
  const rBroken = await setImg(broken);
  check(rBroken.ok === false && rBroken.error.code === 'IMAGE_DECODE_FAILED', '壊れた PNG はこれまでどおり IMAGE_DECODE_FAILED', JSON.stringify(rBroken.error));
  const rAnim = await setImg(du('anim-over.gif', 'image/gif'));
  check(rAnim.ok === false && rAnim.error.code === 'IMAGE_TOO_LARGE' && /101コマ/.test(rAnim.error.message), '1000×1000×101コマの GIF は、コマを復号する前に断る（全コマの画素の上限）', JSON.stringify(rAnim.error));
  const b1 = await snapshot();
  check(b1.doc === b0.doc && b1.undo === b0.undo && b1.saved === b0.saved, '断ったあとも、作品・undo・保存（作業ファイルとして保存した中身・共有の保存場所）は変わらない');
  const rMax = await setImg(du('wide-max.png'));
  check(rMax.ok === true, '幅 12000px（上限ちょうど）は入る', JSON.stringify(rMax).slice(0, 120));
  const rGif = await setImg(du('anim-ok.gif', 'image/gif'));
  const animOk = await page.evaluate(() => [...animCache.values()].some(a => a.frames.length === 6));
  check(rGif.ok === true && animOk, '小さな動く GIF はこれまでどおり動く素材として入る', JSON.stringify({ ok: rGif.ok, animOk }));

  console.log('--- C. 画面のファイル選択 ---');
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 1 }; syncInspector(); render(); });
  const c0 = await page.evaluate(() => ({ n: state.panels[1].layers.length, undo: undoStack.length }));
  const pick = async (name, mimeType, buffer) => {
    await page.setInputFiles('#file-input', { name, mimeType, buffer });
    await page.waitForFunction(() => /画像|image/i.test(document.getElementById('msg')?.textContent || document.body.textContent), null, { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(300);
    return page.evaluate(() => ({ n: state.panels[1].layers.length, undo: undoStack.length, msg: (document.getElementById('msg') || document.getElementById('sb-left') || {}).textContent || '' }));
  };
  const c1 = await pick('photo.png', 'image/png', Buffer.from('<!doctype html><script>alert(1)</script>'));
  check(c1.n === c0.n && c1.undo === c0.undo, '拡張子と種類を png と偽った HTML は、層を足さず undo も積まない', JSON.stringify(c1));
  const c2 = await pick('huge.png', 'image/png', fs.readFileSync(path.join(tmp, 'wide-over.png')));
  check(c2.n === c0.n && c2.undo === c0.undo, '幅 12001px の画像は、層を足さず undo も積まない', JSON.stringify(c2));
  const c3 = await pick('ok.png', 'image/png', fs.readFileSync(path.join(tmp, 'ok.png')));
  check(c3.n === c0.n + 1 && c3.undo === c0.undo + 1, 'ふつうの画像は今までどおり1枚入り、undo は1段', JSON.stringify(c3));
  const c4 = await pick('mislabeled.jpg', 'image/jpeg', fs.readFileSync(path.join(tmp, 'ok.png')));
  check(c4.n === c0.n + 2, '中身が PNG なら、拡張子が .jpg でも入る（中身で見分ける）', JSON.stringify(c4));

  console.log('--- D. 作品ファイル ---');
  const docWith = mut => page.evaluate(mut => { const d = JSON.parse(snapshot()); (new Function('d', mut))(d); return JSON.stringify(d); }, mut);
  const load = data => page.evaluate(async data => { const t0 = performance.now(); const r = await KomaAPI.call('project', { action: 'load', data }); return { r, ms: Math.round(performance.now() - t0) }; }, data);
  const d0 = await snapshot();
  const bigImg = await docWith(`d.assets=[{id:'a9',src:${JSON.stringify(du('wide-over.png'))},prompt:'x',at:1}]`);
  const lBig = await load(bigImg);
  check(lBig.r.ok === false && lBig.r.error.code === 'IMAGE_TOO_LARGE', '上限を超える画像を含む作品は IMAGE_TOO_LARGE で開かない', JSON.stringify(lBig.r.error));
  const manyPanels = await docWith(`const pg=d.pages[0]; const p0=pg.panels[0]; pg.panels=Array.from({length:65},(_,i)=>({...p0,id:'q'+i,layers:[]})); pg.objects=[]; pg.elements=undefined;`);
  const lMany = await load(manyPanels);
  check(lMany.r.ok === false && /コマが多すぎます/.test(lMany.r.error.message), '1ページに65個のコマがある作品は開かない', JSON.stringify(lMany.r.error));
  const manyPts = await docWith(`const p=d.pages[0].panels[0]; p.poly=Array.from({length:9990},(_,i)=>[0.5+0.45*Math.cos(2*Math.PI*i/9990),0.125+0.11*Math.sin(2*Math.PI*i/9990)]);`);
  const lPts = await load(manyPts);
  check(lPts.r.ok === false && /頂点が多すぎます/.test(lPts.r.error.message) && lPts.ms < 2000, '頂点9,990個のコマを含む作品は、重い処理の前にすぐ断る（以前は12秒止まった）', JSON.stringify({ e: lPts.r.error, ms: lPts.ms }));
  const d1 = await snapshot();
  check(d1.doc === d0.doc && d1.undo === d0.undo && d1.saved === d0.saved, '開けなかったあとも、元の作品・undo・保存（作業ファイルとして保存した中身・共有の保存場所）のまま');
  const rPts = await page.evaluate(n => KomaAPI.call('reshapePanel', { action: 'add', points: Array.from({ length: n }, (_, i) => [0.5 + 0.1 * Math.cos(i), 0.5 + 0.1 * Math.sin(i)]) }), 257);
  check(rPts.ok === false && rPts.error.code === 'TOO_MANY_POINTS', '操作層でも、頂点257個のコマは足さない', JSON.stringify(rPts.error));

  console.log('--- E. AI が URL で返した画像 ---');
  const fetchImg = (url, patch) => page.evaluate(async ([url, patch]) => {
    const keep = { ...IMAGE_LIMITS }; Object.assign(IMAGE_LIMITS, patch || {});
    // 宛先の確かめ（https だけ・手元は断る。SEC-05）は sec05-external-send.mjs が見る。ここは手元の http のサーバーで、大きさと時間の区切りを見る
    try { const src = await fetchImageCapped(url); return { ok: true, len: src.length }; }
    catch (e) { return { ok: false, message: String(e && e.message || e) }; }
    finally { Object.assign(IMAGE_LIMITS, keep); }
  }, [url, patch]);
  const eOk = await fetchImg(base + '/ok.png');
  check(eOk.ok, 'ふつうの画像は取り込める', JSON.stringify(eOk));
  const eHtml = await fetchImg(base + '/html-as-png');
  check(!eHtml.ok && /形式が分かりません/.test(eHtml.message), 'image/png と名乗る HTML は断る（中身で見分ける）', eHtml.message);
  const eChunk = await fetchImg(base + '/huge-chunked', { maxBytes: 20000 });
  check(!eChunk.ok && /大きすぎます/.test(eChunk.message), '大きさの申告が無い本文も、読みながら上限を超えた時点で打ち切る', eChunk.message);
  const eDecl = await fetchImg(base + '/huge-declared');
  check(!eDecl.ok && /大きすぎます/.test(eDecl.message), '申告された大きさ（40MB）が上限を超えれば、読まずに断る', eDecl.message);
  const eSlow = await fetchImg(base + '/slow', { fetchTimeoutMs: 400 });
  check(!eSlow.ok && /取り込めませんでした/.test(eSlow.message), '返事が来なければ、時間の区切りで打ち切る', eSlow.message);
  check(hits.length >= 5 && hits.every(h => !h.auth && !h.cookie && !h.key), '画像を取りに行くとき、キーも Cookie も付けない', JSON.stringify(hits.slice(0, 2)));
  const e1 = await snapshot();
  check(e1.undo === d1.undo && e1.doc === d1.doc, '取り込めなかったとき、作品と undo は変わらない');

  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally { await browser.close(); srv.close(); }

console.log('--- F. CLI/MCP（丸ごと読む前に断る） ---');
{
  const big = path.join(tmp, 'huge.png');
  fs.writeFileSync(big, Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
  fs.truncateSync(big, C.IMAGE_LIMITS.maxBytes + 1);   // 中身はほぼ空（すき間のあるファイル）。読めば 30MB を超える
  const bigDoc = path.join(tmp, 'huge.koma.json');
  fs.writeFileSync(bigDoc, '{'); fs.truncateSync(bigDoc, C.INPUT_LIMITS.dataChars + 1);
  const driver = new StudioDriver({ session: false });
  await driver.open();
  try {
    const pid = (await driver.call('state', {})).panels?.[0]?.id || (await driver.call('state', { detail: true })).panels[0].id;
    const r = await driver.setPanelImageFile(pid, big, {});
    check(r.ok === false && r.error.code === 'IMAGE_TOO_LARGE', '上限を超える画像ファイルは IMAGE_TOO_LARGE（読む前に断る）', JSON.stringify(r.error || r).slice(0, 160));
    const r2 = await driver.loadProjectFrom(bigDoc);
    check(r2.ok === false && r2.error.code === 'INPUT_TOO_LARGE', '上限を超える作業ファイルは INPUT_TOO_LARGE（読む前に断る）', JSON.stringify(r2.error || r2).slice(0, 160));
    const ok = path.join(tmp, 'ok.png');
    const r3 = await driver.setPanelImageFile(pid, ok, {});
    check(r3.ok === true, 'ふつうの画像ファイルは今までどおり入る', JSON.stringify(r3).slice(0, 120));
  } finally { await driver.close({ save: false }); }
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
