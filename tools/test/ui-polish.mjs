/** 画面の微修正（2026-09-25）の回帰試験。
 * A. メニューバー: 「ロゴ │ ネーム │ 文書 … 編集対象 … 戻す・進める │ 画面の並べ方 │ 設定 │ 保存・書き出し」の順（#158 で「手動／AI」→「ネーム」）。
 *    操作はどれも同じ高さ・同じ文字の大きさ。まとまりの間に区切り線
 * B. パレットの既定の大きさ: 左右の列は同じ幅で、パレットは列いっぱい（同じ列の中で幅がそろう）。高さの上限はどれも同じ
 * C. テーマ欄: ネーム列の一番上でたたむ。作品が空なら開いて始まり、ネームを書き始めたらたたむ。
 *    利用者が開け閉めしたら、以後は自動で変えない
 * D. ネーム列を開いてもコマ割り（テンプレート）を選べる: 「コマ割り」は左の列の「ページ」の組の先頭のまま（#158 で画面は1つ）
 * E. ネーム列を開いたままの「小さく」: ネーム列を残して左右の列がレールになり、紙面が広がる。右のレールはいつも同じ並び
 * F. 左端の背骨（たたんだパレットの縦並び）が、左の列に重ならない
 * G. 自由移動で浮かせたパレットも、列と同じ幅で出る（潰れない）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ui-polish.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 1905, height = 870 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(300);
  return { ctx, page, errs };
}
// #158：制作モードはなくなり、ネーム列の開け閉め（names）になった
const names = (page, on) => page.evaluate(on => KomaAPI.call('project', { action: 'ui', names: on }), on);

try {
  console.log('--- A. メニューバーの並びと大きさ ---');
  for (const width of [1905, 1280]) {
    const { ctx, page, errs } = await open({ width });
    for (const m of ['closed', 'names']) {
      await names(page, m === 'names'); await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const vis = e => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        const items = [...document.querySelectorAll('header > *')].filter(vis)
          .filter(e => getComputedStyle(e).position !== 'absolute' && !e.classList.contains('spacer'));
        const key = e => e.id || e.className;
        const ctrls = [...document.querySelectorAll('header > .b1, header > .b2, header > #win-menu-wrap > .b2, header .language-picker select')].filter(vis);
        const box = e => e.getBoundingClientRect();
        return {
          order: items.map(key),
          heights: ctrls.map(e => [key(e), Math.round(box(e).height)]),
          fonts: [...new Set([...document.querySelectorAll('header > .b1, header > .b2, #win-menu-btn, header .language-picker select')]
            .filter(vis).map(e => getComputedStyle(e).fontSize))],
          seps: items.filter(e => e.classList.contains('hsep')).length,
          rows: new Set(items.map(e => Math.round(box(e).top + box(e).height / 2) > 40 ? 2 : 1)).size,
        };
      });
      const at = id => r.order.indexOf(id);
      const tag = `${width}px/${m}`;
      // 「シナリオ」（ストーリーとページ割り表の画面）は「ネーム」の右に並べる（docs/scenario/design.md §4.1）
      check(r.order[0] === 'brand' && r.order[1] === 'hsep' && r.order[2] === 'btn-names' && r.order[3] === 'btn-scn' && r.order[4] === 'hsep',
        `${tag}: 「ネーム」「シナリオ」はロゴの隣（区切り線で挟む）`, r.order.slice(0, 5).join(','));
      check(r.order.at(-1) === 'hd-export' && r.order.at(-2) === 'hd-save' && r.order.at(-3) === 'hsep',
        `${tag}: 保存・書き出しが右端のまとまり`, r.order.slice(-3).join(','));
      const view = 'btn-swap', cfg = 'btn-ai-cfg';   // 画面は1つ。左右の入れ替えも AI設定（file:// は AI を使える版）も常に出る
      check(at('btn-undo') < at('btn-redo') && at('btn-redo') < at(view) && at(view) < at('win-menu-wrap')
        && at('win-menu-wrap') < at(cfg) && at(cfg) < at('help-open') && at('help-open') < at('hd-save'),
        `${tag}: 戻す・進める → 画面の並べ方 → 設定 → 保存の順`, r.order.join(','));
      check(r.seps === 5, `${tag}: まとまりの間の区切り線は5本`, String(r.seps));
      check(r.heights.length >= 10 && r.heights.every(([, h]) => h === 28), `${tag}: 操作はどれも高さ28px`, JSON.stringify(r.heights));
      check(r.fonts.length === 1, `${tag}: 操作の文字の大きさは1種類`, JSON.stringify(r.fonts));
      check(r.rows === 1, `${tag}: コマ未選択ならメニューバーは1行に収まる`, String(r.rows));
    }
    check(errs.length === 0, `${width}px: JS例外0`, errs.join(';'));
    await ctx.close();
  }

  console.log('--- B. パレットの既定の大きさ ---');
  for (const width of [1905, 1100]) {
    const { ctx, page, errs } = await open({ width });
    for (const m of ['closed', 'names']) {
      await names(page, m === 'names'); await page.waitForTimeout(150);
      const r = await page.evaluate(() => {
        const w = e => Math.round(e.getBoundingClientRect().width);
        const pals = id => [...document.querySelectorAll(`#${id} > .palette`)].filter(e => e.getClientRects().length).map(e => [e.id, w(e)]);
        const dl = document.getElementById('dock-left'), dr = document.getElementById('dock-right');
        return { left: pals('dock-left'), right: pals('dock-right'), dl: dl.getClientRects().length ? w(dl) : null, dr: w(dr),
          caps: [...new Set([...document.querySelectorAll('.palette')].filter(e => e.getClientRects().length).map(e => getComputedStyle(e).maxHeight))] };
      });
      const tag = `${width}px/${m}`;
      const same = list => list.length > 1 && list.every(([, v]) => v === list[0][1]);
      // ネーム列を開いても左の列は出たまま（#158）。どちらでも左右は同じ幅
      check(r.dl === r.dr, `${tag}: 左右の列は同じ幅`, `${r.dl} / ${r.dr}`);
      check(same(r.left), `${tag}: 左の列のパレットは同じ幅（列いっぱい）`, JSON.stringify(r.left));
      check(same(r.left.concat(r.right)), `${tag}: 左右のパレットも同じ幅`, JSON.stringify(r.left.concat(r.right)));
      check(same(r.right), `${tag}: 右の列のパレットは同じ幅（列いっぱい）`, JSON.stringify(r.right));
      check(r.caps.length === 1 && r.caps[0] !== 'none', `${tag}: 高さの上限はどのパレットも同じ`, JSON.stringify(r.caps));
    }
    check(errs.length === 0, `${width}px: JS例外0`, errs.join(';'));
    await ctx.close();
  }

  console.log('--- C. テーマ欄（ネーム列の一番上でたたむ） ---');
  {
    const { ctx, page, errs } = await open();
    await names(page, true); await page.waitForTimeout(150);
    const fold = () => page.evaluate(() => {
      const f = document.getElementById('ai-theme-fold'), list = document.getElementById('ai-namelist');
      return { open: !!f?.open, first: list.firstElementChild?.id === 'scn-strip' && list.firstElementChild.nextElementSibling === f, box: !!f?.querySelector('#ai-box'),
        foot: !!document.getElementById('ai-name-foot'), h3: getComputedStyle(document.querySelector('#ai-box h3')).display,
        summary: f?.querySelector('summary')?.textContent.trim(), nameW: Math.round(list.getBoundingClientRect().width) };
    });
    let f = await fold();
    check(f.first && f.box && !f.foot, 'テーマ欄はネーム列の上（シナリオの帯のすぐ下）にあり、下部の欄はない', JSON.stringify(f));
    check(/テーマから全部組み立てる/.test(f.summary) && f.h3 === 'none', '見出しはたたむ欄の見出しが兼ねる（中の見出しは出さない）', JSON.stringify(f));
    check(f.open, '作品が空なら、テーマ欄は開いて始まる');
    check(f.nameW === 320, 'ネーム列は320px（#158 で左の列と並ぶため、以前の380pxより細い）', String(f.nameW));
    // テーマに任せず、ネームを自分で書き始めた
    await page.fill('#ai-cards .aicard .ai-towrite', '屋上で空を見上げる');
    f = await fold();
    check(!f.open, 'ネームを書き始めたら、テーマ欄はたたむ');
    await names(page, false); await names(page, true);
    f = await fold();
    check(!f.open, '中身がある作品でネーム列を開き直すと、たたんで始まる');
    // 利用者が自分で開けたら、以後は勝手にたたまない
    await page.click('#ai-theme-fold > summary'); await page.waitForTimeout(50);
    check((await fold()).open, '見出しを押すと開く');
    await page.fill('#ai-cards .aicard .ai-towrite', '屋上で空を見上げる少年');
    await names(page, false); await names(page, true);
    check((await fold()).open, '自分で開けた後は、書いても開け閉めしても開いたまま');
    check(errs.length === 0, 'JS例外0', errs.join(';'));
    await ctx.close();
  }

  console.log('--- D. ネーム列を開いてもコマ割りを選べる ---');
  {
    const { ctx, page, errs } = await open();
    await names(page, true); await page.waitForTimeout(150);
    const where = () => page.evaluate(() => {
      const k = document.getElementById('pal-koma');
      return { dock: k.parentElement.id, visible: k.getClientRects().length > 0,
        afterGroup: k.previousElementSibling?.dataset?.group, tpl: state.tpl, cards: document.querySelectorAll('#ai-cards .aicard').length };
    });
    let r = await where();
    check(r.dock === 'dock-left' && r.afterGroup === 'page' && r.visible, 'ネーム列を開いても「コマ割り」は左の列の「ページ」の組の先頭にある（#158）', JSON.stringify(r));
    const before = r.tpl;
    await page.locator('#pal-koma').getByText('大オチ型', { exact: true }).first().click();
    await page.waitForTimeout(200);
    r = await where();
    check(r.tpl !== before && r.cards > 0, 'ネーム列を開いたままテンプレートを選べ、ネームのカードも付いてくる', JSON.stringify({ before, after: r.tpl, cards: r.cards }));
    await names(page, false); await page.waitForTimeout(100);
    r = await where();
    check(r.dock === 'dock-left' && r.afterGroup === 'page', '閉じても「コマ割り」の居場所は同じ', JSON.stringify(r));
    check(errs.length === 0, 'JS例外0', errs.join(';'));
    await ctx.close();
  }

  console.log('--- E. ネーム列を開いたままの「小さく」（アイコン表示） ---');
  {
    const { ctx, page, errs } = await open();
    await names(page, true); await page.waitForTimeout(150);
    const snap = () => page.evaluate(() => {
      const r = s => document.querySelector(s).getBoundingClientRect();
      return { icon: document.body.classList.contains('icon-mode'), cols: getComputedStyle(document.querySelector('main')).gridTemplateColumns,
        stageW: Math.round(r('.stagewrap').width), nameW: Math.round(r('#ai-namelist').width),
        rail: [...document.querySelectorAll('.rail-right .railbtn')].filter(b => b.getClientRects().length).map(b => b.dataset.rail),
        linksRight: Math.round(r('#ai-links').right), stageRight: Math.round(r('.stagewrap').right),
        open: [...document.querySelectorAll('[data-railtarget].rail-open')].map(e => e.id),
        on: [...document.querySelectorAll('.railbtn.on')].filter(b => b.getClientRects().length).map(b => b.dataset.rail) };
    });
    const before = await snap();
    await page.click('#btn-icons'); await page.waitForTimeout(250);
    const after = await snap();
    check(after.icon && after.cols.split(' ').length === 5 && /^56px 320px 40px .+ 56px$/.test(after.cols),
      'ネーム列を開いたままの「小さく」は列が5本（レール・ネーム・連結帯・紙面・レール）', after.cols);
    check(after.nameW === 320 && after.stageW > before.stageW + 150, '紙面は小さくならず、左右の列の分だけ広がる', `${before.stageW}→${after.stageW}`);
    check(after.linksRight >= after.stageRight, '連結線の描画域は紙面の右端まで届く', `${after.linksRight} / ${after.stageRight}`);
    const RIGHT_RAIL = ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tone', 'pal-figure'];
    check(JSON.stringify(after.rail) === JSON.stringify(RIGHT_RAIL), '右のレールには右の列のパレット（コマ・画像・文字・トーン・人形）が並ぶ', after.rail.join(','));
    await page.click('.rail-left .railbtn[data-rail="pal-koma"]'); await page.waitForTimeout(150);
    const opened = await snap();
    check(opened.open.includes('pal-koma') && opened.on.includes('pal-koma'), '左のレールの「コマ割り」でパレットが開き、ボタンが押された表示になる', JSON.stringify(opened));
    await page.click('.rail-left .railbtn[data-rail="pal-koma"]'); await page.waitForTimeout(100);
    await names(page, false); await page.waitForTimeout(150);
    const closed = await snap();
    check(/^56px .+ 56px$/.test(closed.cols) && closed.cols.split(' ').length === 3, 'ネーム列を閉じると「小さく」は従来どおり3本', closed.cols);
    check(JSON.stringify(closed.rail) === JSON.stringify(RIGHT_RAIL), '閉じても右のレールは同じ並び', closed.rail.join(','));
    check(errs.length === 0, 'JS例外0', errs.join(';'));
    await ctx.close();
  }

  console.log('--- F. 畳んだパレット（左端の背骨は #158 で無くした） ---');
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(() => ({ backbone: !!document.getElementById('backbone'),
      toolFolded: document.getElementById('pal-tool').classList.contains('folded'),
      mainLeft: Math.round(document.querySelector('main').getBoundingClientRect().left) }));
    check(!r.backbone && r.toolFolded && r.mainLeft === 0, '既定（ツールを畳んだ状態）でも背骨は無く、本体は左端から', JSON.stringify(r));
    // 畳んだパレットは、その場の見出しを押すと開く
    await page.click('#pal-tool .pal-title');
    const open1 = await page.evaluate(() => !document.getElementById('pal-tool').classList.contains('folded'));
    check(open1, '畳んだパレットは、その場の見出しを押すと開く');
    check(errs.length === 0, 'JS例外0', errs.join(';'));
    await ctx.close();
  }

  console.log('--- G. 浮かせたパレットも列と同じ幅で出る ---');
  {
    const { ctx, page, errs } = await open({ width: 1440, height: 900 });
    const r = await page.evaluate(() => {
      UIPREF.palFree = true; UIPREF.pal['pal-layer'] = { free: true, x: 600, y: 240 }; saveUI(); applyPalPrefs();
      const p = document.getElementById('pal-layer'), d = p.querySelector('.pal-dock').getBoundingClientRect();
      return { free: p.classList.contains('free'), w: Math.round(p.getBoundingClientRect().width),
        hit: document.elementFromPoint(d.x + d.width / 2, d.y + d.height / 2)?.className };
    });
    // 固定幅をやめたので、幅を決めないと container-type:inline-size のパレットは潰れる（以前は幅2pxになった）
    check(r.free && r.w === 224 && r.hit === 'pal-dock', '浮かせたパレットは列と同じ幅で、「元へ戻す」ボタンが押せる', JSON.stringify(r));
    check(errs.length === 0, 'JS例外0', errs.join(';'));
    await ctx.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
