/** API キーの欄の上の案内（監査R2・案D）。
 * 案内の3点：保存のされ方／共用のパソコンでは使わない／消し方。
 * 保存のされ方は開き方で変わる。file:// は「キーと接続先を保存しない・保存したいときは koma serve」（#255）、ほかは「暗号化せずに保存される」
 * A. 手元で開く版（file://・local）：AI設定を開くと、構成AI・画像AI の両方のキーの欄のすぐ上に案内が出て、3点すべてが入る。英語でも出る
 * B. koma serve（served）：案内は出て、「暗号化せずに保存される」になる（file:// 向けの文は出ない）
 * C. 公開サイト版（web）：AI の画面が無いので、案内も出ない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ai-key-note-r2.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { createServer } from '../src/server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const notes = page => page.evaluate(() => [...document.querySelectorAll('.ai-key-note')].map(n => {
  const key = n.parentElement.querySelector('input[type=password]') || n.nextElementSibling?.querySelector('input[type=password]');
  const below = n.nextElementSibling && n.nextElementSibling.querySelector('input[type=password]');
  const f = n.querySelector('.file-only');
  return { shown: n.getClientRects().length > 0, text: n.innerText.replace(/\s+/g, ' '), fileOnly: !!f && f.getClientRects().length > 0, keyBelow: below ? below.id : null };
}));

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
let srv = null;
try {
  console.log('--- A. 手元で開く版（file://） ---');
  {
    const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
    const errs = []; collectPageErrors(page, errs);
    await page.route(/^https?:/, r => r.abort());
    await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);
    await page.click('#btn-ai-cfg');
    const n = await notes(page);
    check(n.length === 2 && n.every(x => x.shown) && n.map(x => x.keyBelow).sort().join() === 'ai-i-key,ai-t-key', '構成AI・画像AI の両方のキーの欄のすぐ上に、案内が出る', JSON.stringify(n.map(x => ({ shown: x.shown, keyBelow: x.keyBelow }))));
    const t = n[0] ? n[0].text : '';
    check(/API キーと接続先を保存しません/.test(t) && /koma serve/.test(t) && !/暗号化せずに保存/.test(t) && /共用のパソコンでは使わない/.test(t) && /「キーを消去」で消せます/.test(t) && n.every(x => x.fileOnly),
      '3点（キーと接続先を保存しない・保存したいときは koma serve／共用のパソコンでは使わない／消し方）がすべて入る', t);
    await page.evaluate(() => setLang('en'));
    const en = await notes(page);
    check(/not saved/.test(en[0].text) && /koma serve/.test(en[0].text) && !/without encryption/.test(en[0].text) && /shared computer/.test(en[0].text) && /Clear key/.test(en[0].text) && !/[぀-ヿ]/.test(en[0].text), '英語の画面では英語', en[0].text);
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await page.close();
  }

  console.log('--- B. koma serve（served） ---');
  {
    srv = createServer({ extraHosts: ['127.0.0.1'] });
    const port = (await srv.listen(0)).port;
    const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
    await page.goto(`http://127.0.0.1:${port}/`); await page.evaluate(() => window.KOMA_READY);
    await page.waitForFunction(() => window.SYNC && SYNC.on === true, null, { timeout: 10000 }).catch(() => {});
    const env = await page.evaluate(() => ({ on: SYNC.on, noRelay: document.body.classList.contains('no-relay') }));
    await page.click('#btn-ai-cfg');
    const n = await notes(page);
    check(env.on && !env.noRelay && n.length === 2 && n.every(x => x.shown) && n.every(x => !x.fileOnly) && /暗号化せずに保存/.test(n[0].text) && !/保存しません/.test(n[0].text) && /共用のパソコン/.test(n[0].text),
      '案内は出て「暗号化せずに保存される」になり、file:// 向けの「保存しない」は出ない', JSON.stringify({ env, n: n.map(x => ({ shown: x.shown, fileOnly: x.fileOnly })) }));
    await page.close();
  }

  console.log('--- C. 公開サイト版（web） ---');
  {
    const html = fs.readFileSync(studio);
    const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
    await page.route(/^https?:/, r => r.request().url() === 'https://komacut.test/app/'
      ? r.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html }) : r.abort());
    await page.goto('https://komacut.test/app/'); await page.evaluate(() => window.KOMA_READY);
    const w = await page.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay'), btn: document.getElementById('btn-ai-cfg').getClientRects().length > 0,
      shown: [...document.querySelectorAll('.ai-key-note')].some(n => n.getClientRects().length > 0) }));
    check(w.noRelay && !w.btn && !w.shown, 'AI の画面が無いので、案内も出ない', JSON.stringify(w));
    await page.close();
  }
} finally { if (srv) await srv.close?.(); await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
