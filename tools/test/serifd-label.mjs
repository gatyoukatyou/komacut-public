/** 書体 serifD（Zen Kurenaido）の表示名「ペン字風」（2026-10-03 に「飾り明朝」から改名・決定）。
 * A. 旧版（0.1.0-beta.15・表示名「飾り明朝」）で、吹き出し・見出し・作者に serifD を使って保存した作品（fixtures/serifd-old-work.json）。
 *    作品は表示名ではなく id で書体を記録している
 * B. 新しい版で開くと、書体は serifD のまま（Zen Kurenaido で描く・Google Fonts に Zen Kurenaido を頼む）。選択肢は「ペン字風」
 * C. 8言語で、表示名が訳される（「飾り明朝」はどこにも出ない）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/serifd-label.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const OLD = fs.readFileSync(path.join(root, 'tools/test/fixtures/serifd-old-work.json'), 'utf8');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. 旧版の作品 ---');
check(!/飾り明朝/.test(OLD) && (OLD.match(/"serifD"/g) || []).length === 3, '旧版の作品は、書体を表示名でなく id（serifD）で記録している', String((OLD.match(/"serifD"/g) || []).length));

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const errs = []; collectPageErrors(page, errs);
  const fontReq = [];
  await page.route(/^https?:/, r => { const u = r.request().url(); if (/fonts\.googleapis\.com/.test(u)) fontReq.push(decodeURIComponent(u)); return r.abort(); });
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. 新しい版で開く ---');
  const b = await page.evaluate(async (data) => {
    const r = await KomaAPI.call('project', { action: 'load', data });
    const o = state.objects.find(x => x.text === 'ペン字の見本');
    state.sel = { kind: 'obj', i: state.objects.indexOf(o) }; syncInspector(); render();
    const sel = document.getElementById('o-font');
    return { ok: r.ok, font: o && o.font, title: state.pages[0].titleFont, author: state.pages[0].authorFont, fam: FONTMAP.serifD,
      selVal: sel.value, selText: sel.options[sel.selectedIndex].textContent, saved: (await KomaAPI.call('project', { action: 'save' })).data };
  }, OLD);
  await page.waitForTimeout(300);
  check(b.ok && b.font === 'serifD' && b.title === 'serifD' && b.author === 'serifD', '吹き出し・見出し・作者の書体は serifD のまま', JSON.stringify({ font: b.font, title: b.title, author: b.author }));
  check(/^"Zen Kurenaido"/.test(b.fam) && fontReq.some(u => /family=Zen[+ ]Kurenaido/.test(u)), 'Zen Kurenaido で描く（Google Fonts に Zen Kurenaido を頼む）', JSON.stringify({ fam: b.fam, fontReq }));
  check(b.selVal === 'serifD' && b.selText === 'ペン字風', '書体の選択肢は「ペン字風」が選ばれている', JSON.stringify({ selVal: b.selVal, selText: b.selText }));
  check((b.saved.match(/"serifD"/g) || []).length === 3 && !/ペン字風|飾り明朝/.test(b.saved), '保存し直しても id のまま（表示名は作品に入らない）');

  console.log('--- C. 8言語 ---');
  const want = { ja: 'ペン字風', en: 'Pen script', 'zh-TW': '鋼筆字風', 'zh-CN': '钢笔字风', ko: '펜글씨풍', fr: 'Écriture au stylo', es: 'Letra de pluma', pt: 'Letra de caneta' };
  const got = {};
  for (const l of Object.keys(want)) got[l] = await page.evaluate(l => { setLang(l); return [...document.getElementById('o-font').options].find(o => o.value === 'serifD').textContent; }, l);
  const bad = Object.keys(want).filter(l => got[l] !== want[l]);
  check(bad.length === 0, '表示名が8言語で訳される', JSON.stringify(got));
  await page.evaluate(() => setLang('ja'));
  const anywhere = await page.evaluate(() => document.body.innerText.includes('飾り明朝') || [...document.querySelectorAll('option')].some(o => o.textContent.includes('飾り明朝')));
  check(!anywhere, '「飾り明朝」は画面のどこにも出ない');
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
