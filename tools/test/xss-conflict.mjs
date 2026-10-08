/** M-3: 競合モーダルの updatedBy 注入が DOM 要素を生まないこと。
 * PUT /api/doc {by:"<img onerror=…>"} や ?as=<svg onload> 経由でも
 * localStorage['koma-ai']（APIキー）に届く実行経路を作らない。
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/xss-conflict.mjs
 */
import { chromium } from 'playwright';
import path from 'node:path';
import url from 'node:url';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const PAYLOAD = '<img src=x onerror="window.__xss=1"><svg onload="window.__xss=2">';
const browser = await chromium.launch(process.env.KOMA_CHROMIUM ? { executablePath: process.env.KOMA_CHROMIUM } : {});
try {
  // ?as= にタグを入れて開いても実行されないこと
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  const errs = [];
  collectPageErrors(p, errs);
  await p.goto('file://' + STUDIO + '?as=<svg onload="window.__xss3=1">');
  await p.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await p.evaluate(() => window.KOMA_READY);
  check(await p.evaluate(() => window.__xss3) === undefined, '?as= のタグは実行されない');

  // 競合モーダルに攻撃文字列を渡す（サーバー経由の updatedBy と同じもの）
  const r = await p.evaluate((payload) => {
    showConflict({ updatedBy: payload, updatedAt: '2026-01-01T00:00:00' });
    const box = document.getElementById('cf-msg');
    const tags = [...box.querySelectorAll('*')].map(e => e.tagName.toLowerCase()).sort();
    const text = box.textContent;
    return { tags, text, fired: window.__xss, modalShown: !document.getElementById('conflict-modal').hidden };
  }, PAYLOAD);
  check(r.fired === undefined, 'onerror/onload は発火しない', String(r.fired));
  check(r.tags.join(',') === 'b,br', '要素は b/br のみ（img/svg は生まれない）', r.tags.join(','));
  check(r.text.includes(PAYLOAD), '攻撃文字列はテキストとして残る（消さない）', r.text.slice(0, 120));
  check(r.modalShown === true, 'モーダル自体は表示される');
  // localStorage の APIキー領域に触れていないこと
  const ls = await p.evaluate(() => Object.keys({ ...localStorage }));
  check(!ls.some(k => /xss|img|svg/i.test(k)), 'localStorage にゴミを作らない', ls.join(','));
  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
