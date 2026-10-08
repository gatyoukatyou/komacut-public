/** 配布物のライセンスの表記（Apache-2.0・Komacut #88 の決定。照合で、配布物に表記が無いと分かった）。
 * A. studio.html の先頭（DOCTYPE の直後）に Apache-2.0 の定型の表記があり、著作権者と年は LICENSE と同じ
 * B. ヘルプの「このアプリについて」に、版・著作権・ライセンス（apache.org）・プライバシーポリシー（komacut.ink）への案内。
 *    リンクは別のタブで開き、開いた先へ参照元を渡さない。英語の画面では英語。配布サイト版（AI なし）でも出る
 * C. 操作層の describe が license:'Apache-2.0' を返す
 * D. 書き出す「動くコマの HTML」は再生のためにアプリのコードを含むので、その先頭にも表記がある。
 *    対象は再生用のプログラムで、漫画の絵と文字の権利は作者にあることを日英で書く
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/license-notice.mjs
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

console.log('--- A. ファイルの先頭 ---');
const html = fs.readFileSync(studio, 'utf8');
const license = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
const owner = (license.match(/Copyright (\d{4} \S+)/) || [])[1];
const head = html.slice(0, html.indexOf('<html'));
check(/^<!DOCTYPE html>\n<!--/.test(html), 'DOCTYPE の直後に表記のコメントがある（DOCTYPE は先頭のまま）');
check(!!owner && head.includes(`Copyright ${owner}`), '著作権者と年は LICENSE と同じ', String(owner));
check(head.includes('Licensed under the Apache License, Version 2.0') && head.includes('http://www.apache.org/licenses/LICENSE-2.0')
  && head.includes('WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND'), 'Apache-2.0 の定型の表記（許諾・入手先・無保証）');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. ヘルプの「このアプリについて」 ---');
  await page.click('#help-open');
  const about = () => page.evaluate(() => {
    const s = document.getElementById('about-section'), a = id => document.getElementById(id);
    return s && { shown: s.getClientRects().length > 0, title: a('about-title').textContent, ver: a('about-version').textContent, text: s.textContent.replace(/\s+/g, ' ').trim(),
      license: [a('about-license').href, a('about-license').target, a('about-license').rel], privacy: [a('about-privacy').href, a('about-privacy').target, a('about-privacy').rel, a('about-privacy').textContent],
      terms: [a('about-terms').href, a('about-terms').target, a('about-terms').rel, a('about-terms').textContent] };
  });
  const b = await about();
  const ver = await page.evaluate(() => 'Komacut v' + APP_VERSION);
  check(b && b.shown && b.title === 'このアプリについて' && b.ver === ver && b.text.includes('© 2026 gatyoukatyou'), '版と著作権を出す', JSON.stringify(b && { ver: b.ver, text: b.text }));
  check(b && b.license[0] === 'https://www.apache.org/licenses/LICENSE-2.0' && b.text.includes('ライセンス：Apache License 2.0'), 'ライセンスは Apache License 2.0 で、本文へのリンク', JSON.stringify(b && b.license));
  check(b && b.privacy[0] === 'https://komacut.ink/privacy.html' && b.privacy[3] === 'プライバシーポリシー', 'プライバシーポリシーへのリンク', JSON.stringify(b && b.privacy));
  check(b && b.terms[0] === 'https://komacut.ink/terms.html' && b.terms[3] === '利用条件', '利用条件へのリンク');
  check(b && [b.license, b.privacy, b.terms].every(l => l[1] === '_blank' && /noopener/.test(l[2]) && /noreferrer/.test(l[2])), 'リンクは別のタブで開き、参照元を渡さない');
  await page.evaluate(() => setLang('en'));
  const en = await about();
  check(en.title === 'About this app' && en.text.includes('License: Apache License 2.0') && en.privacy[3] === 'Privacy Policy' && !/[぀-ヿ]/.test(en.text), '英語の画面では英語', en.text);
  check(en.terms[3] === 'Terms of Use', '英語の利用条件リンク');
  for (const lang of ['zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) {
    await page.evaluate(lang => setLang(lang), lang);
    const translated = await about();
    check(translated.terms[3].includes('日本語 / English'), `${lang}: 利用条件は日英のみと明示`);
  }
  await page.evaluate(() => { setLang('ja'); document.getElementById('help-dialog').close(); });

  console.log('--- C. 操作層 ---');
  const d = await page.evaluate(() => KomaAPI.call('describe'));
  check(d.ok && d.license === 'Apache-2.0', 'describe が license:"Apache-2.0" を返す', String(d.license));

  console.log('--- D. 動くコマの HTML ---');
  const ex = await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); const r = await KomaAPI.call('export', { what: 'html', inline: true }); return { ok: r.ok, dataUrl: r.dataUrl, code: r.error && r.error.code }; });
  const doc = ex.ok ? Buffer.from(ex.dataUrl.split(',')[1], 'base64').toString('utf8') : '';
  const script = doc.slice(doc.indexOf('<script>'), doc.indexOf('<script>') + 600);
  check(ex.ok && script.includes(`Copyright ${owner}`) && script.includes('Licensed under the Apache License, Version 2.0'), '再生のコードの先頭に表記がある', ex.ok ? script.slice(0, 160) : String(ex.code));
  check(script.includes('この HTML に含まれる再生用のプログラムは Apache-2.0 です。漫画の絵と文字の権利は作者に帰属します。')
    && script.includes('The playback code in this HTML is licensed under Apache-2.0. Rights to the comic artwork and text belong to its author.'),
    '対象は再生用のプログラムで、漫画の絵と文字の権利は作者にあると日英で書く');

  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();

  console.log('--- E. 配布サイト版（https で配信・AI なし）でも出る ---');
  const c2 = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const p2 = await c2.newPage();
  await p2.route(/^https?:/, r => r.request().url() === 'https://komacut.test/app/'
    ? r.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html }) : r.abort());
  await p2.goto('https://komacut.test/app/'); await p2.evaluate(() => window.KOMA_READY);
  await p2.click('#help-open');
  const h = await p2.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay'), shown: document.getElementById('about-section').getClientRects().length > 0 }));
  check(h.noRelay && h.shown, '配布サイト版でも「このアプリについて」を出す', JSON.stringify(h));
  await c2.close();
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
