/** パレットの畳み方（#158 の 3）の試験。ほかのアプリで身についた動きに合わせた。
 * A. 見出し：題名の左に ▾▸ のボタン（右端の「–」は無い）。開閉の状態を読み上げ（aria-expanded）と案内で伝える
 * B. 見出しの行のどこを押しても開閉する（題名・空いたところ・▾▸）。ヘルプの「？」では開閉しない。キーボードでも開閉できる
 * C. 畳むと見出しの行だけが残る（中身とつまみは隠れる）。状態は保存され、開き直しても戻る。乗ると明るくなり、指のカーソル
 * D. 自由移動：つまみ（⋮⋮）は自由移動のときだけ出る。見出しのどこをつかんでも動かせ、動かしたときは開閉しない。
 *    押すだけ・少し（4px 未満）ぶれただけなら開閉する
 * E. 左端の背骨は無い。畳んだパレットも、節を開く・パレットを開く処理で開く
 * F. 英語の画面
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/fold-158.mjs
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
const folded = (page, id) => page.evaluate(id => document.getElementById(id).classList.contains('folded'), id);

try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- A. 見出し ---');
  // パレットは14個（#158 で「画風」「生成の順番」をネーム列の上の欄へ移した）
  const a = await page.evaluate(() => [...document.querySelectorAll('.palette')].map(p => {
    const head = p.querySelector('.pal-head'), btn = head.querySelector('.pal-fold');
    return { id: p.id, first: head.firstElementChild === btn, text: btn.textContent, mark: getComputedStyle(btn, '::before').content,
      expanded: btn.getAttribute('aria-expanded'), folded: p.classList.contains('folded'), title: btn.title };
  }));
  check(a.length >= 14 && a.every(x => x.first && x.text === ''), '▾▸ のボタンは題名の左（見出しのいちばん左）にあり、右端の「–」は無い', JSON.stringify(a.filter(x => !x.first || x.text).map(x => x.id)));
  check(a.every(x => x.mark === (x.folded ? '"▸"' : '"▾"') && x.expanded === String(!x.folded) && x.title === (x.folded ? '開く' : '畳む')),
    '畳んだら ▸、開いていたら ▾。読み上げ（aria-expanded）と案内も合わせる', JSON.stringify(a.slice(0, 3)));

  console.log('--- B. 見出しの行で開閉 ---');
  const before = await folded(page, 'pal-koma');
  await page.click('#pal-koma .pal-title');
  const t1 = await folded(page, 'pal-koma');
  const box = await page.locator('#pal-koma .pal-head').boundingBox();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2);   // 題名の右の空いたところ
  const t2 = await folded(page, 'pal-koma');
  await page.click('#pal-koma .pal-fold');
  const t3 = await folded(page, 'pal-koma');
  await page.click('#pal-koma .pal-fold');
  check(before === false && t1 === true && t2 === false && t3 === true, '題名・空いたところ・▾▸ のどこを押しても開閉する', JSON.stringify([before, t1, t2, t3]));
  const helpBefore = await folded(page, 'pal-koma');
  await page.click('#pal-koma .pal-help');
  check(await folded(page, 'pal-koma') === helpBefore, 'ヘルプの「？」を押しても開閉しない');
  await page.focus('#pal-koma .pal-fold');
  await page.keyboard.press('Enter');
  const k1 = await folded(page, 'pal-koma');
  await page.keyboard.press('Enter');
  const k2 = await folded(page, 'pal-koma');
  // スペースは、アプリ全体で「押しながらドラッグで紙面を動かす」に使うので、ここでは確かめない
  check(k1 !== helpBefore && k2 === helpBefore, 'キーボード（▾▸ のボタンで Enter）でも開閉できる', JSON.stringify([helpBefore, k1, k2]));

  console.log('--- C. 畳んだ見た目と保存 ---');
  // 右の列は選んだものに合わせて自動で開け閉めする（#158 の 2）ので、畳み方は左の「ページの情報」で確かめる
  await page.click('#pal-pageinfo .pal-title');
  const c = await page.evaluate(() => {
    const p = document.getElementById('pal-pageinfo');
    return { folded: p.classList.contains('folded'), h: Math.round(p.getBoundingClientRect().height),
      body: getComputedStyle(p.querySelector('.pal-body')).display, resize: p.querySelector('.pal-resize') ? getComputedStyle(p.querySelector('.pal-resize')).display : 'none',
      saved: UIPREF.pal && UIPREF.pal['pal-pageinfo'] && UIPREF.pal['pal-pageinfo'].fold, cursor: getComputedStyle(p.querySelector('.pal-head')).cursor };
  });
  check(c.folded && c.h <= 30 && c.body === 'none' && c.resize === 'none' && c.saved === true && c.cursor === 'pointer',
    '畳むと見出しの行だけ（中身・つまみは隠れる）。畳んだことは保存される。カーソルは指', JSON.stringify(c));
  await page.mouse.move(800, 500);   // 直前に押した見出しからマウスを離す
  await page.waitForTimeout(200);
  const bg0 = await page.evaluate(() => getComputedStyle(document.querySelector('#pal-pageinfo .pal-head')).backgroundColor);
  await page.hover('#pal-pageinfo .pal-title');
  await page.waitForTimeout(200);
  const bg1 = await page.evaluate(() => getComputedStyle(document.querySelector('#pal-pageinfo .pal-head')).backgroundColor);
  check(bg0 !== bg1, '見出しに乗ると行が明るくなる（押せることがわかる）', `${bg0} → ${bg1}`);
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  check(await folded(page, 'pal-pageinfo'), '開き直しても畳んだまま（保存した状態に戻る）');
  await page.click('#pal-pageinfo .pal-title');

  console.log('--- D. 自由移動 ---');
  const gripHidden = await page.evaluate(() => getComputedStyle(document.querySelector('#pal-tone .grip')).display);
  await page.locator('#win-menu-btn').click();
  await page.locator('#win-free').check();
  await page.keyboard.press('Escape');
  const gripShown = await page.evaluate(() => getComputedStyle(document.querySelector('#pal-tone .grip')).display);
  check(gripHidden === 'none' && gripShown !== 'none', 'つまみ（⋮⋮）は自由移動のときだけ出る', JSON.stringify([gripHidden, gripShown]));
  await page.locator('#pal-tone .pal-title').scrollIntoViewIfNeeded();
  const tb = await page.locator('#pal-tone .pal-title').boundingBox();
  const f0 = await folded(page, 'pal-tone');
  await page.mouse.move(tb.x + 10, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x - 300, tb.y + 80, { steps: 8 });
  await page.mouse.up();
  const d1 = await page.evaluate(() => { const p = document.getElementById('pal-tone'); return { free: p.classList.contains('free'), left: parseFloat(p.style.left), folded: p.classList.contains('folded') }; });
  check(d1.free && Number.isFinite(d1.left) && d1.folded === f0, '見出しの題名をつかんで動かせる（動かしたときは開閉しない）', JSON.stringify(d1));
  const hb = await page.locator('#pal-tone .pal-title').boundingBox();
  await page.mouse.move(hb.x + 10, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 12, hb.y + hb.height / 2 + 1);   // 4px 未満のぶれ
  await page.mouse.up();
  const d2 = await page.evaluate(() => ({ folded: document.getElementById('pal-tone').classList.contains('folded'), left: parseFloat(document.getElementById('pal-tone').style.left) }));
  check(d2.folded !== f0 && Math.abs(d2.left - d1.left) < 0.5, '押すだけ（4px 未満のぶれ）なら動かさずに開閉する', JSON.stringify(d2));
  await page.click('#pal-tone .pal-title');
  await page.locator('#win-menu-btn').click();
  await page.locator('#win-free').uncheck();
  await page.keyboard.press('Escape');

  console.log('--- E. 背骨は無い ---');
  const e = await page.evaluate(() => {
    document.getElementById('pal-pageinfo').querySelector('.pal-title').click();
    const out = { backbone: !!document.getElementById('backbone'), hasClass: document.body.classList.contains('has-backbone'),
      mainLeft: Math.round(document.querySelector('main').getBoundingClientRect().left), folded: document.getElementById('pal-pageinfo').classList.contains('folded') };
    openPalette('pal-pageinfo');
    out.opened = !document.getElementById('pal-pageinfo').classList.contains('folded');
    out.expanded = document.querySelector('#pal-pageinfo .pal-fold').getAttribute('aria-expanded');
    return out;
  });
  check(!e.backbone && !e.hasClass && e.mainLeft === 0 && e.folded, '畳んでも左端の背骨は出ない（本体は左端のまま）', JSON.stringify(e));
  check(e.opened && e.expanded === 'true', '畳んだパレットも、パレットを開く処理で開く（▾ と読み上げも合わせる）', JSON.stringify(e));

  console.log('--- F. 英語の画面 ---');
  await page.evaluate(() => setLang('en'));
  await nextFrames(page);
  const f = await page.evaluate(() => { const p = document.getElementById('pal-tool'); return { folded: p.classList.contains('folded'), title: p.querySelector('.pal-fold').title, label: p.querySelector('.pal-fold').getAttribute('aria-label') }; });
  check((f.folded ? f.title === 'Expand' : f.title === 'Collapse') && /^(Expand|Collapse)：/.test(f.label), '英語の画面：案内は Expand／Collapse', JSON.stringify(f));
  await page.evaluate(() => setLang('ja'));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
