/** 入口の統合の2本目（#158）：AI の道具を選んだものの近くに出し、鍵（API キー）が無くても押せるようにする。押したら「AI設定」を開いて案内する。
 * A. 画像パレットの AI の欄は「AIで描く・描き直す」。鍵が無くても「このコマの絵を作る」「描き直す」「まとめて生成」は押せる（以前は無効）
 * B. 押すと AI設定が開き、何を設定すればよいか（画像は②・テーマは①）を上に出して、その節まで送る。作品・undo は変わらず、提供元へは何も送らない
 * C. 上部の「AI設定」から開いたときは案内を出さない。操作層（KomaAPI）から呼んだときは画面を開かない（NO_IMAGE_AI を返すだけ）
 * D. 英語の画面では案内も英語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ai-need-158.mjs
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  const sent = [];
  await page.route(/^https?:/, r => { sent.push(r.request().url()); return r.abort(); });
  await page.goto('file://' + studio); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(async () => {
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, prompt: '屋上で空を見上げる' });
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
  });
  const snap = () => page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length }));
  const modal = () => page.evaluate(() => {
    const m = document.getElementById('ai-modal'), need = document.getElementById('ai-need');
    const body = m.querySelector('.modalbody'), sec = id => { const h = document.getElementById(id); const r = h.getBoundingClientRect(), b = body.getBoundingClientRect(); return r.top >= b.top - 1 && r.top < b.bottom; };
    return { open: !m.hidden, need: need.hidden ? '' : need.textContent, imageInView: sec('ai-sec-image'), textInView: sec('ai-sec-text') };
  });
  const close = () => page.evaluate(() => { document.getElementById('ai-close').click(); });

  console.log('--- A. 道具は鍵が無くても押せる ---');
  const a = await page.evaluate(() => ({
    hasKey: AI.hasImage() || !!AI.cfg.text.key,
    title: document.querySelector('#ins-panel h3[data-section-key="1. 絵をつくる"]')?.textContent.trim().replace(/[?？]$/, ''),
    gen: document.getElementById('p-gen').disabled, redraw: document.getElementById('p-redraw').disabled, batch: document.getElementById('batch-start').disabled }));
  check(!a.hasKey, '前提：AI の鍵は設定していない');
  check(a.title === 'AIで描く・描き直す', '画像パレットの AI の欄は「AIで描く・描き直す」', a.title);
  check(!a.gen && !a.redraw && !a.batch, '「このコマの絵を作る」「描き直す」「まとめて生成」は無効にしない（以前は鍵が無いと押せなかった）', JSON.stringify(a));

  console.log('--- B. 押すと AI設定を開いて案内する ---');
  const s0 = await snap();
  await page.evaluate(() => openPalette('pal-adjust'));
  await page.click('#p-gen');
  let m = await modal();
  check(m.open && /②で画像AI/.test(m.need) && m.imageInView, '「このコマの絵を作る」→ AI設定が開き、②（画像AI）の案内とその節が見える', JSON.stringify(m));
  await close();
  await page.evaluate(() => { document.getElementById('btn-names').click(); document.getElementById('ai-batch-fold').open = true; });
  await page.click('#batch-start');
  await page.waitForFunction(() => !document.getElementById('ai-modal').hidden, null, { timeout: 3000 }).catch(() => {});
  m = await modal();
  check(m.open && /②で画像AI/.test(m.need), '「まとめて生成」→ 同じく②の案内', JSON.stringify(m));
  await close();
  await page.evaluate(() => { document.getElementById('ai-theme-fold').open = true; document.getElementById('ai-theme').value = '締切前日の会社員'; });
  await page.click('#ai-run');
  m = await modal();
  check(m.open && /①で構成AI/.test(m.need) && m.textInView, '「テーマから全部組み立てる」→ ①（構成AI）の案内とその節が見える', JSON.stringify(m));
  await close();
  await page.click('#ai-cards .aicard[data-panel="0"] [data-act="gen"]').catch(async () => {
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); syncAINamelist(); });
    await page.click('#ai-cards .aicard[data-panel="0"] [data-act="gen"]');
  });
  m = await modal();
  check(m.open && /②で画像AI/.test(m.need), 'ネームのカードの「AIで生成」→ ②の案内', JSON.stringify(m));
  await close();
  const s1 = await snap();
  check(s1.doc === s0.doc && s1.undo === s0.undo, '案内を出しても、作品と undo は変わらない');
  check(sent.length === 0, '提供元へは何も送らない', sent.slice(0, 3).join(' '));

  console.log('--- C. ほかの開き方 ---');
  await page.click('#btn-ai-cfg');
  m = await modal();
  check(m.open && m.need === '', '上部の「AI設定」から開いたときは、案内を出さない', JSON.stringify(m));
  await close();
  const api = await page.evaluate(async () => { const r = await KomaAPI.call('assets', { action: 'batchStart' }); return { code: r.error?.code, open: !document.getElementById('ai-modal').hidden }; });
  check(api.code === 'NO_IMAGE_AI' && !api.open, '操作層から呼んだときは NO_IMAGE_AI を返すだけで、画面は開かない', JSON.stringify(api));

  console.log('--- D. 英語 ---');
  await page.evaluate(() => setLang('en'));
  await page.click('#p-gen').catch(async () => { await page.evaluate(() => openPalette('pal-adjust')); await page.click('#p-gen'); });
  m = await modal();
  check(m.open && /set the image AI provider/.test(m.need) && !/[぀-ヿ]/.test(m.need), '英語の画面では案内も英語', m.need);
  const enTitle = await page.evaluate(() => document.querySelector('#ins-panel h3[data-section-key="1. 絵をつくる"]')?.textContent.trim().replace(/[?？]$/, ''));
  check(enTitle === 'Draw or redraw with AI', '欄の名前も英語', enTitle);
  await close();

  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
