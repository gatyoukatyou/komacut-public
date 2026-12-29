/** 右のメニューの「?」の印（演出意図・彩色の往復）。
 * 小さな印だけを出し、合わせる・押す・キーで選ぶと説明が出る。印を押しても欄は開かない。8言語で説明が変わる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/tip-mark.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome'].filter(Boolean).find(p => fs.existsSync(p));
if (!CHROME) { console.error('SKIP'); process.exit(0); }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' })).newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
  const tip = page.locator('#mark-tip');
  for (const [row, word] of [['#panel-intent-row', '見せ方を書き残すメモ'], ['#ck-row', '同じ位置に戻します']]) {
    const m = page.locator(`${row} .tip-mark`);
    await m.scrollIntoViewIfNeeded();
    await page.mouse.move(5, 5);
    check(await m.isVisible() && await m.evaluate(e => getComputedStyle(e, '::before').content) === '"?"' && await tip.isHidden(), `${row}：ふだんは印だけ`);
    await m.hover();
    const box = await tip.boundingBox();
    check(await tip.isVisible() && (await tip.innerText()).includes(word), `${row}：合わせると説明が出る`, await tip.innerText());
    check(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1400 && box.y + box.height <= 900, `${row}：説明が画面からはみ出さない`, JSON.stringify(box));
    await page.mouse.move(5, 5);
    check(await tip.isHidden(), `${row}：離すと消える`);
    await m.click();
    check(await tip.isVisible() && !(await page.locator(row).evaluate(e => e.open)), `${row}：押すと説明が出て、欄は開かない`);
    await page.keyboard.press('Escape');
    check(await tip.isHidden(), `${row}：Esc で消える`);
    await page.locator(`${row} > summary`).click({ position: { x: 20, y: 8 } });
    check(await page.locator(row).evaluate(e => e.open), `${row}：見出しを押せば、今までどおり開く`);
  }
  const seen = await page.evaluate(() => ['ja', 'en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt'].map(l => { setLang(l); return [...document.querySelectorAll('.tip-mark')].map(e => e.getAttribute('aria-label')).join('/'); }));
  check(new Set(seen).size === 8, '説明が8言語で変わる', JSON.stringify(seen.map(x => x.slice(0, 24))));
  check(errs.length === 0, '画面の例外なし', errs.join(';'));
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
