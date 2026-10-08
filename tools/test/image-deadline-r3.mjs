/** 画像の取り込みの処理期限（監査R3）。
 * 復号や動く画像の分解が返ってこないときも、期限（IMAGE_LIMITS.decodeTimeoutMs・既定 20 秒）で後片付けをして IMAGE_TIMEOUT で断る。
 * 試験では期限を 0.5 秒にし、返ってこない復号を模擬する（本物の細工した画像は使わない）。
 * A. 静止画：Image の読み込みが返ってこない → 操作層は IMAGE_TIMEOUT、画面のファイル選択でも画像は入らない。作品・undo は変わらない。
 *    読み込みを止める（src を空にする）。元に戻すと、同じ画像をもう一度入れられる（再開）
 * B. 動く画像：ImageDecoder の準備が返ってこない → IMAGE_TIMEOUT。デコーダーを閉じる。作品・undo は変わらない。元に戻すと入れられる
 * C. 期限の正本は core の IMAGE_LIMITS.decodeTimeoutMs（20 秒）
 * F. 期限を過ぎてから届いた結果も捨てる（beta.18 の確認監査・beta.19）：遅れて届いたコマの ImageBitmap を閉じる／
 *    ファイルを読む処理（FileReader）を期限で止める／作品を開けなかったとき、途中で分解した動く画像のコマを閉じる
 * E. 時間切れの理由は、コマへのファイル選択・ドロップ・作品を開く、のどれでも画面の下のお知らせ（#toast）に見える（beta.17）。
 *    お知らせは画面の中に収まり、スマホでは下のタブに重ならない。書き出しの画面を開いている間は、その中の欄に出す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/image-deadline-r3.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQEAMUvD/F8lp1bAAAAAElFTkSuQmCC';

console.log('--- C. 期限の正本 ---');
check(C.IMAGE_LIMITS.decodeTimeoutMs === 20000, '取り込みの処理の期限は 20 秒（core の IMAGE_LIMITS.decodeTimeoutMs）', String(C.IMAGE_LIMITS.decodeTimeoutMs));

let GIF = null;
try {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-r3-'));
  execFileSync('python3', ['-c', "from PIL import Image\nfr=[Image.new('RGB',(16,16),c) for c in [(255,0,0),(0,255,0),(0,0,255)]]\nfr[0].save('a.gif',save_all=True,append_images=fr[1:],duration=80,loop=0)"], { cwd: tmp });
  GIF = 'data:image/gif;base64,' + fs.readFileSync(path.join(tmp, 'a.gif')).toString('base64');
} catch (_) { console.log('（Pillow が無いので、B の動く画像の試験は飛ばす）'); }

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);
  // 試験では期限を 0.5 秒にする。どの呼び出しも 4 秒で打ち切って「終わらない」を見分ける（直す前は永遠に待つ）
  await page.evaluate(() => { IMAGE_LIMITS.decodeTimeoutMs = 500; });
  const setImage = (src) => page.evaluate(async (src) => {
    const t0 = performance.now();
    const pid = state.panels[0].id;
    const r = await Promise.race([KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: src }), new Promise(res => setTimeout(() => res({ hung: true }), 4000))]);
    return { r, ms: Math.round(performance.now() - t0) };
  }, src);
  const stateNow = () => page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length, layers: (state.panels[0].layers || []).length }));

  console.log('--- A. 静止画の復号が返ってこない ---');
  await page.evaluate(() => {
    window.__RealImage = window.Image; window.__imgCleared = 0;
    window.Image = class extends window.__RealImage {   // 読み込みが終わらない（onload も onerror も来ない）
      set src(v) { this.__s = v; if (v === '') window.__imgCleared++; } get src() { return this.__s || ''; }
    };
  });
  const a0 = await stateNow();
  const a = await setImage(PNG);
  const a1 = await stateNow();
  check(!a.r.hung && a.r.ok === false && a.r.error.code === 'IMAGE_TIMEOUT', '操作層：期限で IMAGE_TIMEOUT を返す（待ち続けない）', JSON.stringify({ ms: a.ms, r: a.r }).slice(0, 220));
  check(a.ms >= 400 && a.ms < 3000, '期限（0.5 秒）のころに止まる', String(a.ms));
  check(a1.doc === a0.doc && a1.undo === a0.undo && a1.layers === a0.layers, '作品・undo は変わらない');
  check(await page.evaluate(() => window.__imgCleared) >= 1, '後片付け：読み込みを止める（src を空にする）');
  // 画面のファイル選択（同じ検査を通る）
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
  await page.setInputFiles('#file-input', { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(PNG.split(',')[1], 'base64') });
  await page.waitForTimeout(1500);
  const toast = () => page.evaluate(() => { const t = document.getElementById('toast'); const r = t.getBoundingClientRect();
    return { shown: !t.hidden && r.width > 0, text: t.textContent, inView: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; });
  const g = await page.evaluate(() => ({ layers: (state.panels[0].layers || []).filter(L => L.kind === 'image').length, msg: document.getElementById('msg').textContent }));
  check(g.layers === 0 && /中止しました/.test(g.msg), '画面のファイル選択でも、画像は入らず、理由を出す', JSON.stringify(g));
  console.log('--- E. 理由が画面に見える ---');
  const t1 = await toast();
  check(t1.shown && t1.inView && /中止しました/.test(t1.text), 'コマへのファイル選択：理由が画面の下のお知らせに見える', JSON.stringify(t1));
  await page.evaluate(() => { document.getElementById('toast').hidden = true; document.getElementById('msg').textContent = ''; });
  await page.evaluate(async (b64) => {   // 紙面へのドロップ
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bin], 'd.png', { type: 'image/png' }));
    const pnl = bbox(panelShape(0)), [x, y] = pageToScreen(pnl.x + pnl.w / 2, pnl.y + pnl.h / 2);
    canvas.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, PNG.split(',')[1]);
  await page.waitForTimeout(1500);
  const t2 = await toast();
  check(t2.shown && t2.inView && /中止しました/.test(t2.text), '紙面へのドロップ：理由がお知らせに見える', JSON.stringify(t2));
  // 作品を開く：まだ読んでいない画像が入った作品（imgCache に無い data URL にする）
  const work = await page.evaluate(() => { window.Image = window.__RealImage; const c = document.createElement('canvas'); c.width = c.height = 9;
    const x = c.getContext('2d'); x.fillStyle = '#3a6'; x.fillRect(0, 0, 9, 9); const fresh = c.toDataURL('image/png');
    const d = JSON.parse(snapshot()); d.pages[0].panels[0].layers = [{ id: 'lr3', kind: 'image', src: fresh, sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, visible: true, speed: 1, offset: 0, clip: true }];
    window.Image = class extends window.__RealImage { set src(v) { this.__s = v; } get src() { return this.__s || ''; } };
    return JSON.stringify(d); });
  const w0 = await stateNow();
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await page.setInputFiles('#work-file-input', { name: 'w.json', mimeType: 'application/json', buffer: Buffer.from(work) });
  await page.waitForTimeout(1500);
  const t3 = await toast(); const w1 = await stateNow();
  check(t3.shown && t3.inView && /開けませんでした/.test(t3.text) && /中止しました/.test(t3.text) && w1.doc === w0.doc, '作品を開く：開けなかった理由がお知らせに見え、元の作品はそのまま', JSON.stringify(t3));
  await page.evaluate(() => { window.Image = window.__RealImage; });
  const a2 = await setImage(PNG);
  check(a2.r.ok === true, '復号が戻れば、同じ画像をもう一度入れられる（再開）', JSON.stringify(a2.r).slice(0, 160));

  if (GIF) {
    console.log('--- B. 動く画像の分解が返ってこない ---');
    const hasDecoder = await page.evaluate(() => typeof ImageDecoder !== 'undefined');
    check(hasDecoder, 'このブラウザは ImageDecoder を持つ（動く画像を分解する）');
    await page.evaluate(() => {
      window.__RealDecoder = window.ImageDecoder; window.__decClosed = 0;
      window.ImageDecoder = class { constructor() { this.tracks = { ready: new Promise(() => {}) }; } close() { window.__decClosed++; } };   // 準備が返ってこない
    });
    const b0 = await stateNow();
    const b = await setImage(GIF);
    const b1 = await stateNow();
    check(!b.r.hung && b.r.ok === false && b.r.error.code === 'IMAGE_TIMEOUT', '操作層：期限で IMAGE_TIMEOUT を返す', JSON.stringify({ ms: b.ms, r: b.r }).slice(0, 220));
    check(b1.doc === b0.doc && b1.undo === b0.undo, '作品・undo は変わらない');
    check(await page.evaluate(() => window.__decClosed) >= 1, '後片付け：デコーダーを閉じる');
    await page.evaluate(() => { window.ImageDecoder = window.__RealDecoder; });
    const b2 = await setImage(GIF);
    const anim = await page.evaluate(() => { const L = (state.panels[0].layers || []).filter(L => L.kind === 'image').pop(); const a = L && animCache.get(L.src); return a ? a.frames.length : 0; });
    check(b2.r.ok === true && anim === 3, '分解が戻れば、動く画像（3コマ）を入れられる（再開）', JSON.stringify({ ok: b2.r.ok, anim }));
  }

  console.log('--- E2. お知らせの出し方 ---');
  await page.evaluate(() => { msg('✅ テストのお知らせ'); });
  const t4 = await toast();
  await page.waitForTimeout(4300);
  const t5 = await toast();
  check(t4.shown && t4.text === '✅ テストのお知らせ' && !t5.shown, 'ふつうのお知らせは画面の下に出て、4 秒で消える', JSON.stringify({ t4, t5 }));
  await page.evaluate(() => { openExportModal(); msg('書き出しの画面の中の文'); });
  const t6 = await toast(); const inModal = await page.evaluate(() => document.getElementById('msg').textContent);
  check(!t6.shown && inModal === '書き出しの画面の中の文', '書き出しの画面を開いている間は、その中の欄に出し、下には重ねない', JSON.stringify({ t6, inModal }));
  await page.evaluate(() => closeExportModal());
  {
    const ph = await browser.newPage({ locale: 'ja-JP', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await ph.route(/^https?:/, r => r.abort());
    await ph.goto(pathToFileURL(studio).href); await ph.evaluate(() => window.KOMA_READY);
    const r = await ph.evaluate(() => { msg('⚠ スマホのお知らせ'); const t = document.getElementById('toast').getBoundingClientRect(), tabs = document.getElementById('phone-tabs').getBoundingClientRect();
      return { phone: document.body.classList.contains('phone'), shown: t.width > 0, bottom: Math.round(t.bottom), tabsTop: Math.round(tabs.top), left: Math.round(t.left), right: Math.round(t.right), warn: document.getElementById('toast').classList.contains('warn') }; });
    check(r.phone && r.shown && r.bottom <= r.tabsTop && r.left >= 0 && r.right <= 390 && r.warn, 'スマホ：お知らせは下のタブに重ならず、画面の中に収まる（注意は印を付ける）', JSON.stringify(r));
    await ph.close();
  }

  if (GIF) {
    console.log('--- F. 期限を過ぎてから届いた結果も捨てる ---');
    await page.evaluate(() => { IMAGE_LIMITS.decodeTimeoutMs = 500; });
    // F1. 遅れて届くコマの ImageBitmap（期限 0.5 秒・届くのは 0.9 秒）
    await page.evaluate(() => {
      window.__realCIB = window.createImageBitmap; window.__lateClosed = 0;
      window.createImageBitmap = (img) => new Promise(res => setTimeout(() => res({ close() { window.__lateClosed++; } }), 900));
    });
    const f1 = await setImage(GIF + 'AAA=');   // まだ読んでいない GIF（読み込み済みなら分解しないため）
    await page.waitForTimeout(800);
    const late = await page.evaluate(() => window.__lateClosed);
    await page.evaluate(() => { window.createImageBitmap = window.__realCIB; });
    check(f1.r.ok === false && f1.r.error.code === 'IMAGE_TIMEOUT' && late >= 1, '期限のあとに届いたコマの ImageBitmap を閉じる', JSON.stringify({ code: f1.r.error && f1.r.error.code, late }));
    // F2. ファイルを読む処理（FileReader）が返ってこない → 期限で止める
    await page.evaluate(() => {
      window.__RealFR = window.FileReader; window.__frAborted = 0;
      window.FileReader = class { constructor() { this.readyState = 0; } readAsDataURL() { this.readyState = 1; } abort() { window.__frAborted++; this.readyState = 2; } };
    });
    const f2before = await stateNow();
    await page.evaluate(() => { document.getElementById('toast').hidden = true; state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
    await page.setInputFiles('#file-input', { name: 'r.png', mimeType: 'image/png', buffer: Buffer.from(PNG.split(',')[1], 'base64') });
    await page.waitForTimeout(1200);
    const f2 = await page.evaluate(() => ({ aborted: window.__frAborted, toast: document.getElementById('toast').textContent }));
    const f2after = await stateNow();
    await page.evaluate(() => { window.FileReader = window.__RealFR; });
    check(f2.aborted >= 1 && /中止しました/.test(f2.toast) && f2after.doc === f2before.doc, 'ファイルを読む処理を期限で止め、理由を出し、作品は変わらない', JSON.stringify(f2));
    // F3. 作品を開く：1枚目（動く画像）を分解したあと、2枚目が期限切れ → 作品は開かず、1枚目のコマを閉じる
    const work = await page.evaluate((gif) => {
      const c = document.createElement('canvas'); c.width = c.height = 7; c.getContext('2d').fillRect(0, 0, 7, 7);
      const hang = c.toDataURL('image/png'); window.__hang = hang;
      // 1枚目の GIF は、まだ読んでいない別の data URL にする（末尾に無害なバイトを足す）
      const gif2 = gif + 'AA==';
      const d = JSON.parse(snapshot()); const mk = (id, src) => ({ id, kind: 'image', src, sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, visible: true, speed: 1, offset: 0, clip: true });
      d.pages[0].panels[0].layers = [mk('lg1', gif2)]; d.pages[0].panels[1].layers = [mk('lg2', hang)];
      return JSON.stringify(d);
    }, GIF);
    await page.evaluate(() => {
      window.__bms = []; const real = window.__realCIB;
      window.createImageBitmap = async (...a) => { const b = await real(...a); const c = b.close.bind(b); const rec = { closed: false }; b.close = () => { rec.closed = true; c(); }; window.__bms.push(rec); return b; };
      const setSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src').set;
      window.Image = class extends window.__RealImage { set src(v) { this.__s = v; if (v !== window.__hang) setSrc.call(this, v); } get src() { return this.__s || ''; } };
    });
    const f3before = await stateNow();
    const f3 = await page.evaluate(async (w) => { const r = await Promise.race([KomaAPI.call('project', { action: 'load', data: w }), new Promise(res => setTimeout(() => res({ hung: true }), 4000))]);
      return { r, bms: window.__bms.length, closed: window.__bms.filter(b => b.closed).length }; }, work);
    const f3after = await stateNow();
    await page.evaluate(() => { window.Image = window.__RealImage; window.createImageBitmap = window.__realCIB; });
    check(f3.r.ok === false && f3.r.error.code === 'IMAGE_TIMEOUT' && f3after.doc === f3before.doc, '作品を開く：2枚目が期限切れなら開かず、元の作品はそのまま', JSON.stringify({ code: f3.r.error && f3.r.error.code }));
    check(f3.bms >= 2 && f3.closed === f3.bms, '作品を開けなかったとき、途中で分解した動く画像のコマをすべて閉じる', JSON.stringify({ made: f3.bms, closed: f3.closed }));
  }

  console.log('--- D. ふだんの画像は今までどおり ---');
  await page.evaluate(() => { IMAGE_LIMITS.decodeTimeoutMs = 20000; });
  const d = await setImage(PNG);
  check(d.r.ok === true && d.ms < 2000, '期限が 20 秒のとき、ふだんの画像はすぐ入る', String(d.ms));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
