/** 配布サイト版では AI の設定を読み書きしない（Komacut#88）。前の版で残った鍵は、起動したときに読まずに消す。
 * A. https の別ホスト（配布サイト版・web）：前の版が残した koma-ai（鍵入り）・koma-ai-models を、起動したときに消す。
 *    起きるのは削除だけで、読み出し・保存は0件。鍵の値はコンソールにも出ない。
 *    そのあとの編集・ブラウザ保存・書き出し・操作層の aiStatus set でも読み書きしない。AI は NO_RELAY で断る
 * B. 手元で開く版（file://・local）：消さない。AI設定を保存して、開き直すと戻る（キーと接続先は保存せず、保存領域にあっても使わない。#234・#255）
 * C. koma serve（http://127.0.0.1・served）：消さない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/hosted-ai-storage-88.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const html = fs.readFileSync(studio);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const SECRET = 'sk-left-by-old-version-9999';
const OLD_AI = JSON.stringify({ text: { prov: 'openai', model: '', key: SECRET, base: '' }, image: { prov: '', model: '', key: '', base: '' } });
const OLD_MODELS = JSON.stringify({ text: { ckey: 'openai|', list: ['m1'] }, image: { ckey: '', list: [] } });
const SPY = () => { window.__st = []; for (const m of ['getItem', 'setItem', 'removeItem']) { const f = Storage.prototype[m];
  Storage.prototype[m] = function (k, ...r) { if (this === window.localStorage && /^koma-ai/.test(String(k))) window.__st.push(m + ':' + k); return f.call(this, k, ...r); }; } };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
/** origin で前の版の鍵を入れておき、spy を付けてアプリを開く。serve：その URL でアプリを返す */
async function openWithOldKeys(appUrl, { serve }) {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  const logs = []; page.on('console', m => logs.push(m.text()));
  const origin = new URL(appUrl).origin;
  if (serve) await page.route(/^https?:/, r => { const u = r.request().url();
    if (u === appUrl) return r.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: html });
    if (u === origin + '/seed') return r.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>seed</title>' });
    return r.abort(); });
  else await page.route(/^https?:/, r => r.abort());
  await page.goto(serve ? origin + '/seed' : appUrl);
  if (!serve) await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(([a, m]) => { localStorage.setItem('koma-ai', a); localStorage.setItem('koma-ai-models', m); }, [OLD_AI, OLD_MODELS]);
  await page.addInitScript(SPY);
  if (serve) await page.goto(appUrl); else await page.reload();
  await page.evaluate(() => window.KOMA_READY); await page.waitForTimeout(500);
  return { ctx, page, errs, logs };
}
try {
  console.log('--- A. 配布サイト版（web） ---');
  {
    const { ctx, page, errs, logs } = await openWithOldKeys('https://komacut.test/app/', { serve: true });
    const boot = await page.evaluate(() => window.__st.splice(0));
    const left = await page.evaluate(() => Object.keys(localStorage).filter(k => /^koma-ai/.test(k)));
    check(boot.length === 2 && boot.every(x => x.startsWith('removeItem:')) && boot.includes('removeItem:koma-ai') && boot.includes('removeItem:koma-ai-models') && left.length === 0,
      '起動したとき、前の版が残した koma-ai・koma-ai-models を消す（削除だけ。読み出し・保存は0件）', JSON.stringify({ boot, left }));
    check(!logs.some(l => l.includes(SECRET)), '消した鍵の値は、コンソールにも出ない', String(logs.filter(l => l.includes(SECRET)).length));
    const r = await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      const pid = state.panels[0].id;
      await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'こんにちは' });
      await KomaAPI.call('project', { action: 'saveBrowser' });
      await KomaAPI.call('export', { what: 'png', inline: true });
      const set = await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: 'sk-test-0000' });
      const plan = await KomaAPI.call('applyPlan', { action: 'plan', theme: 'テスト' });
      return { plan: plan.error && plan.error.code, st: window.__st.splice(0), keys: Object.keys(localStorage), noRelay: document.body.classList.contains('no-relay') };
    });
    check(r.st.length === 0 && !r.keys.some(k => /^koma-ai/.test(k)), '編集・ブラウザ保存・書き出し・aiStatus set のあとも、koma-ai を読み書きしない（保存領域に残らない）', JSON.stringify({ st: r.st, keys: r.keys }));
    check(r.noRelay && r.plan === 'NO_RELAY', 'AI は画面に出さず、呼んでも NO_RELAY で断る', JSON.stringify({ noRelay: r.noRelay, plan: r.plan }));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- B. 手元で開く版（file://・local） ---');
  {
    const { ctx, page } = await openWithOldKeys(pathToFileURL(studio).href, { serve: false });
    const boot = await page.evaluate(() => window.__st.splice(0));
    const kept = await page.evaluate(async () => ({ left: Object.keys(localStorage).filter(k => /^koma-ai/.test(k)).sort(), st: (await KomaAPI.call('aiStatus')).text }));
    check(!boot.some(x => x.startsWith('removeItem:')) && kept.left.join() === 'koma-ai,koma-ai-models' && kept.st.provider === 'openai' && !kept.st.configured,
      '消さない（残っていた設定を使う。キーは保存領域から使わない）', JSON.stringify({ boot, kept }));
    await page.evaluate(() => KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'xai', apiKey: 'sk-test-1111' }));
    const saved = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('koma-ai')).text.prov; } catch (_) { return null; } });
    await page.reload(); await page.evaluate(() => window.KOMA_READY);
    const back = await page.evaluate(async () => (await KomaAPI.call('aiStatus')).text);
    check(saved === 'xai' && back.provider === 'xai' && back.configured === false, 'AI設定を保存し、開き直すと戻る（キーは戻らない）', JSON.stringify({ saved, back }));
    await ctx.close();
  }

  console.log('--- C. koma serve（http://127.0.0.1・served） ---');
  {
    const { ctx, page } = await openWithOldKeys('http://127.0.0.1:47123/', { serve: true });
    const boot = await page.evaluate(() => window.__st.splice(0));
    const left = await page.evaluate(() => Object.keys(localStorage).filter(k => /^koma-ai/.test(k)).sort());
    check(!boot.some(x => x.startsWith('removeItem:')) && left.join() === 'koma-ai,koma-ai-models', '消さない', JSON.stringify({ boot, left }));
    await ctx.close();
  }
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
