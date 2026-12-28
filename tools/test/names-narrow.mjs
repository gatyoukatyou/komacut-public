/** 幅の狭い画面でネーム列を開いたときの割り付けの試験。
 * 761〜1100px では、ネーム列を開くと列が5本（左の列・ネーム・連結帯・紙面・右の列）になり、固定の幅だけで 768px ある。
 * 768×1024 では紙面の列が 0px になり、紙面が幅 23px に縮んで右の列と重なっていた。
 * 縦長の画面では、左右の列はそのままにして、真ん中の列を上下に分ける（上に紙面・下にネーム列）。
 * A. 縦長（768×1024・834×1194・1024×1366）：紙面とネーム列が真ん中の列に上下に並び、紙面に幅が残る。左右の列と重ならない。
 *    ネーム列は下の段に収まり（ページ帯に重ならない）、まとめて1本でスクロールし、件数と検索の帯は上に残る。ページへ送ると見出しが帯に隠れない。連結帯と線は出さない。
 *    カードを押すとコマが選ばれる。左右を入れ替えても真ん中は同じ。閉じると元の3本に戻り、紙面の大きさも戻る
 * B. 変えないもの：横長（1000×800）・広い画面（1160×880）・アイコンモード（768×1024）は5本のまま
 * KOMA_NAMES_NARROW_EVIDENCE=<フォルダ> を渡すと、768×1024 の画面写真を書き出す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/names-narrow.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = pathToFileURL(path.join(root, 'studio.html')).href;
const evidence = process.env.KOMA_NAMES_NARROW_EVIDENCE || '';
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 1200)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);

/** 割り付けを測る（左・右・上・下・幅・高さ。見えないものは null） */
const measure = page => page.evaluate(() => {
  const box = s => { const e = document.querySelector(s); if (!e || getComputedStyle(e).display === 'none') return null;
    const r = e.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  return { cols: getComputedStyle(document.querySelector('main')).gridTemplateColumns.split(' ').length,
    main: box('main'), left: box('#dock-left'), right: box('#dock-right'), stagecol: box('.stagecol'), stage: box('#stage'),
    names: box('#ai-namelist'), head: box('#ai-name-head'), connector: box('#ai-connector'), links: box('#ai-links'),
    swap: document.querySelector('main').classList.contains('swap'), icon: document.body.classList.contains('icon-mode') };
});
async function openPage(browser, w, h, icon = false) {
  const page = await (await browser.newContext({ locale: 'ja-JP', viewport: { width: w, height: h } })).newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(studio);
  await page.evaluate(() => window.KOMA_READY);
  if (icon) await page.evaluate(() => setIconMode(true));
  return { page, errs };
}
const setNames = async (page, open) => { await page.evaluate(o => KomaAPI.call('project', { action: 'ui', names: o }), open); await nextFrames(page, 3); };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  console.log('--- A. 縦長の画面：真ん中の列を上下に分ける ---');
  for (const [w, h] of [[768, 1024], [834, 1194], [1024, 1366]]) {
    const at = `${w}×${h}`;
    const { page, errs } = await openPage(browser, w, h);
    await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'add' }); await KomaAPI.call('pages', { action: 'add' }); await KomaAPI.call('pages', { action: 'goto', index: 1 }); });
    const closed = await measure(page);
    await setNames(page, true);
    const m = await measure(page);
    if (evidence && w === 768) { fs.mkdirSync(evidence, { recursive: true }); await page.screenshot({ path: path.join(evidence, 'after-768x1024.png') }); }
    check(m.cols === 3 && m.stagecol && m.names && m.stagecol.l === m.names.l && m.stagecol.w === m.names.w && m.stagecol.b <= m.names.t + 1,
      `${at}：紙面とネーム列が真ん中の列に上下に並ぶ（列は3本）`, J(m));
    check(m.stagecol.w >= 300 && m.stage && m.stage.w >= 120 && m.stage.l >= m.stagecol.l && m.stage.r <= m.stagecol.r,
      `${at}：紙面に幅が残る（列 ${m.stagecol?.w}px・紙面 ${m.stage?.w}px。直す前は 0px・23px）`, J({ stagecol: m.stagecol, stage: m.stage }));
    check(m.stagecol.l >= m.left.r - 1 && m.stagecol.r <= m.right.l + 1 && m.names.l >= m.left.r - 1 && m.names.r <= m.right.l + 1,
      `${at}：紙面とネーム列は左右の列と重ならない`, J({ left: m.left, right: m.right, stagecol: m.stagecol, names: m.names }));
    check(m.names.h >= 200 && m.names.b <= m.main.b + 1, `${at}：ネーム列は下の段に収まる（高さ ${m.names.h}px・ページ帯に重ならない）`, J({ names: m.names, main: m.main }));
    check(!m.connector && !m.links, `${at}：連結帯と線は出さない`, J({ connector: m.connector, links: m.links }));
    // まとめて1本でスクロールし、件数と検索の帯は上に残る
    const sc = await page.evaluate(() => { const nl = document.getElementById('ai-namelist'); nl.scrollTop = 400; return { top: nl.scrollTop, can: nl.scrollHeight > nl.clientHeight }; });
    await nextFrames(page, 2);
    const m2 = await measure(page);
    check(sc.can && sc.top > 0 && Math.abs(m2.head.t - m2.names.t) <= 1, `${at}：ネーム列はまとめてスクロールし、件数と検索の帯は上に残る`, J({ sc, head: m2.head, names: m2.names }));
    if (evidence && w === 768) await page.screenshot({ path: path.join(evidence, 'after-768x1024-scrolled.png') });
    // ページへ送ると（シナリオの表のページ番号と同じ送り方）、その見出しが件数と検索の帯に隠れずに見える
    const sent = await page.evaluate(() => { const d = document.querySelector('#ai-cards .aipagediv[data-page="2"]'); d.scrollIntoView({ block: 'start' });
      const r = d.getBoundingClientRect(), bar = document.getElementById('ai-name-head').getBoundingClientRect(), list = document.getElementById('ai-namelist').getBoundingClientRect();
      return { gap: Math.round(r.top - bar.bottom), inside: r.bottom <= list.bottom }; });
    check(sent.gap >= 0 && sent.gap < 20 && sent.inside, `${at}：ページへ送ると、その見出しが件数と検索の帯の下に見える`, J(sent));
    // カードを押すとコマが選ばれる（いつもの動き）
    await page.locator('#ai-cards .aicard').nth(1).click({ position: { x: 24, y: 12 } });
    const sel = await page.evaluate(() => state.sel);
    check(sel && sel.kind === 'panel' && sel.i === 1, `${at}：カードを押すと、そのコマが選ばれる`, J(sel));
    // 左右を入れ替えても、真ん中は同じ
    await page.click('#btn-swap'); await nextFrames(page, 3);
    const s = await measure(page);
    check(s.swap && s.right.l === 0 && s.left.r === w && s.stagecol.l === m.stagecol.l && s.names.l === m.names.l,
      `${at}：左右を入れ替えても、紙面とネーム列は真ん中の列のまま`, J({ right: s.right, left: s.left, stagecol: s.stagecol }));
    await page.click('#btn-swap'); await nextFrames(page, 3);
    // 閉じると元に戻る
    await setNames(page, false);
    const c = await measure(page);
    check(c.cols === 3 && !c.names && c.stagecol.w === closed.stagecol.w && c.stage.w === closed.stage.w,
      `${at}：閉じると元の3本に戻り、紙面の大きさも戻る`, J({ closed: { stagecol: closed.stagecol, stage: closed.stage }, now: { stagecol: c.stagecol, stage: c.stage } }));
    check(errs.length === 0, `${at}：ページの例外・アプリの警告が無い`, J(errs));
    await page.context().close();
  }

  console.log('--- B. 変えないもの：横長・広い画面・アイコンモードは5本のまま ---');
  for (const [w, h, icon, minCol] of [[1000, 800, false, 230], [1160, 880, false, 320], [768, 1024, true, 300]]) {
    const at = `${w}×${h}${icon ? '（アイコンモード）' : ''}`;
    const { page, errs } = await openPage(browser, w, h, icon);
    await setNames(page, true);
    const m = await measure(page);
    check(m.icon === icon && m.cols === 5 && m.connector && m.stagecol.w >= minCol && m.names.r <= m.connector.l + 1 && m.connector.r <= m.stagecol.l + 1,
      `${at}：ネーム・連結帯・紙面が横に並ぶ5本のまま（紙面の列 ${m.stagecol?.w}px）`, J(m));
    check(errs.length === 0, `${at}：ページの例外・アプリの警告が無い`, J(errs));
    await page.context().close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
