/**
 * シナリオ（docs/scenario/design.md）のデータと命令（S1・S2b）。AI を使わない。
 *
 *   1. ストーリーと表を書く（applyPlan action:scenario）。state の要約と detail。渡した項目だけ変わる。undo は1回で1段
 *   2. 不正な入力は断り、作品も undo も変わらない
 *   3. 表からページを作る（action:layout）：空のページに結ぶ・足りないページを行の並びに合う位置に足す・コマ割りを当てる。作品ぜんぶの溝は変えない。undo 1回で元に戻る
 *   4. 中身のあるページは変えない（結ばずに残す）。もう一度呼んでも何も変わらず、undo も積まない
 *   5. 行の状態：none／made／edited／hand（指紋は内部で持つ。S3 の組み立てが書く値を、ここでは直接置いて確かめる）
 *   6. ページを消すと行は残り、結び先だけ外れる
 *   7. 保存データ（作業ファイル）と仕様（state format:spec → applySpec）で持ち回れる。仕様に無ければシナリオなしに戻る。壊れた保存データも開ける
 *   8. AI の中継が無い配布形態（配布サイト版）でも scenario・layout は断らない
 *   9. 見出しと描く範囲：state の目次（toc）、scope を目次の番号で選ぶ、ストーリーを書き換えたときの付いていき方、見つからないとき、仕様と保存データでの持ち回り
 *  10. 行を動かす（move）：両方にページがあればページも入れ替わる。見ているページは変わらない。undo 1段
 *  11. 表の途中に足した行のページは、その位置に入る
 *  12. シナリオ画面の開け閉め（project action:ui scenario）
 *
 * 使い方: KOMA_CHROMIUM=... node tools/test/scenario.mjs
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM });
const J = JSON.stringify;
try {
  const page = await browser.newPage({ locale: 'ja-JP' });
  const errors = [];
  collectPageErrors(page, errors);
  await page.goto(url.pathToFileURL(studio).href);
  await page.evaluate(() => KOMA_READY);

  // --- 1. 書く・読む ---
  const r1 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const out = { none: 'scenario' in (await call('state')) };
    const undo0 = undoStack.length;
    out.set = await call('applyPlan', { action: 'scenario', story: '締切前日の話', pages: [{ summary: '朝。二度寝する', panels: 4 }, { summary: '会社で聞かれる', panels: 3 }, { summary: '夜。徹夜', panels: 5, template: 'v5' }] });
    out.undo1 = undoStack.length - undo0;
    out.summary = (await call('state')).scenario;
    out.detail = (await call('state', { detail: true })).scenario;
    out.same = await call('applyPlan', { action: 'scenario', story: '締切前日の話' });
    out.undoSame = undoStack.length - undo0;
    out.story = await call('applyPlan', { action: 'scenario', story: '直した話' });
    out.afterStory = (await call('state', { detail: true })).scenario;
    out.pages = await call('applyPlan', { action: 'scenario', pages: [{ summary: '1行だけ', panels: 2 }] });
    out.afterPages = (await call('state', { detail: true })).scenario;
    await call('undo'); await call('undo');
    out.undone = (await call('state', { detail: true })).scenario;
    await call('undo');
    out.undoneAll = 'scenario' in (await call('state'));
    out.clear = await call('applyPlan', { action: 'scenario', story: 'x' });
    out.cleared = await call('applyPlan', { action: 'scenario', story: '', pages: [] });
    out.clearedState = 'scenario' in (await call('state'));
    return out;
  });
  assert.equal(r1.none, false, 'シナリオの無い作品の state に scenario は出ない');
  assert.ok(r1.set.ok && r1.undo1 === 1, J(r1.set));
  assert.deepEqual(r1.set.scenario, { storyChars: 6, rows: 3, headings: 0, scope: null });
  assert.deepEqual(r1.summary, { storyChars: 6, rows: 3, headings: 0, scope: null });
  assert.equal(r1.detail.story, '締切前日の話');
  assert.deepEqual(r1.detail.pages, [
    { row: 1, pageId: null, summary: '朝。二度寝する', panels: 4, page: null, status: 'none' },
    { row: 2, pageId: null, summary: '会社で聞かれる', panels: 3, page: null, status: 'none' },
    { row: 3, pageId: null, summary: '夜。徹夜', panels: 5, template: 'v5', page: null, status: 'none' }]);
  assert.ok(r1.same.ok && r1.undoSame === 1, '同じ内容を書いても undo は積まない');
  assert.ok(r1.story.ok && r1.afterStory.story === '直した話' && r1.afterStory.pages.length === 3, 'story だけ渡すと表は変わらない');
  assert.ok(r1.pages.ok && r1.afterPages.story === '直した話' && r1.afterPages.pages.length === 1, 'pages だけ渡すと文章は変わらない');
  assert.ok(r1.undone.story === '締切前日の話' && r1.undone.pages.length === 3, 'undo は1回で1段');
  assert.equal(r1.undoneAll, false, '最初の undo でシナリオなしに戻る');
  assert.ok(r1.clear.ok && r1.cleared.ok && r1.clearedState === false && !('scenario' in r1.cleared), '文章も表も空にするとシナリオなしに戻る');

  // --- 2. 不正な入力 ---
  const r2 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    await call('applyPlan', { action: 'scenario', story: '話', pages: [{ summary: 'a', panels: 4 }] });
    const pid = state.pages[0].id;
    const cases = [
      { action: 'scenario' }, { action: 'scenario', story: 5 }, { action: 'scenario', story: 'あ'.repeat(SCENARIO_LIMITS.story + 1) },
      { action: 'scenario', pages: 'x' }, { action: 'scenario', pages: [{ summary: 'a' }] }, { action: 'scenario', pages: [{ panels: 10 }] },
      { action: 'scenario', pages: [{ panels: 4, summary: 'あ'.repeat(SCENARIO_LIMITS.summary + 1) }] },
      { action: 'scenario', pages: [{ panels: 4, template: 'v3' }] }, { action: 'scenario', pages: [{ panels: 4, pageId: 'nope' }] },
      { action: 'scenario', pages: [{ panels: 4, pageId: pid }, { panels: 4, pageId: pid }] },
      { action: 'scenario', pages: [{ panels: 4, pageId: pid, madeFrom: '0123abcd', madeContent: '0123abcd' }] },
      { action: 'scenario', pages: [{ panels: 4, extra: 1 }] },
      { action: 'layout', rows: [2] }, { action: 'layout', rows: 'all' }, { action: 'nope' },
      { action: 'scenario', scope: 1 }, { action: 'scenario', scope: 'x' }, { action: 'scenario', story: '# a', scope: 2 }, { action: 'scenario', scope: 0 },
      { action: 'scenario', move: { row: 1, by: -1 } }, { action: 'scenario', move: { row: 1, by: 1 } }, { action: 'scenario', move: { row: 1, by: 2 } }, { action: 'scenario', move: 'up' },
      { action: 'scenario', move: { row: 1, by: 1 }, story: 'x' } ];
    const before = snapshot(), undo = undoStack.length, results = [];
    for (const c of cases){ const r = await call('applyPlan', c); results.push({ code: r.error?.code, msg: !!r.error?.message, same: snapshot() === before && undoStack.length === undo }); }
    // そのコマ数のコマ割りが無い（縦長に 9 コマは無い）：layout は何も変えずに断る
    await call('applyPlan', { action: 'scenario', pages: [{ summary: 'a', panels: 4 }, { summary: 'b', panels: 9 }] });
    const b2 = snapshot(), u2 = undoStack.length;
    const noTpl = await call('applyPlan', { action: 'layout' });
    const out = { results, noTpl: { code: noTpl.error?.code, message: noTpl.error?.message, same: snapshot() === b2 && undoStack.length === u2 } };
    await call('applyPlan', { action: 'scenario', story: '', pages: [] });
    const b3 = snapshot();
    const noScn = await call('applyPlan', { action: 'layout' });
    out.noScn = { code: noScn.error?.code, same: snapshot() === b3 };
    return out;
  });
  assert.deepEqual(r2.results.map(x => x.code), ['MISSING_ARG', 'BAD_STORY', 'BAD_STORY', 'BAD_SCENARIO', 'BAD_PANELS', 'BAD_PANELS', 'BAD_SUMMARY',
    'BAD_TEMPLATE', 'PAGE_NOT_FOUND', 'DUP_PAGE', 'BAD_SCENARIO', 'BAD_SCENARIO', 'BAD_ROWS', 'BAD_ROWS', 'BAD_ACTION',
    'BAD_SCOPE', 'BAD_SCOPE', 'BAD_SCOPE', 'BAD_SCOPE', 'BAD_MOVE', 'BAD_MOVE', 'BAD_MOVE', 'BAD_MOVE', 'BAD_MOVE']);
  assert.ok(r2.results.every(x => x.same && x.msg), '断ったときは作品も undo も変わらない: ' + J(r2.results));
  assert.ok(r2.noTpl.code === 'NO_TEMPLATE' && /行 2/.test(r2.noTpl.message) && r2.noTpl.same, J(r2.noTpl));
  assert.deepEqual(r2.noScn, { code: 'NO_SCENARIO', same: true });

  // --- 3. 表からページを作る（空の作品） ---
  const r3 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    await call('applyPlan', { action: 'scenario', story: '話', pages: [{ summary: '朝', panels: 4 }, { summary: '昼', panels: 3 }, { summary: '夜', panels: 6 }] });
    const before = snapshot(), undo = undoStack.length, first = state.pages[0].id, gutter = state.gutter;
    const res = await call('applyPlan', { action: 'layout' });
    const out = { res, first, undo: undoStack.length - undo, gutterSame: state.gutter === gutter, cur: state.cur,
      pages: state.pages.map(pg => ({ id: pg.id, tpl: pg.tpl, panels: pg.panels.length, elements: pg.elements.length, ids: new Set(pg.panels.map(p => p.id)).size })),
      detail: (await call('state', { detail: true })).scenario.pages.map(r => [r.pageId, r.page, r.status]) };
    // 足したページを開いて、ふつうのページとして使える（コマにト書きを入れられる・描ける）
    const go = await call('pages', { action: 'goto', index: 3 });
    const st = await call('state');
    const setp = await call('setPanel', { panelId: st.panels[5].id, prompt: '夜の机' });
    const png = await call('export', { what: 'png' });
    out.use = { go: go.ok, panels: st.panels.length, template: st.template, setp: setp.ok, png: png.ok && png.bytes > 1000 };
    await call('undo'); await call('undo');   // setPanel・goto を戻す
    await call('undo');                        // layout を戻す
    out.undone = snapshot() === before;
    return out;
  });
  assert.ok(r3.res.ok && r3.undo === 1, J(r3.res));
  assert.deepEqual(r3.res.bound, [{ row: 1, pageId: r3.first, page: 1 }]);
  assert.deepEqual(r3.res.added.map(x => [x.row, x.page]), [[2, 2], [3, 3]]);
  assert.deepEqual(r3.res.kept, []);
  assert.equal(r3.res.pages, 3);
  assert.deepEqual(r3.pages.map(p => [p.tpl, p.panels, p.elements, p.ids]), [['v4', 4, 4, 4], ['v3', 3, 3, 3], ['v6', 6, 6, 6]]);
  assert.deepEqual(r3.detail, r3.pages.map((p, i) => [p.id, i + 1, 'none']));
  assert.ok(r3.gutterSame && r3.cur === 0, '作品ぜんぶの溝と、開いているページは変えない');
  assert.deepEqual(r3.use, { go: true, panels: 6, template: 'v6', setp: true, png: true });
  assert.ok(r3.undone, 'layout は undo 1回で元に戻る');

  // --- 4. 中身のあるページは変えない ---
  const r4 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    await call('applyPlan', { action: 'scenario', story: '', pages: [] });
    // 1ページ目に台詞、2ページ目は空、3ページ目にト書き
    const p1 = (await call('state')).panels[0].id;
    await call('balloon', { action: 'add', panelId: p1, type: 'bubble', text: '既存の台詞' });
    await call('pages', { action: 'add' }); await call('pages', { action: 'add' });
    await call('setPanel', { panelId: (await call('state')).panels[0].id, prompt: '既存のト書き' });
    await call('pages', { action: 'goto', index: 1 });
    const keep = [J(state.pages[0]), J(state.pages[2])], ids = state.pages.map(pg => pg.id);
    await call('applyPlan', { action: 'scenario', pages: [{ summary: 'a', panels: 3 }, { summary: 'b', panels: 5 }] });
    const res = await call('applyPlan', { action: 'layout' });
    const added = state.pages[2].id;   // 足したページは、1行目のページ（2ページ目）のすぐ後ろに入る
    const out = { res, ids, kept: J(state.pages[0]) === keep[0] && J(state.pages[3]) === keep[1],
      pages: state.pages.map(pg => [pg.tpl, pg.panels.length]) };
    const before = snapshot(), undo = undoStack.length;
    out.again = await call('applyPlan', { action: 'layout' });
    out.againSame = snapshot() === before && undoStack.length === undo;
    // 行のコマ数を変えて、その行だけ当て直す（空のページ）。中身のあるページを結んだ行は変えない
    await call('applyPlan', { action: 'scenario', pages: [{ summary: 'a', panels: 2, pageId: ids[1] }, { summary: 'b', panels: 5, pageId: added }, { summary: 'c', panels: 2, pageId: ids[0] }] });
    out.rows = await call('applyPlan', { action: 'layout', rows: [1, 3] });
    out.after = { pages: state.pages.map(pg => [pg.tpl, pg.panels.length]), kept: J(state.pages[0]) === keep[0],
      status: (await call('state', { detail: true })).scenario.pages.map(r => r.status) };
    return out;
  });
  assert.ok(r4.res.ok, J(r4.res));
  assert.deepEqual(r4.res.bound, [{ row: 1, pageId: r4.ids[1], page: 2 }]);
  assert.deepEqual(r4.res.added.map(x => [x.row, x.page]), [[2, 3]], '足したページは、前の行のページのすぐ後ろ（中身のある3ページ目の前）に入る');
  assert.deepEqual(r4.res.kept, [{ row: null, pageId: r4.ids[0], page: 1 }, { row: null, pageId: r4.ids[2], page: 4 }]);
  assert.ok(r4.kept, '中身のあるページは1バイトも変わらない');
  assert.deepEqual(r4.pages, [['v4', 4], ['v3', 3], ['v5', 5], ['v4', 4]]);
  assert.ok(r4.again.ok && r4.againSame && r4.again.bound.length === 2 && r4.again.added.length === 0, 'もう一度呼んでも何も変わらず、undo も積まない: ' + J(r4.again));
  assert.ok(r4.rows.ok, J(r4.rows));
  assert.deepEqual(r4.rows.bound, [{ row: 1, pageId: r4.ids[1], page: 2 }]);
  assert.deepEqual(r4.rows.kept, [{ row: 3, pageId: r4.ids[0], page: 1 }, { row: null, pageId: r4.ids[2], page: 4 }]);
  assert.deepEqual(r4.after.pages, [['v4', 4], ['tb', 2], ['v5', 5], ['v4', 4]]);
  assert.ok(r4.after.kept, '中身のあるページを結んだ行は、コマ数が違ってもページを変えない');
  assert.deepEqual(r4.after.status, ['none', 'none', 'hand']);

  // --- 5. 行の状態 / 6. ページを消す ---
  const r5 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const status = async () => (await call('state', { detail: true })).scenario.pages.map(r => r.status);
    const out = {};
    // 2行目（3ページ目・5コマ）を「作った」ことにする：ト書きと台詞を入れ、その時点の指紋を置く（S3 の組み立てが書く値）
    await call('pages', { action: 'goto', index: 3 });
    const st = await call('state');
    await call('setPanel', { panelId: st.panels[0].id, prompt: '会社の机' });
    await call('balloon', { action: 'add', panelId: st.panels[1].id, type: 'bubble', text: '進んでる？' });
    const row = state.scenario.pages[1];
    row.madeFrom = scenarioRowKey(row); row.madeContent = scenarioContentKey(P());
    out.made = await status();
    out.viewHasMarks = J((await call('state', { detail: true })).scenario).includes('madeFrom');
    // 表を入れ替えても、同じページの行は指紋を引き継ぐ → 要約を変えたら「表を直した」
    const rows = (await call('state', { detail: true })).scenario.pages;
    out.roundtrip = await call('applyPlan', { action: 'scenario', pages: rows });
    out.afterRoundtrip = await status();
    rows[1].summary = '直した要約';
    await call('applyPlan', { action: 'scenario', pages: rows });
    out.edited = await status();
    await call('undo');
    // ページのト書きを手で変えたら「手で直した」。戻せば作成済みに戻る
    await call('setPanel', { panelId: st.panels[0].id, prompt: '会議室' });
    out.hand = await status();
    await call('undo');
    out.back = await status();
    // 6. ページを消す：行は残り、結び先と指紋が外れる。undo で戻る
    await call('pages', { action: 'delete', index: 3 });
    const d = (await call('state', { detail: true })).scenario.pages;
    out.deleted = { rows: d.length, row2: [d[1].pageId, d[1].page, d[1].status], marks: 'madeFrom' in state.scenario.pages[1] };
    await call('undo');
    out.restored = await status();
    return out;
  });
  assert.deepEqual(r5.made, ['none', 'made', 'hand']);
  assert.equal(r5.viewHasMarks, false, 'state は指紋を返さない');
  assert.ok(r5.roundtrip.ok, 'state detail の行は、そのまま action:scenario に渡せる: ' + J(r5.roundtrip));
  assert.deepEqual(r5.afterRoundtrip, ['none', 'made', 'hand']);
  assert.deepEqual(r5.edited, ['none', 'edited', 'hand']);
  assert.deepEqual(r5.hand, ['none', 'hand', 'hand']);
  assert.deepEqual(r5.back, ['none', 'made', 'hand']);
  assert.deepEqual(r5.deleted, { rows: 3, row2: [null, null, 'none'], marks: false });
  assert.deepEqual(r5.restored, ['none', 'made', 'hand']);

  // --- 7. 保存データと仕様 ---
  const r7 = await page.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const out = {}, scn = J(state.scenario), saved = snapshot();
    out.inSnapshot = JSON.parse(saved).scenario !== undefined;
    // 仕様で持ち回る（指紋ごと）
    const spec = (await call('state', { format: 'spec', withImages: true })).spec;
    out.specHas = J(spec.scenario) === scn;
    const ap = await call('applySpec', spec);
    out.applied = ap.ok ? J(state.scenario) === scn : ap;
    out.statusAfterSpec = (await call('state', { detail: true })).scenario.pages.map(r => r.status);
    // 仕様の scenario が不正なら、作品を変えずに断る
    const b = snapshot();
    const badSpec = await call('applySpec', { ...spec, scenario: { story: 'x', pages: [{ panels: 4, pageId: 'nope' }] } });
    out.badSpec = { code: badSpec.error?.code, same: snapshot() === b };
    // 仕様に無ければ、シナリオなしに戻る
    const { scenario, ...rest } = spec;
    const none = await call('applySpec', rest);
    out.none = none.ok && state.scenario === null && !('scenario' in (await call('state')));
    // 保存データを開く（作業ファイルと同じ中身）
    await restore(saved);
    out.restored = J(state.scenario) === scn;
    // 壊れたシナリオの保存データも開ける：壊れた行は捨て、無いページへの結びは外す
    const d = JSON.parse(saved);
    d.scenario = { story: 7, pages: [{ pageId: 'gone', summary: 'a', panels: 4 }, { panels: 99 }, 'x', { pageId: d.pages[0].id, summary: 'b', panels: 4, madeFrom: 'zz' }] };
    await restore(J(d));
    out.repaired = state.scenario;
    // シナリオの無い（これまでの）保存データは、そのまま開ける
    delete d.scenario;
    await restore(J(d));
    out.old = state.scenario === null && !('scenario' in JSON.parse(snapshot()));
    return out;
  });
  assert.ok(r7.inSnapshot && r7.specHas, '保存データと仕様に scenario が入る');
  assert.equal(r7.applied, true, J(r7.applied));
  assert.deepEqual(r7.statusAfterSpec, ['none', 'made', 'hand'], '仕様で持ち回っても行の状態は変わらない');
  assert.deepEqual(r7.badSpec, { code: 'PAGE_NOT_FOUND', same: true });
  assert.ok(r7.none, '仕様に scenario が無ければシナリオなしに戻る');
  assert.ok(r7.restored, '保存データからシナリオが戻る');
  assert.deepEqual(r7.repaired, { story: '', pages: [{ pageId: null, summary: 'a', panels: 4 }, { pageId: null, summary: 'b', panels: 4 }] });
  assert.ok(r7.old, 'シナリオの無い保存データには項目を足さない');

  // --- 9. 見出しと描く範囲 ---
  const story9 = '# 大筋\n会社員が漫画を描く話。\n\n## 第1章\n### 第1話\n朝は二度寝する。\n会社で聞かれる。\n### 第2話\n夜は徹夜する。\n## 第2章\n### 第1話\n延びた。\n#### 見出しではない\n#見出しではない';
  const r9 = await page.evaluate(async story => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const scn = async () => (await call('state', { detail: true })).scenario, out = {};
    await call('applyPlan', { action: 'scenario', story: '', pages: [] });
    const u0 = undoStack.length;
    out.set = await call('applyPlan', { action: 'scenario', story, scope: 3, pages: [{ summary: 'a', panels: 4 }] });
    out.undo = undoStack.length - u0;
    out.first = await scn();
    out.stored = J(state.scenario.scope);
    // 同じ名前の見出しの2つ目（第2章の第1話）を選ぶ
    await call('applyPlan', { action: 'scenario', scope: 6 });
    out.second = { scope: (await scn()).scope, stored: J(state.scenario.scope), inScope: (await scn()).toc.filter(h => h.inScope).map(h => h.n) };
    await call('applyPlan', { action: 'scenario', scope: 3 });
    // 範囲の中の文だけを書き換える：そのまま
    await call('applyPlan', { action: 'scenario', story: story.replace('朝は二度寝する。', '朝は三度寝する。長い長い朝。') });
    out.body = (await scn()).scope;
    // 名前だけを書き換える：付いていく
    await call('applyPlan', { action: 'scenario', story: story.replace('### 第1話\n朝', '### 第1話 前日\n朝') });
    out.renamed = { scope: (await scn()).scope, stored: J(state.scenario.scope) };
    // 前に見出しを足す：番号は変わるが、同じ見出しを指す
    await call('applyPlan', { action: 'scenario', story: '# まえがき\n' + story.replace('### 第1話\n朝', '### 第1話 前日\n朝') });
    out.shifted = (await scn()).scope;
    // 第1章の「第1話」を消す：第2章の「第1話」は指さない
    await call('applyPlan', { action: 'scenario', story, scope: 3 });
    await call('applyPlan', { action: 'scenario', story: story.replace('### 第1話\n朝', '朝') });
    out.dup = (await scn()).scope;
    await call('applyPlan', { action: 'scenario', story: story.replace('### 第1話\n朝', '### 第1話 前日\n朝'), scope: 3 });
    // 見出しを消す：見つからない。値は消さない。ほかの命令はそのまま使える
    const gone = story.replace('### 第1話\n朝', '朝');
    await call('applyPlan', { action: 'scenario', story: gone });
    out.missing = { scope: (await scn()).scope, summary: (await call('state')).scenario.scope, stored: J(state.scenario.scope), inScope: (await scn()).toc.filter(h => h.inScope).length,
      layout: (await call('applyPlan', { action: 'layout' })).ok };
    await call('undo');   // layout
    // 同じ見出しをまた書けば戻る
    await call('applyPlan', { action: 'scenario', story: gone.replace('朝は二度寝する。', '### 第1話 前日\n朝は二度寝する。') });
    out.back = (await scn()).scope;
    // 文書全体に戻す
    out.whole = await call('applyPlan', { action: 'scenario', scope: null });
    out.wholeScope = { scope: (await scn()).scope, stored: 'scope' in state.scenario, inScope: (await scn()).toc.every(h => h.inScope) };
    // story と scope を一緒に渡したら、新しい文書の目次で番号を読む
    await call('applyPlan', { action: 'scenario', story: '# A\n## B\nx', scope: 2 });
    out.together = (await scn()).scope;
    // 仕様と保存データで持ち回る
    const spec = (await call('state', { format: 'spec', withImages: true })).spec, saved = snapshot();
    out.spec = J(spec.scenario.scope);
    await call('applyPlan', { action: 'scenario', scope: null });
    await call('applySpec', spec);
    out.afterSpec = (await scn()).scope;
    const d = JSON.parse(saved);
    d.scenario.scope = { level: 9, title: 3 };
    await restore(J(d));
    out.repaired = 'scope' in state.scenario;
    await restore(saved);
    out.restored = J(state.scenario.scope);
    const badSpec = await call('applySpec', { ...spec, scenario: { ...spec.scenario, scope: { level: 4, title: 'x', under: [], nth: 0 } } });
    out.badSpec = badSpec.error?.code;
    // 上限：50,000 文字ちょうどは通り、1文字多いと断る
    out.limit = [SCENARIO_LIMITS.story, (await call('applyPlan', { action: 'scenario', story: 'あ'.repeat(50000) })).ok, (await call('applyPlan', { action: 'scenario', story: 'あ'.repeat(50001) })).error?.code];
    return out;
  }, story9);
  const len9 = story9.indexOf('### 第2話') - story9.indexOf('### 第1話');   // 第1章の第1話の範囲の長さ（次の同じ段の見出しの直前まで）
  assert.ok(r9.set.ok && r9.undo === 1 && len9 === 26, J(r9.set));
  assert.deepEqual(r9.set.scenario, { storyChars: story9.length, rows: 1, headings: 6, scope: { n: 3, level: 3, title: '第1話', chars: len9 } });
  assert.deepEqual(r9.first.toc.map(h => [h.n, h.level, h.title, h.line, h.inScope]), [[1, 1, '大筋', 1, false], [2, 2, '第1章', 4, false], [3, 3, '第1話', 5, true],
    [4, 3, '第2話', 8, false], [5, 2, '第2章', 10, false], [6, 3, '第1話', 11, false]], '# が4つ以上の行・空白の無い行は見出しにしない');
  assert.equal(r9.first.toc[0].chars, story9.length, '段1の見出しの範囲は、次の段1の見出しか文書の終わりまで');
  assert.equal(r9.first.toc[1].chars, story9.indexOf('## 第2章') - story9.indexOf('## 第1章'), '段2の範囲は、下の段の見出しを含む');
  assert.equal(r9.stored, J({ level: 3, title: '第1話', under: ['大筋', '第1章'], nth: 0 }), '範囲は「段・名前・上の見出しの名前・何番目」で持つ');
  assert.deepEqual(r9.second, { scope: { n: 6, level: 3, title: '第1話', chars: story9.length - story9.lastIndexOf('### 第1話') }, stored: J({ level: 3, title: '第1話', under: ['大筋', '第2章'], nth: 0 }), inScope: [6] }, '章ごとに同じ名前の見出しがあっても、上の見出しで見分ける');
  assert.deepEqual([r9.body.n, r9.body.title, r9.body.chars], [3, '第1話', len9 + 6], '範囲の中の文を書き換えても、同じ見出しを指す（文字数は新しい文）');
  assert.deepEqual(r9.renamed, { scope: { n: 3, level: 3, title: '第1話 前日', chars: len9 + 3 }, stored: J({ level: 3, title: '第1話 前日', under: ['大筋', '第1章'], nth: 0 }) }, '名前だけ変えたら付いていく');
  assert.deepEqual([r9.shifted.n, r9.shifted.title], [4, '第1話 前日'], '前に見出しを足しても、同じ見出しを指す');
  assert.deepEqual(r9.missing, { scope: { missing: true, level: 3, title: '第1話 前日' }, summary: { missing: true, level: 3, title: '第1話 前日' },
    stored: J({ level: 3, title: '第1話 前日', under: ['大筋', '第1章'], nth: 0 }), inScope: 0, layout: true }, '見出しを消したら「見つからない」。値は消さず、文書全体にも広げない');
  assert.deepEqual(r9.dup, { missing: true, level: 3, title: '第1話' }, '第1章の「第1話」を消しても、第2章の「第1話」を黙って指さない');
  assert.deepEqual([r9.back.n, r9.back.title], [3, '第1話 前日'], '同じ見出しをまた書けば戻る');
  assert.ok(r9.whole.ok);
  assert.deepEqual(r9.wholeScope, { scope: null, stored: false, inScope: true });
  assert.deepEqual(r9.together, { n: 2, level: 2, title: 'B', chars: 6 });
  assert.equal(r9.spec, J({ level: 2, title: 'B', under: ['A'], nth: 0 }));
  assert.deepEqual(r9.afterSpec, { n: 2, level: 2, title: 'B', chars: 6 }, '仕様で持ち回る');
  assert.equal(r9.repaired, false, '形のおかしい範囲の保存データは、範囲だけ外して開く');
  assert.equal(r9.restored, J({ level: 2, title: 'B', under: ['A'], nth: 0 }), '保存データで持ち回る');
  assert.equal(r9.badSpec, 'BAD_SCOPE');
  assert.deepEqual(r9.limit, [50000, true, 'BAD_STORY']);

  // --- 10. 行を動かす / 11. 途中に足した行のページ ---（undo の段数を数えるので、新しい作品で確かめる。履歴は30段で頭打ちになる）
  const p10 = await browser.newPage({ locale: 'ja-JP' });
  collectPageErrors(p10, errors);
  await p10.goto(url.pathToFileURL(studio).href);
  await p10.evaluate(() => KOMA_READY);
  const r10 = await p10.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const view = async () => (await call('state', { detail: true })).scenario.pages.map(r => [r.summary, r.page]);
    const out = {};
    await call('applyPlan', { action: 'scenario', story: '話', pages: [{ summary: 'A', panels: 4 }, { summary: 'B', panels: 3 }, { summary: 'C', panels: 5 }] });
    await call('applyPlan', { action: 'layout', rows: [1, 2] });   // A＝1ページ目、B＝2ページ目、C はページなし
    const ids = state.pages.map(pg => pg.id);
    await call('pages', { action: 'goto', index: 2 });
    await call('setPanel', { panelId: (await call('state')).panels[0].id, prompt: 'Bのト書き' });
    await call('pages', { action: 'goto', index: 1 });
    const before = snapshot(), u0 = undoStack.length;
    // 両方にページがある：行もページも入れ替わる。見ているページ（A のページ）は変わらない
    out.swap = await call('applyPlan', { action: 'scenario', move: { row: 2, by: -1 } });
    out.afterSwap = { rows: await view(), pages: state.pages.map(pg => pg.id), cur: P().id, undo: undoStack.length - u0, prompt: state.pages[0].panels[0].prompt };
    await call('undo');
    out.undone = snapshot() === before;
    // 片方にしかページが無い：行だけが動く
    await call('applyPlan', { action: 'scenario', move: { row: 3, by: -1 } });
    out.rowOnly = { rows: await view(), pages: state.pages.map(pg => pg.id) };
    // 11. その行のページは、表の並びに合う位置（A のページのすぐ後ろ、B のページの前）に入る
    const lay = await call('applyPlan', { action: 'layout' });
    out.insert = { added: lay.added.map(x => [x.row, x.page]), rows: await view(), order: state.pages.map(pg => ids.indexOf(pg.id)), panels: state.pages.map(pg => pg.panels.length), cur: P().id };
    // 先頭に足した行のページは、後ろの行のページのすぐ前に入る
    const rows = (await call('state', { detail: true })).scenario.pages;
    await call('applyPlan', { action: 'scenario', pages: [{ summary: 'Z', panels: 2 }, ...rows] });
    const lay2 = await call('applyPlan', { action: 'layout' });
    out.head = { added: lay2.added.map(x => [x.row, x.page]), rows: await view(), cur: state.cur };
    out.ids = ids;
    return out;
  });
  assert.ok(r10.swap.ok, J(r10.swap));
  assert.deepEqual(r10.afterSwap, { rows: [['B', 1], ['A', 2], ['C', null]], pages: [r10.ids[1], r10.ids[0]], cur: r10.ids[0], undo: 1, prompt: 'Bのト書き' });
  assert.ok(r10.undone, '行の移動は undo 1回で元に戻る');
  assert.deepEqual(r10.rowOnly, { rows: [['A', 1], ['C', null], ['B', 2]], pages: r10.ids }, '片方にしかページが無ければ、行だけが動く');
  assert.deepEqual(r10.insert, { added: [[2, 2]], rows: [['A', 1], ['C', 2], ['B', 3]], order: [0, -1, 1], panels: [4, 5, 3], cur: r10.ids[0] }, '途中の行のページは、その位置に入る');
  assert.deepEqual(r10.head, { added: [[1, 1]], rows: [['Z', 1], ['A', 2], ['C', 3], ['B', 4]], cur: 1 }, '先頭の行のページは先頭に入り、見ているページは変わらない');

  // --- 12. シナリオ画面の開け閉め ---
  const r12 = await p10.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), shown = () => !document.getElementById('scn-modal').hidden;
    const out = { first: (await call('project', { action: 'ui' })).scenario };
    out.open = [(await call('project', { action: 'ui', scenario: true })).scenario, shown()];
    out.close = [(await call('project', { action: 'ui', scenario: false })).scenario, shown()];
    out.bad = (await call('project', { action: 'ui', scenario: 'yes' })).error?.code;
    await call('project', { action: 'ui', layout: 'phone' });
    out.phone = [(await call('project', { action: 'ui', scenario: true })).error?.code, shown()];
    await call('project', { action: 'ui', layout: 'auto' });
    return out;
  });
  assert.deepEqual(r12, { first: false, open: [true, true], close: [false, false], bad: 'BAD_UI_OPTION', phone: ['BAD_UI_OPTION', false] });
  assert.deepEqual(errors, []);

  // --- 8. 中継の無い配布形態でも断らない ---
  const web = await browser.newPage({ locale: 'ja-JP' });
  const webErrors = [];
  collectPageErrors(web, webErrors);
  await openHosted(web, studio);
  const r8 = await web.evaluate(async () => {
    const call = (v, a) => KomaAPI.call(v, a), J = JSON.stringify;
    const runtime = (await call('describe')).runtime;
    const set = await call('applyPlan', { action: 'scenario', story: '話', pages: [{ summary: 'a', panels: 4 }, { summary: 'b', panels: 2 }] });
    const lay = await call('applyPlan', { action: 'layout' });
    const plan = await call('applyPlan', { action: 'plan', theme: 'x' });
    const doc = (await call('describe')).commands.find(c => c.name === 'applyPlan');
    return { runtime, set: set.ok, lay: lay.ok && lay.pages, plan: plan.error?.code, doc: J(doc) };
  });
  assert.deepEqual({ runtime: r8.runtime, set: r8.set, lay: r8.lay, plan: r8.plan }, { runtime: 'web', set: true, lay: 2, plan: 'NO_RELAY' });
  assert.ok(/scenario/.test(r8.doc) && /layout/.test(r8.doc) && /rows/.test(r8.doc) && /scope/.test(r8.doc) && /move/.test(r8.doc), 'describe に scenario・layout・scope・move が出る');
  assert.deepEqual(webErrors, []);

  console.log('PASS: シナリオの命令（書く・読む・表からページを作る・状態・保存と仕様・中継なし・見出しと範囲・行の移動・途中に足す・画面の開け閉め）');
} finally {
  await browser.close();
}
