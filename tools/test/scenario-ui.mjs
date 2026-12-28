/**
 * シナリオ（docs/scenario/design.md）の画面（S2・S2b）。AI を使わない。
 *
 *   1. 入口：ヘッダーの「シナリオ」（アイコンだけのボタン。ヘッダーに文字を足す幅が無い）と、ネーム列のいちばん上の帯の「シナリオを開く」。起動したときは閉じている
 *   2. 割り付け：幅 1280px 以上は3列（目次｜ストーリー｜表）、1280px 未満は目次が選択欄、1000px 未満は上下2段。窓からはみ出さない
 *   3. ストーリーを書くと目次ができる。入力が止まると（欄から出なくても）作品に入る
 *   4. 表：行を足す・要約を書く・コマ数を選ぶ。要約は、入力が止まって作品に入っても、打っている場所が変わらない
 *   5. 描く範囲を選ぶ。見出しを消すと「見つからない」と知らせ、書き戻すと消える
 *   6. 目次から見出しへ飛ぶ（その行が欄のいちばん上に来る）
 *   7. 「表からページを作る」。状態の言葉（ページはまだ → ト書き・台詞はまだ → 手で書いた）
 *   8. 行の操作：この行の下に足す（そのページは、表の並びに合う位置に入る）・上へ・下へ・消す。要約を打った直後に押しても1回で効く
 *   9. ページ番号を押すと、画面を閉じてそのページを開く。ネーム列の帯で要約を直せる。表に無いページでは知らせる
 *  10. ページ形式を変えて合わなくなった行は赤くして知らせ、「表からページを作る」は進まない
 *  11. Esc で閉じる（書きかけは作品に入る）。開いているあいだ、後ろの画面のショートカットは動かない
 *  12. 7言語：画面と帯の文言がその言語になる（日本語が残らない）
 *  13. シナリオのある作品を開く：画面は閉じたまま、帯に要約が出る
 *  14. 中継の無い配布形態でも使える。スマホの画面には入口を出さない
 *
 * KOMA_SCENARIO_EVIDENCE=<フォルダ> を渡すと、画面写真を書き出す（docs/scenario/evidence/ 用）
 * 使い方: KOMA_CHROMIUM=... node tools/test/scenario-ui.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const outDir = process.env.KOMA_SCENARIO_EVIDENCE || '';
if (outDir) fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM });
const J = JSON.stringify;
const SIZES = [[1160, 880], [1440, 900], [768, 1024]];
// 画面写真用：見出し3つ・文章20行以上
const STORY = ['# 大筋', '会社員の主人公が、締切に追われながら副業の漫画を描き続ける話。', '毎回ぎりぎりまで描かず、毎回なんとか間に合わせる。', '',
  '## 第1章 締切', '主人公は、月に1本の4コマ漫画の連載を持っている。', '担当の編集者は、やさしいが締切には厳しい。', '',
  '### 第1話 前日', '締切の前日。朝は二度寝してしまう。', '目覚ましを止めた記憶が無い。', '会社に着くと、上司に仕事の進み具合を聞かれる。', '「順調です」と答えるが、漫画のほうは1コマも描いていない。',
  '昼休みにネームを切ろうとするが、同僚に話しかけられる。', '同僚は週末の予定を楽しそうに話す。主人公は上の空で相づちを打つ。', '午後の会議は長引く。', '夜、ようやく机に向かう。',
  'まず机を片付ける。次に本棚を整理する。', 'ついでに古い原稿を読み返してしまう。', '気がつくと日付が変わっている。', '編集者からの「進んでいますか？」という通知が光る。', '主人公は、そっとスマホを裏返す。'].join('\n');
const SUMS = ['朝。締切前日なのに二度寝する', '会社で上司に進み具合を聞かれる', '昼休み。同僚に話しかけられてネームが進まない', '夜。机に向かうが片付けを始める', '日付が変わる。編集者の通知を見ないふりをする'];
// 飛ぶ動きの確かめ用：1行が短く（折り返さない）、欄に収まらない長さ。3つ目の見出しが真ん中にある
const LONG = [...Array.from({ length: 30 }, (_, i) => i === 0 ? '# 一' : i === 12 ? '## 二' : `文 ${i}`), '### 三', ...Array.from({ length: 80 }, (_, i) => `文 ${i + 31}`)].join('\n');
const jaRe = /[぀-ヿ一-鿿]/, kanaRe = /[぀-ヿ]/;   // 中国語は漢字を使うので、かなだけで見る

try {
  for (const [w, h] of SIZES) {
    const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: w, height: h } });
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto(url.pathToFileURL(studio).href);
    await page.evaluate(() => KOMA_READY);
    await page.evaluate(() => KomaAPI.call('project', { action: 'ui', names: true }));
    // 起動してすぐの案内（画面の下に数秒出る）が写真に重ならないように、撮る前に隠す
    const shot = async (name, only) => { if (outDir && (!only || only === w)) { await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.screenshot({ path: path.join(outDir, `s2b-${name}-${w}x${h}.png`) }); } };
    const rows = () => page.evaluate(() => [...document.querySelectorAll('#scn-rows .scnrow')].map(r => ({
      pg: r.querySelector('.scn-pg').textContent, st: r.querySelector('.scn-st').textContent, panels: r.querySelector('select').value,
      opts: [...r.querySelectorAll('option')].map(o => +o.value), sum: r.querySelector('textarea').value, bad: r.classList.contains('bad'), cur: r.classList.contains('cur') })));
    const scn = () => page.evaluate(() => JSON.parse(JSON.stringify(state.scenario)));
    const undoLen = () => page.evaluate(() => undoStack.length);
    const shown = () => page.evaluate(() => !document.getElementById('scn-modal').hidden);
    const settle = () => page.evaluate(() => scnLast);   // 画面からの書き込みが済むのを待つ
    const sumBox = i => `.scnrow[data-row="${i}"] textarea`;

    // --- 1. 入口 ---
    const first = await page.evaluate(() => { const list = document.getElementById('ai-namelist'), strip = document.getElementById('scn-strip');
      return { modal: document.getElementById('scn-modal').hidden, stripFirst: list.firstElementChild === strip, stripShown: !!strip.offsetParent, sum: document.getElementById('scn-strip-sum').hidden,
        st: document.getElementById('scn-strip-st').textContent, btn: !!document.getElementById('btn-scn').offsetParent, open: !!document.getElementById('scn-open').offsetParent }; });
    assert.deepEqual(first, { modal: true, stripFirst: true, stripShown: true, sum: true, st: '', btn: true, open: true }, '起動時は閉じていて、帯には「シナリオを開く」だけ: ' + J(first));
    await page.click('#scn-open');
    assert.ok(await shown(), '帯の「シナリオを開く」で開く');
    await page.click('#scn-close');
    assert.ok(!(await shown()));
    await page.click('#btn-scn');
    assert.ok(await shown(), 'ヘッダーの「シナリオ」で開く');

    // --- 2. 割り付け ---
    const lay = await page.evaluate(() => { const r = id => { const e = document.querySelector(id), b = e.getBoundingClientRect(); return e.offsetParent ? { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom) } : null; };
      return { box: r('.scn-box'), toc: r('#scn-toc'), sel: r('#scn-tocsel'), story: r('#scn-story'), table: r('#scn-tablecol'), add: r('#scn-add'), vw: innerWidth, vh: innerHeight,
        pageScroll: document.documentElement.scrollWidth > innerWidth }; });
    assert.ok(lay.box.x >= 0 && lay.box.r <= lay.vw && lay.box.y >= 0 && lay.box.b <= lay.vh && !lay.pageScroll, '窓は画面に収まる: ' + J(lay.box));
    for (const k of ['story', 'table', 'add']) assert.ok(lay[k].x >= lay.box.x && lay[k].r <= lay.box.r && lay[k].y >= lay.box.y && lay[k].b <= lay.box.b, `${k} は窓の中: ` + J(lay[k]));
    if (w >= 1280) {
      assert.ok(lay.toc && !lay.sel && lay.toc.w === 180 && lay.toc.r <= lay.story.x && lay.story.r <= lay.table.x && lay.table.w === 400, '3列：目次｜ストーリー｜表: ' + J(lay));
    } else if (w >= 1000) {
      assert.ok(!lay.toc && lay.sel && lay.story.r <= lay.table.x && lay.table.w === 400 && lay.story.w > 600, '1280px 未満：目次は選択欄になり、ストーリーに幅を渡す: ' + J(lay));
    } else {
      assert.ok(!lay.toc && lay.sel && lay.story.b <= lay.table.y && lay.story.h >= 240 && Math.abs(lay.story.w - lay.table.w) < 4, '1000px 未満：上にストーリー、下に表: ' + J(lay));
    }

    // --- 3. ストーリーを書く・目次・入力が止まると作品に入る ---
    const u0 = await undoLen();
    await page.click('#scn-story');
    await page.keyboard.insertText('# 大筋\nあらすじ\n## 第1章\n### 第1話\n本文');
    const typed = await page.evaluate(() => ({ toc: [...document.querySelectorAll('#scn-toc button')].map(b => [b.dataset.lv, b.textContent]),
      sel: [...document.querySelectorAll('#scn-tocsel option')].map(o => o.textContent), saved: !!state.scenario }));
    assert.deepEqual(typed.toc, [['1', '大筋'], ['2', '第1章'], ['3', '第1話']], '打つたびに目次ができる');
    assert.deepEqual(typed.sel, ['目次', '大筋', '　第1章', '　　第1話']);
    assert.equal(typed.saved, false, '打った直後は、まだ作品に入っていない');
    await page.waitForFunction(() => state.scenario && state.scenario.story.endsWith('本文'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'scn-story', '欄から出なくても、入力が止まると作品に入る');
    assert.equal(await undoLen() - u0, 1);
    await page.keyboard.insertText('の続き');
    await page.locator('#scn-story').blur();
    await settle();
    assert.ok((await scn()).story.endsWith('本文の続き'), '欄から出たときも作品に入る');
    assert.equal(await undoLen() - u0, 2);

    // --- 4. 表 ---
    for (let i = 0; i < 5; i++) { await page.click('#scn-add'); await settle(); }
    assert.deepEqual((await rows()).map(r => [r.pg, r.st, r.panels]), Array(5).fill(['—', 'ページはまだ', '4']));
    for (let i = 1; i < 5; i++) { await page.fill(sumBox(i), SUMS[i]); await page.locator(sumBox(i)).blur(); await settle(); }
    await page.selectOption('.scnrow[data-row="1"] select', '3');
    await settle();
    await page.selectOption('.scnrow[data-row="3"] select', '5');
    await settle();
    // 要約を打っている途中で入力が止まり、作品に入る：打っている欄と場所はそのまま
    await page.click(sumBox(0));
    await page.keyboard.insertText(SUMS[0].slice(0, 6));
    await page.waitForFunction(s => state.scenario.pages[0].summary === s, SUMS[0].slice(0, 6), { timeout: 5000 });
    const mid = await page.evaluate(() => { const a = document.activeElement; return { row: a.closest('.scnrow')?.dataset.row, field: a.dataset.field, at: a.selectionStart, value: a.value }; });
    assert.deepEqual(mid, { row: '0', field: 'summary', at: 6, value: SUMS[0].slice(0, 6) }, '作品に入っても、打っている欄と場所は変わらない');
    await page.keyboard.insertText(SUMS[0].slice(6));
    await page.locator(sumBox(0)).blur();
    await settle();
    assert.deepEqual((await scn()).pages, SUMS.map((summary, i) => ({ pageId: null, summary, panels: [4, 3, 4, 5, 4][i] })));
    assert.deepEqual((await rows())[0].opts, [1, 2, 3, 4, 5, 6, 7], '縦長で選べるコマ数');

    // --- 5. 描く範囲 ---
    await page.fill('#scn-story', STORY);
    await page.locator('#scn-story').blur();
    await settle();
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#scn-scope option')].map(o => o.textContent)), ['文書全体', '大筋', '　第1章 締切', '　　第1話 前日']);
    assert.equal(await page.evaluate(() => document.querySelectorAll('#scn-toc button.in').length), 3, '文書全体のときは、どの見出しも範囲の中');
    await page.selectOption('#scn-scope', '3');
    await settle();
    const sc = await page.evaluate(() => ({ scope: state.scenario.scope, inToc: [...document.querySelectorAll('#scn-toc button.in')].map(b => b.textContent), miss: document.getElementById('scn-scope-miss').hidden }));
    assert.deepEqual(sc, { scope: { level: 3, title: '第1話 前日', under: ['大筋', '第1章 締切'], nth: 0 }, inToc: ['第1話 前日'], miss: true });
    await shot('1-screen');
    // 範囲の見出しを消す：知らせる。黙って文書全体に戻さない
    await page.fill('#scn-story', STORY.replace('### 第1話 前日\n', ''));
    await page.locator('#scn-story').blur();
    await settle();
    const gone = await page.evaluate(() => ({ kept: state.scenario.scope.title, value: document.getElementById('scn-scope').value, first: document.querySelector('#scn-scope option').textContent,
      miss: document.getElementById('scn-scope-miss').textContent, shown: !!document.getElementById('scn-scope-miss').offsetParent }));
    assert.deepEqual(gone, { kept: '第1話 前日', value: 'x', first: '⚠ 第1話 前日', miss: '描く範囲の見出し「第1話 前日」が見つかりません。選び直してください', shown: true });
    await page.fill('#scn-story', STORY);
    await page.locator('#scn-story').blur();
    await settle();
    assert.deepEqual(await page.evaluate(() => [document.getElementById('scn-scope').value, document.getElementById('scn-scope-miss').hidden]), ['3', true], '同じ見出しを書き戻すと、知らせが消える');

    // --- 6. 目次から飛ぶ ---
    await page.fill('#scn-story', LONG);
    const jump = async n => { if (w >= 1280) await page.click(`#scn-toc button[data-n="${n}"]`); else await page.selectOption('#scn-tocsel', String(n + 1));
      return page.evaluate(() => { const s = document.getElementById('scn-story'), cs = getComputedStyle(s); return { top: s.scrollTop, line: parseFloat(cs.lineHeight), at: s.selectionStart, focus: document.activeElement === s,
        max: s.scrollHeight - s.clientHeight, sel: document.getElementById('scn-tocsel').value }; }); };
    const j3 = await jump(2);
    assert.ok(j3.max > 30 * j3.line, '確かめ用の文章は、欄に収まらない長さ');
    assert.ok(Math.abs(j3.top - 30 * j3.line) <= 2, `31行目の見出しが欄のいちばん上に来る（行の高さ×30）: ` + J(j3));
    assert.deepEqual([j3.at, j3.focus, j3.sel], [LONG.indexOf('### 三'), true, ''], '入力の位置も見出しの頭に移る。選択欄は「目次」に戻る');
    const j2 = await jump(1), j1 = await jump(0);
    assert.ok(Math.abs(j2.top - 12 * j2.line) <= 2 && j1.top === 0, '上の見出しへも飛べる: ' + J([j2.top, j1.top]));
    // 折り返す長い行が前にあるとき：折り返しの分だけ下になる
    await page.fill('#scn-story', 'あ'.repeat(400) + '\n' + LONG);
    const jw = await jump(2);
    assert.ok(jw.top > 32 * jw.line && jw.top < jw.max, '折り返す行があれば、その分だけ下へ送る: ' + J(jw));
    await page.fill('#scn-story', STORY);
    await page.locator('#scn-story').blur();
    await settle();

    // --- 7. 表からページを作る ---
    await page.click('#scn-layout');
    await page.waitForFunction(() => /^✅/.test(document.getElementById('scn-msg').textContent));
    const after = await page.evaluate(() => ({ pages: state.pages.map(pg => pg.panels.length), cur: state.cur, msg: document.getElementById('scn-msg').textContent }));
    assert.deepEqual(after, { pages: [4, 3, 4, 5, 4], cur: 0, msg: '✅ 1 ページを行に結び、4 ページを足しました' });
    assert.deepEqual((await rows()).map(r => [r.pg, r.st, r.cur]), [1, 2, 3, 4, 5].map(n => [`ページ ${n}`, 'ト書き・台詞はまだ', n === 1]), 'ページができたら番号が出て、状態は「ト書き・台詞はまだ」。開いているページの行を目立たせる');

    // --- 8. 行の操作 ---
    const u8 = await undoLen();
    await page.click('.scnrow[data-row="1"] [data-act="ins"]');   // 2行目（3コマ）の下に足す
    await settle();
    // 要約を打った直後に（欄から出ずに）行のボタンを押しても、1回で効く。打った要約も作品に入る
    await page.click(sumBox(2));
    await page.keyboard.insertText('足した行');
    await page.click('.scnrow[data-row="2"] [data-act="ins"]');
    await settle();
    assert.deepEqual([(await scn()).pages.length, (await scn()).pages[2].summary, (await scn()).pages[3].summary], [7, '足した行', '']);
    await page.click('.scnrow[data-row="3"] [data-act="del"]');
    await settle();
    assert.deepEqual((await rows()).map(r => [r.pg, r.sum.slice(0, 4), r.panels]), [['ページ 1', SUMS[0].slice(0, 4), '4'], ['ページ 2', SUMS[1].slice(0, 4), '3'], ['—', '足した行', '3'],
      ['ページ 3', SUMS[2].slice(0, 4), '4'], ['ページ 4', SUMS[3].slice(0, 4), '5'], ['ページ 5', SUMS[4].slice(0, 4), '4']], 'すぐ下に、上の行と同じコマ数の行が入る');
    assert.equal(await undoLen() - u8, 4, '足す・要約を書く・足す・消す、で undo 4段');
    await shot('3-inserted', 1160);
    await page.click('#scn-layout');
    await page.waitForFunction(() => state.pages.length === 6);
    assert.deepEqual((await rows()).map(r => r.pg), [1, 2, 3, 4, 5, 6].map(n => `ページ ${n}`), '足した行のページは、その位置（3ページ目）に入る');
    assert.deepEqual(await page.evaluate(() => state.pages.map(pg => pg.panels.length)), [4, 3, 3, 4, 5, 4]);
    // 上へ・下へ：両方にページがあるので、ページも入れ替わる。続けて押せるように、同じボタンにフォーカスが移る
    const ids = await page.evaluate(() => state.pages.map(pg => pg.id));
    await page.click('.scnrow[data-row="3"] [data-act="up"]');
    await settle();
    const moved = await page.evaluate(() => ({ pages: state.pages.map(pg => pg.id), focus: [document.activeElement.closest('.scnrow')?.dataset.row, document.activeElement.dataset.act] }));
    assert.deepEqual(moved, { pages: [ids[0], ids[1], ids[3], ids[2], ids[4], ids[5]], focus: ['2', 'up'] });
    assert.deepEqual((await rows()).map(r => [r.pg, r.sum.slice(0, 4)]).slice(2, 4), [['ページ 3', SUMS[2].slice(0, 4)], ['ページ 4', '足した行']], '表の並びとページの並びはそろったまま');
    await page.click('.scnrow[data-row="2"] [data-act="down"]');
    await settle();
    assert.deepEqual(await page.evaluate(() => state.pages.map(pg => pg.id)), ids, '下へ動かすと元に戻る');
    assert.deepEqual(await page.evaluate(() => [document.querySelector('.scnrow[data-row="0"] [data-act="up"]').disabled, document.querySelector('.scnrow[data-row="5"] [data-act="down"]').disabled]), [true, true], 'いちばん上は上へ、いちばん下は下へ動かせない');
    await page.click('.scnrow[data-row="2"] [data-act="del"]');
    await settle();
    assert.deepEqual([(await rows()).length, await page.evaluate(() => state.pages.length)], [5, 6], '行を消しても、ページは消えない');
    await page.evaluate(async () => { await KomaAPI.call('undo'); });
    assert.equal((await rows()).length, 6, 'undo で消した行が戻る');

    // --- 9. ページ番号で今の画面へ・ネーム列の帯 ---
    await page.evaluate(() => KomaAPI.call('project', { action: 'ui', names: false }));
    await page.click('.scnrow[data-row="1"] .scn-pg');
    await page.waitForFunction(() => state.cur === 1 && document.getElementById('scn-modal').hidden);
    const strip = async () => page.evaluate(() => ({ names: namesOpen(), sum: document.getElementById('scn-strip-sum').hidden ? null : document.getElementById('scn-strip-sum').value, st: document.getElementById('scn-strip-st').textContent,
      heads: [...document.querySelectorAll('#ai-cards .aipagediv')].slice(0, 2).map(d => [d.firstChild.textContent, d.querySelector('.scn-sum')?.textContent || '']) }));
    assert.deepEqual(await strip(), { names: true, sum: SUMS[1], st: 'ト書き・台詞はまだ', heads: [['ページ 1', SUMS[0]], ['ページ 2', SUMS[1]]] }, 'ネーム列が開き、帯にそのページの要約と状態が出る');
    // 見えている範囲＝カードの欄とネーム列の重なりのうち、件数と検索の帯より下（縦長の狭い画面では、ネーム列がまとめてスクロールし、帯が上に貼り付く）
    const cardAt = await page.evaluate(() => { const cards=$('ai-cards').getBoundingClientRect(), list=$('ai-namelist').getBoundingClientRect(), bar=$('ai-name-head').getBoundingClientRect(),
      head=$('ai-cards').querySelector('.aipagediv[data-page="1"]').getBoundingClientRect(), top=Math.max(cards.top, bar.bottom), bottom=Math.min(cards.bottom, list.bottom);
      return { top:head.top-top, bottom:head.bottom-bottom }; });
    assert.ok(cardAt.top >= 0 && cardAt.top < 20 && cardAt.bottom < 0, '帯と同じページのコマの欄が見える: '+J(cardAt));
    // 写真には実際のト書き・台詞を入れ、空欄だけでは見分けづらい帯との関係を見せる。
    await page.evaluate(async () => {
      await KomaAPI.call('setPanel', { panelId:state.panels[0].id, prompt:'会社の廊下。上司が主人公に声をかける。' });
    });
    await page.fill('.aicard[data-page="1"][data-panel="0"] .ai-line', '進み具合はどう？');
    await page.locator('.aicard[data-page="1"][data-panel="0"] .ai-line').blur();
    await page.waitForFunction(() => state.objects.some(o => o.text === '進み具合はどう？'));
    assert.equal(await page.inputValue('.aicard[data-page="1"][data-panel="0"] .ai-line'), '進み具合はどう？', '足した台詞がネーム列にも見える');
    await shot('2-page2', 1160);
    await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); });
    assert.equal(await page.inputValue('.aicard[data-page="1"][data-panel="0"] .ai-line'), '', 'undo で台詞を消すと、空の欄に戻る');
    const u9 = await undoLen();
    await page.fill('#scn-strip-sum', '帯で直した要約');
    await page.locator('#scn-strip-sum').blur();
    await settle();
    assert.deepEqual([(await scn()).pages[1].summary, await undoLen() - u9], ['帯で直した要約', 1], '帯の要約を直すと、表の行が変わる（undo 1段）');
    await page.evaluate(async () => { await KomaAPI.call('setPanel', { panelId: state.panels[0].id, prompt: '会社の廊下' }); });
    assert.equal((await strip()).st, '手で書いた', 'ト書きを書いたページは「手で書いた」');
    await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); });
    assert.deepEqual([(await strip()).sum, (await strip()).st], [SUMS[1], 'ト書き・台詞はまだ']);
    await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'goto', index: 6 }); await KomaAPI.call('pages', { action: 'add' }); });
    assert.deepEqual([(await strip()).sum, (await strip()).st], [null, 'このページはシナリオの表に入っていません'], '表に無いページでは、要約の欄を出さずに知らせる');
    await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('pages', { action: 'goto', index: 3 }); });

    // --- 10. ページ形式を変えて合わなくなった行 ---
    await page.click('#btn-scn');
    assert.deepEqual((await rows()).map(r => r.cur), [false, false, true, false, false, false], '開いたとき、開いているページの行を目立たせる');
    await page.evaluate(() => KomaAPI.call('setPage', { shape: 'v45' }));
    const r10 = await rows();
    assert.deepEqual(r10.map(r => r.bad), [false, false, false, false, true, false], '4:5 に 5 コマのコマ割りは無い');
    assert.deepEqual(r10[4].opts, [5, 1, 2, 3, 4], '今の値は残し、選べるのは使える数だけ');
    assert.ok(await page.locator('.scnrow[data-row="4"] .scn-bad').isVisible());
    await page.click('#scn-add');
    await settle();
    const b10 = await page.evaluate(() => snapshot());
    await page.click('#scn-layout');
    await page.waitForFunction(() => document.getElementById('scn-msg').textContent);
    assert.deepEqual(await page.evaluate(b => ({ msg: document.getElementById('scn-msg').textContent, same: snapshot() === b }), b10), { msg: '赤い行のコマ数を選び直してください', same: true });
    await page.selectOption('.scnrow[data-row="4"] select', '4');
    await settle();
    assert.ok((await rows()).every(r => !r.bad));
    await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); await KomaAPI.call('setPage', { shape: 'v' }); });

    // --- 11. Esc・後ろの画面のショートカット ---
    const u11 = await undoLen();
    await page.focus('#scn-close');
    await page.keyboard.press('ControlOrMeta+z');
    assert.equal(await undoLen(), u11, '開いているあいだ、後ろの画面の「元に戻す」は動かない');
    await page.click('#scn-story');
    await page.evaluate(() => { const s = document.getElementById('scn-story'); s.setSelectionRange(s.value.length, s.value.length); });
    await page.keyboard.insertText('\n書きかけ');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('scn-modal').hidden);
    assert.ok((await scn()).story.endsWith('\n書きかけ'), 'Esc で閉じるとき、書きかけは作品に入る');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'btn-scn', '閉じたら、入口のボタンに戻る');
    await page.evaluate(() => KomaAPI.call('undo'));

    // --- 12. 7言語 ---
    await page.click('#btn-scn');
    for (const lang of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']) {
      const re = lang.startsWith('zh') ? kanaRe : jaRe;
      await page.click('#scn-add');   // ページの無い行（「ページはまだ」）を1つ作ってから読む
      await settle();
      await page.evaluate(l => setLang(l), lang);
      await page.waitForFunction(() => !/[぀-ヿ]/.test(document.getElementById('scn-title').textContent + document.getElementById('scn-open').textContent));
      const tx = await page.evaluate(() => { const m = document.getElementById('scn-modal'), row = m.querySelector('.scnrow'), noPage = [...m.querySelectorAll('.scnrow')].find(r => r.querySelector('.scn-pg').disabled);
        return [document.getElementById('btn-scn').title, document.getElementById('scn-open').textContent, document.getElementById('scn-strip-st').textContent, document.getElementById('scn-strip-sum').placeholder,
          m.querySelector('h2').textContent, document.getElementById('scn-close').textContent, ...[...m.querySelectorAll('.subhead')].map(x => x.textContent), m.querySelector('.hint.mt4').textContent,
          document.getElementById('scn-add').textContent, document.getElementById('scn-layout').textContent, document.getElementById('scn-story').placeholder,
          document.querySelector('#scn-tocsel option').textContent, document.querySelector('#scn-scope option').textContent,
          row.querySelector('.scn-pg').textContent, row.querySelector('.scn-st').textContent, noPage.querySelector('.scn-st').textContent, row.querySelector('option').textContent, row.querySelector('select').title,
          ...[...row.querySelectorAll('[data-act]')].slice(1).map(b => b.title), row.querySelector('textarea').placeholder]; });
      assert.equal(tx.length, 25);
      assert.deepEqual(tx.filter(x => !x || re.test(x)), [], `${lang}: 日本語が残っている`);
      await page.click('#scn-layout');
      await page.waitForFunction(() => /^✅/.test(document.getElementById('scn-msg').textContent));
      assert.ok(!re.test(await page.textContent('#scn-msg')), `${lang}: 結果の知らせ`);
      // 範囲が見つからないときの知らせと、見出しの無いときの案内
      await page.evaluate(() => KomaAPI.call('applyPlan', { action: 'scenario', story: '見出しの無い文' }));
      const tips = await page.evaluate(() => [document.getElementById('scn-scope-miss').textContent.replace('第1話 前日', ''), document.querySelector('#scn-toc .hint')?.textContent]);
      assert.ok(tips.every(x => x && !re.test(x)), `${lang}: 知らせと案内 ` + J(tips));
      await page.evaluate(() => KomaAPI.call('undo'));
    }
    await page.evaluate(() => setLang('ja'));
    await page.click('#scn-close');

    // --- 13. シナリオのある作品を開く ---
    await page.evaluate(() => KomaAPI.call('pages', { action: 'goto', index: 2 }));
    const saved = await page.evaluate(() => snapshot());
    const p2 = await browser.newPage({ locale: 'ja-JP', viewport: { width: w, height: h } });
    collectPageErrors(p2, errors);
    await p2.goto(url.pathToFileURL(studio).href);
    await p2.evaluate(() => KOMA_READY);
    const opened = await p2.evaluate(async json => { await KomaAPI.call('project', { action: 'ui', names: true }); await restore(json);
      const out = { modal: document.getElementById('scn-modal').hidden, sum: document.getElementById('scn-strip-sum').value, theme: document.getElementById('ai-theme-fold').open };
      await KomaAPI.call('project', { action: 'ui', scenario: true });
      return { ...out, rows: document.querySelectorAll('.scnrow').length, story: document.getElementById('scn-story').value.length, scope: document.getElementById('scn-scope').value }; }, saved);
    assert.deepEqual(opened, { modal: true, sum: SUMS[1], theme: false, rows: 6 + 7, story: STORY.length, scope: '3' }, '画面は閉じたまま、帯に要約。テーマの欄はたたんで始まる。開けば表と文章と範囲がある');
    await p2.close();
    assert.deepEqual(errors, []);
    await page.close();
  }

  // --- 14. 中継の無い配布形態・スマホの画面 ---
  const web = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1160, height: 880 } });
  const webErrors = [];
  collectPageErrors(web, webErrors);
  await openHosted(web, studio);
  await web.evaluate(() => KomaAPI.call('project', { action: 'ui', names: true }));
  await web.click('#scn-open');
  await web.click('#scn-add'); await web.evaluate(() => scnLast);
  await web.click('#scn-add'); await web.evaluate(() => scnLast);
  await web.click('#scn-layout');
  await web.waitForFunction(() => /^✅/.test(document.getElementById('scn-msg').textContent));
  const r14 = await web.evaluate(() => ({ strip: !!document.getElementById('scn-strip').offsetParent, theme: !!document.getElementById('ai-theme-fold').offsetParent,
    pages: state.pages.length, msg: document.getElementById('scn-msg').textContent }));
  assert.deepEqual(r14, { strip: true, theme: false, pages: 2, msg: '✅ 1 ページを行に結び、1 ページを足しました' });
  await web.click('#scn-close');
  const phone = await web.evaluate(async () => { await KomaAPI.call('project', { action: 'ui', layout: 'phone' });
    return { btn: !!document.getElementById('btn-scn').offsetParent, api: (await KomaAPI.call('state')).scenario.rows }; });
  assert.deepEqual(phone, { btn: false, api: 2 }, 'スマホの画面には入口を出さない。命令は使える');
  assert.deepEqual(webErrors, []);

  console.log('PASS: シナリオの画面（入口・割り付け・目次・書きかけの保存・描く範囲・飛ぶ・表からページを作る・行の操作・帯・合わない行・Esc・7言語・開き直し・中継なし・スマホ）');
} finally {
  await browser.close();
}
