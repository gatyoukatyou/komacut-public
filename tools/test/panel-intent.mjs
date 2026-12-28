/** 演出意図（docs/intent/design.md）の試験。PRA2：データと命令。
 * A. core：選択肢・形の検査（境目の値）・前の値への重ね方・読み込みの整え方・AI の案の整え方・仕様と構成の検査・座標 JSON
 * B. setPanel：渡した項目だけ変わる・選択肢に無い値は前の値を残して警告・何も変わらなければ undo を積まない・形の違いは何も変えずに断る・undo 1段
 * C. 仕様：state format:"spec" に出る・applySpec で入る／無ければ消える・選択肢に無い値は同じ id のコマの値を残す
 * D. applyPlan：ト書きと一緒に書ける・形の違いは全体を断る・AI の案は項目ごと外して整える（途中で切らない）
 * E. 話の束とテンプレート：並べ替え（ページをまたいでも）で一緒に動く・テンプレートを当て直しても引き継ぐ
 * F. 保存と読み込み：作業ファイルに残る・読めない項目だけ空にして開く（途中で切らない）・足して消したら保存結果は元と同じ
 * G. 古い版（1.1.0）で開いて保存し直しても intent が残る（古い studio.html は git から取り出す。取り出せなければ SKIP）
 * H. describe と MCP：setPanel の引数に選択肢が並ぶ・MCP の3つの命令に intent がある
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/panel-intent.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = JSON.stringify;
const names = n => Array.from({ length: n }, (_, i) => `人${i + 1}`);
const FULL = { kind: 'talk', size: 'waist-up', angle: 'low', who: ['主人公', '上司'], note: '上司は手前、主人公は奥' };

console.log('--- A. core ---');
{
  const { INTENT_CHOICES: C, intentValues, intentShapeProblem: prob, mergeIntent, normalizeIntent, intentFromAI } = core;
  check(J(intentValues('kind')) === J(['establish', 'talk', 'action', 'feel', 'punch']), '種別は5つ', J(intentValues('kind')));
  check(J(intentValues('size')) === J(['wide', 'full', 'waist-up', 'bust-up', 'face', 'hand', 'foot', 'part']), 'ショットの大きさは8つ（NDM の7つ＋引き）', J(intentValues('size')));
  check(J(intentValues('angle')) === J(['neutral', 'low', 'high', 'dutch']), 'アングルは4つ', J(intentValues('angle')));
  check(Object.values(C).flat().every(c => c.length === 5 && c[0] && c[1] && c[2] && c[4]), '選択肢ごとに値・画面の言葉・英語・定義がある');

  // 形の検査（命令に渡した値）。境目の値を必ず入れる
  const code = v => (prob(v) || {}).code || null;
  check([undefined, null, {}, FULL, { kind: null, who: [], note: '' }, { kind: 'bogus' }].every(v => code(v) === null), '受け付ける：省略・null・空・全部・消す指定・選択肢に無い識別子（形の問題ではない）');
  check(code({ who: names(8) }) === null && code({ who: names(9) }) === 'BAD_INTENT_WHO', '登場人物：8人は通り、9人は BAD_INTENT_WHO', [code({ who: names(8) }), code({ who: names(9) })].join(','));
  check(code({ who: [...names(8), '人1', '  人2  '] }) === null, '登場人物：同じ名前は1つに数える（整えたあとで8人なら通る）');
  check(code({ who: ['あ'.repeat(40)] }) === null && code({ who: ['あ'.repeat(41)] }) === 'BAD_INTENT_WHO' && code({ who: ['a\nb'] }) === 'BAD_INTENT_WHO', '名前：40文字は通り、41文字・改行は断る');
  check(code({ note: 'あ'.repeat(200) }) === null && code({ note: 'あ'.repeat(201) }) === 'BAD_INTENT_NOTE' && code({ note: '1行目\n2行目' }) === null, '注記：200文字は通り、201文字は断る。改行はできる');
  check(code({ note: '😀'.repeat(200) }) === null && code({ note: '😀'.repeat(201) }) === 'BAD_INTENT_NOTE', '注記：絵文字も1文字と数える');
  check(code({ kind: 3 }) === 'BAD_INTENT' && code({ who: '主人公' }) === 'BAD_INTENT_WHO' && code({ who: [1] }) === 'BAD_INTENT_WHO' && code({ note: 5 }) === 'BAD_INTENT_NOTE', '型違い：選択式が文字列でない・who が配列でない・名前が文字列でない・注記が文字列でない');
  check(code('talk') === 'BAD_INTENT' && code([FULL]) === 'BAD_INTENT' && code({ ...FULL, mood: 'x' }) === 'BAD_INTENT', 'intent がオブジェクトでない・知らない項目は BAD_INTENT');

  // 前の値に重ねる
  const prev = { kind: 'talk', size: 'face', who: ['主人公'] };
  const input = { size: 'wide', note: '  逆光  ' };
  const before = J(input);
  let r = mergeIntent(prev, input);
  check(J(r.intent) === J({ kind: 'talk', size: 'wide', who: ['主人公'], note: '逆光' }) && !r.warnings.length && J(input) === before, '渡した項目だけ変わる（注記の前後の空白は除く）。入力は書き換えない', J(r));
  r = mergeIntent(prev, { kind: null, who: [], note: '' });
  check(J(r.intent) === J({ size: 'face' }), 'null・空の配列・空文字でその項目を消す', J(r.intent));
  check(mergeIntent(prev, null).intent === undefined && mergeIntent({}, { kind: null }).intent === undefined, 'null で全部消す。全部空なら intent を持たない');
  r = mergeIntent(prev, { kind: 'react', angle: 'overhead', note: 'x' });
  check(J(r.intent) === J({ kind: 'talk', size: 'face', who: ['主人公'], note: 'x' }), '選択肢に無い識別子：その項目だけ書かず前の値を残す。ほかの項目は書く', J(r.intent));
  check(r.warnings.length === 2 && r.warnings.every(w => w.code === 'INTENT_VALUE_REJECTED') && r.warnings[0].kept === 'talk' && r.warnings[1].kept === null
    && J(r.warnings[0].allowed) === J(intentValues('kind')) && r.warnings[0].path === 'intent.kind' && r.warnings[0].value === 'react', '警告：項目・渡された値・使える値・残した値（前が無ければ null）', J(r.warnings));
  r = mergeIntent(prev, { size: 'bogus', note: 'n' }, { replace: true, path: 'pages[0].panels[1].intent' });
  check(J(r.intent) === J({ size: 'face', note: 'n' }) && r.warnings[0].path === 'pages[0].panels[1].intent.size', '宣言的（applySpec）：渡していない項目は消え、選択肢に無い値は前の値を残す', J(r));
  check(J(Object.keys(mergeIntent({}, { note: 'n', who: ['a'], angle: 'high', kind: 'feel', size: 'face' }).intent)) === J(['kind', 'size', 'angle', 'who', 'note']), '項目の並びは決まった順（保存結果が渡し方で変わらない）');
  check(J(mergeIntent({}, { who: [' 主人公 ', '主人公', '', '上司'] }).intent) === J({ who: ['主人公', '上司'] }), '登場人物を整える：前後の空白を除き、空を外し、同じ名前は1つ');

  // 読み込み（断らない・途中で切らない）
  r = normalizeIntent({ kind: 'react', size: 'face', who: names(9), note: 'あ'.repeat(201), angle: 3, mood: 'x' }, 'pages[0].panels[0].intent');
  check(J(r.intent) === J({ size: 'face' }), '読み込み：読めない項目だけ空にする。9人を8人に詰めず、201文字を切らない', J(r.intent));
  check(r.warnings.length === 5 && r.warnings.every(w => w.code === 'INTENT_VALUE_DROPPED') && r.warnings.some(w => w.path === 'pages[0].panels[0].intent.who'), '読み込み：空にした項目ごとに INTENT_VALUE_DROPPED（場所つき）', J(r.warnings.map(w => w.path)));
  check(normalizeIntent('talk').intent === undefined && normalizeIntent('talk').warnings.length === 1 && normalizeIntent(null).intent === undefined && !normalizeIntent(undefined).warnings.length, '読み込み：オブジェクトでなければ丸ごと空にする');

  // AI の案（S3・テーマから組み立てる構成）。項目ごと外す。途中で切らない
  r = intentFromAI({ kind: 'talk', size: 'closeup', who: names(9), note: 'あ'.repeat(201), angle: 'low', mood: 'x' });
  check(J(r.intent) === J({ kind: 'talk', angle: 'low' }), 'AI の案：形の違う項目・選択肢に無い値・知らない項目を丸ごと外す（9人を8人に詰めない・201文字を切らない）', J(r.intent));
  const reasons = Object.fromEntries(r.warnings.map(w => [w.path, w.reason || 'choice']));
  check(r.warnings.every(w => w.code === 'INTENT_VALUE_REJECTED') && reasons['intent.who'] === 'BAD_INTENT_WHO' && reasons['intent.note'] === 'BAD_INTENT_NOTE' && reasons['intent.mood'] === 'BAD_INTENT' && reasons['intent.size'] === 'choice'
    && J(r.warnings.find(w => w.path === 'intent.size').allowed) === J(intentValues('size')), 'AI の案：警告の reason に形の違いのコード、選択肢に無い値は使える値の一覧', J(r.warnings));
  check(intentFromAI({ who: ['a\nb', '上司'] }).intent === undefined && intentFromAI({ kind: 3 }).warnings[0].reason === 'BAD_INTENT', 'AI の案：名前1つに改行があれば who を丸ごと外す（問題の名前だけ抜かない）・型違い');
  check(intentFromAI('talk').intent === undefined && intentFromAI(null).intent === null && intentFromAI(undefined).intent === undefined, 'AI の案：オブジェクトでなければ丸ごと外す。null は「全部消す」のまま');
  // 外したあとの値を前の値に重ねると、外した項目は前の値が残る
  check(J(mergeIntent({ who: ['主人公'], note: '前' }, intentFromAI({ who: names(9), note: '新' }).intent).intent) === J({ who: ['主人公'], note: '新' }), 'AI の案：外した項目は書くときに前の値が残る');

  // 仕様と構成の検査
  const spec = { page: { shape: 'v' }, pages: [{ template: 'v4', panels: [{ intent: { who: names(9) } }, {}, {}, {}] }] };
  check(core.validateSpec(spec).some(p => p.code === 'BAD_INTENT_WHO' && /1ページ目 コマ1/.test(p.message)), '仕様の検証：9人は BAD_INTENT_WHO');
  check(core.checkPlanInput({ panels: [{ prompt: 'a', intent: { note: 'あ'.repeat(201) } }] }).code === 'BAD_INTENT_NOTE' && core.checkPlanInput({ panels: [{ intent: { kind: 'bogus' } }] }).ok, '構成の検査：形の違いは断り、選択肢に無い値は通す（書くときに前の値を残す）');
  const j = JSON.parse(core.layoutPlanJson([{ id: 'p1', poly: [[0, 0], [1, 0], [1, 1]], intent: { kind: 'talk' } }, { id: 'p2', poly: [[0, 0], [1, 0], [1, 1]] }], { shape: 'v', W: 1, H: 1 }));
  check(J(j.panels[0].intent) === J({ kind: 'talk' }) && !('intent' in j.panels[1]), '座標 JSON（planjson）：演出意図があるコマだけ intent');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const open = async (file, errs) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  if (errs) collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(file).href);
  await page.waitForFunction(() => window.KomaAPI && typeof window.KomaAPI.call === 'function');
  await page.evaluate(() => window.KOMA_READY);
  return page;
};
try {
  const errs = [];
  const page = await open(process.env.KOMA_STUDIO || path.join(root, 'studio.html'), errs);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false }));

  console.log('--- B. setPanel ---');
  const b = await page.evaluate(async (FULL) => {
    const out = {}, id = state.panels[0].id, depth = () => undoStack.length;
    const st = async () => (await KomaAPI.call('state', {})).panels[0].intent;
    out.empty = 'intent' in (await KomaAPI.call('state', {})).panels[0];
    let d = depth(); let r = await KomaAPI.call('setPanel', { panelId: id, intent: FULL });
    out.set = { ok: r.ok, ret: r.intent, st: await st(), undo: depth() - d };
    d = depth(); r = await KomaAPI.call('setPanel', { panelId: id, intent: { size: 'face', note: null } });
    out.part = { st: await st(), undo: depth() - d };
    d = depth(); r = await KomaAPI.call('setPanel', { panelId: id, intent: { kind: 'react', who: ['上司'] } });
    out.rejectMixed = { ok: r.ok, warnings: r.warnings, st: await st(), undo: depth() - d, unchanged: !!r.unchanged };
    d = depth(); r = await KomaAPI.call('setPanel', { panelId: id, intent: { angle: 'overhead' } });
    out.rejectOnly = { ok: r.ok, unchanged: r.unchanged, warnings: (r.warnings || []).map(w => [w.code, w.kept]), st: await st(), undo: depth() - d };
    d = depth(); r = await KomaAPI.call('setPanel', { panelId: id, intent: { kind: 'talk' } });
    out.same = { unchanged: r.unchanged, undo: depth() - d };
    const snap = JSON.stringify(state.panels[0]); d = depth();
    const bad = [];
    for (const v of [{ who: Array.from({ length: 9 }, (_, i) => 'n' + i) }, { note: 'あ'.repeat(201) }, { who: '主人公' }, { kind: 3 }, { mood: 'x' }, 'talk', [1]])
      bad.push((await KomaAPI.call('setPanel', { panelId: id, intent: v, name: '巻き添え' })).error?.code);
    out.bad = { codes: bad, same: JSON.stringify(state.panels[0]) === snap, undo: depth() - d };
    d = depth(); r = await KomaAPI.call('setPanel', { panelId: id, intent: { note: '真上から' }, name: '導入' });
    out.withName = { ok: r.ok, name: state.panels[0].name, note: state.panels[0].intent.note, undo: depth() - d };
    await KomaAPI.call('undo', {});
    out.undo = { name: state.panels[0].name || '', note: state.panels[0].intent.note || null };
    await KomaAPI.call('undo', { redo: true });
    out.redo = state.panels[0].intent.note;
    r = await KomaAPI.call('setPanel', { panelId: id, intent: null });
    out.cleared = { has: 'intent' in state.panels[0], ret: r.intent, st: 'intent' in (await KomaAPI.call('state', {})).panels[0] };
    return out;
  }, FULL);
  check(!b.empty, '演出意図の無いコマは state に intent を出さない');
  check(b.set.ok && J(b.set.ret) === J(FULL) && J(b.set.st) === J(FULL) && b.set.undo === 1, 'setPanel で5項目を書く（返り値と state に出る・undo 1段）', J(b.set));
  check(J(b.part.st) === J({ kind: 'talk', size: 'face', angle: 'low', who: ['主人公', '上司'] }) && b.part.undo === 1, '渡した項目だけ変わる。null でその項目を消す', J(b.part));
  check(b.rejectMixed.ok && b.rejectMixed.st.kind === 'talk' && J(b.rejectMixed.st.who) === J(['上司']) && b.rejectMixed.undo === 1 && !b.rejectMixed.unchanged
    && b.rejectMixed.warnings.length === 1 && b.rejectMixed.warnings[0].code === 'INTENT_VALUE_REJECTED' && b.rejectMixed.warnings[0].kept === 'talk', '選択肢に無い値：その項目だけ断って前の値を残し、ほかの項目は書く（成功＋警告）', J(b.rejectMixed));
  check(b.rejectOnly.ok && b.rejectOnly.unchanged && b.rejectOnly.undo === 0 && J(b.rejectOnly.warnings) === J([['INTENT_VALUE_REJECTED', 'low']]) && b.rejectOnly.st.angle === 'low', '断っただけで何も変わらなければ unchanged:true で undo を積まない', J(b.rejectOnly));
  check(b.same.unchanged && b.same.undo === 0, '同じ値を渡しても undo を積まない（冪等）', J(b.same));
  check(J(b.bad.codes) === J(['BAD_INTENT_WHO', 'BAD_INTENT_NOTE', 'BAD_INTENT_WHO', 'BAD_INTENT', 'BAD_INTENT', 'BAD_INTENT', 'BAD_INTENT']) && b.bad.same && b.bad.undo === 0, '形の違い：命令全体を断る（一緒に渡した名前も書かない・undo も積まない）', J(b.bad));
  check(b.withName.ok && b.withName.name === '導入' && b.withName.note === '真上から' && b.withName.undo === 1, 'ほかの項目と一緒に書いても undo は1段', J(b.withName));
  check(b.undo.name === '' && b.undo.note === null && b.redo === '真上から', 'undo で前に戻り、進めるで戻る', J([b.undo, b.redo]));
  check(!b.cleared.has && b.cleared.ret === null && !b.cleared.st, 'intent:null で全部消す（項目ごと外れる）', J(b.cleared));

  console.log('--- C. 仕様 ---');
  const c = await page.evaluate(async (FULL) => {
    const out = {};
    const [p1, p2] = state.panels.map(p => p.id);
    await KomaAPI.call('setPanel', { panelId: p1, intent: FULL });
    await KomaAPI.call('setPanel', { panelId: p2, intent: { kind: 'feel' } });
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    out.spec = spec.pages[0].panels.map(p => p.intent || null);
    let r = await KomaAPI.call('applySpec', spec);
    out.round = { ok: r.ok, intents: state.panels.map(p => p.intent || null) };
    const s2 = structuredClone(spec);
    delete s2.pages[0].panels[1].intent;                          // 仕様に無ければ消す
    s2.pages[0].panels[0].intent = { kind: 'react', size: 'face' };   // 選択肢に無い kind は今のコマの値を残す。ほかは仕様どおり
    r = await KomaAPI.call('applySpec', s2);
    out.decl = { ok: r.ok, warnings: (r.warnings || []).map(w => [w.code, w.path, w.kept]), p1: state.panels[0].intent, p2: 'intent' in state.panels[1] };
    const snap = JSON.stringify(state.pages), depth = undoStack.length;
    const s3 = structuredClone(spec); s3.pages[0].panels[2].intent = { note: 'あ'.repeat(201) };
    r = await KomaAPI.call('applySpec', s3);
    out.bad = { code: r.error?.code, msg: r.error?.message, same: JSON.stringify(state.pages) === snap, undo: undoStack.length === depth };
    return out;
  }, FULL);
  check(J(c.spec) === J([FULL, { kind: 'feel' }, null, null]), 'state format:"spec" に演出意図が出る（あるコマだけ）', J(c.spec));
  check(c.round.ok && J(c.round.intents) === J(c.spec), 'spec をそのまま applySpec に渡すと同じ演出意図に戻る', J(c.round));
  check(c.decl.ok && J(c.decl.p1) === J({ kind: 'talk', size: 'face' }) && !c.decl.p2 && J(c.decl.warnings) === J([['INTENT_VALUE_REJECTED', 'pages[0].panels[0].intent.kind', 'talk']]),
    '宣言的：仕様に無い演出意図・項目は消え、選択肢に無い値は同じ id の今のコマの値を残して警告', J(c.decl));
  check(c.bad.code === 'BAD_INTENT_NOTE' && /1ページ目 3コマ目/.test(c.bad.msg) && c.bad.same && c.bad.undo, '仕様の形の違いは BAD_INTENT_NOTE で断り、作品も undo も変えない', J(c.bad));

  console.log('--- D. applyPlan ---');
  const dd = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const panels = [{ prompt: '廊下', intent: { kind: 'establish', size: 'wide' } }, { prompt: '会話', lines: [{ kind: 'bubble', text: 'おはよう' }], intent: { kind: 'talk', who: ['主人公'] } }, { prompt: '驚く' }, { prompt: 'オチ' }];
    let r = await KomaAPI.call('applyPlan', { template: 'v4', panels, keepTemplate: true });
    out.apply = { ok: r.ok, intents: state.panels.map(p => p.intent || null), prompt: state.panels[1].prompt };
    const depth = undoStack.length;
    r = await KomaAPI.call('applyPlan', { template: 'v4', keepTemplate: true, panels: [{ prompt: 'x', intent: { size: 'bogus', note: '逆光' } }, { prompt: 'y' }, { prompt: 'z' }, { prompt: 'w' }] });
    out.keep = { ok: r.ok, warnings: (r.warnings || []).map(w => [w.code, w.path, w.kept]), p1: state.panels[0].intent, p2: state.panels[1].intent, undo: undoStack.length - depth };
    const snap = JSON.stringify(state.pages), d2 = undoStack.length;
    r = await KomaAPI.call('applyPlan', { template: 'v4', keepTemplate: true, panels: [{ prompt: 'x' }, { prompt: 'y', intent: { who: Array.from({ length: 9 }, (_, i) => 'n' + i) } }, { prompt: 'z' }, { prompt: 'w' }] });
    out.bad = { code: r.error?.code, msg: r.error?.message, same: JSON.stringify(state.pages) === snap, undo: undoStack.length === d2 };
    // AI の案を整える部品（画面のテーマから組み立てる構成・action:"plan" の返り値が通る）
    const aiPlan = { template: 'v4', panels: [{ prompt: 'a', intent: { kind: 'talk', who: Array.from({ length: 9 }, (_, i) => 'n' + i), note: 'あ'.repeat(201) } }, { prompt: 'b', intent: 'talk' }, { prompt: 'c' }] };
    const before = JSON.stringify(aiPlan);
    const fixed = planIntentFromAI(aiPlan);
    out.ai = { p0: fixed.plan.panels[0].intent, p1: 'intent' in fixed.plan.panels[1], codes: fixed.warnings.map(w => [w.path, w.reason]), untouched: JSON.stringify(aiPlan) === before,
               check: checkPlanInput(fixed.plan).ok };
    return out;
  });
  check(dd.apply.ok && J(dd.apply.intents) === J([{ kind: 'establish', size: 'wide' }, { kind: 'talk', who: ['主人公'] }, null, null]) && dd.apply.prompt === '会話', 'applyPlan：ト書き・台詞と一緒に演出意図を1回で書ける', J(dd.apply));
  check(dd.keep.ok && J(dd.keep.p1) === J({ kind: 'establish', size: 'wide', note: '逆光' }) && J(dd.keep.p2) === J({ kind: 'talk', who: ['主人公'] }) && dd.keep.undo === 1
    && J(dd.keep.warnings) === J([['INTENT_VALUE_REJECTED', 'panels[0].intent.size', 'wide']]), 'applyPlan：渡した項目だけ変わり、選択肢に無い値は前の値を残して警告。渡さないコマはそのまま', J(dd.keep));
  check(dd.bad.code === 'BAD_INTENT_WHO' && /2コマ目/.test(dd.bad.msg) && dd.bad.same && dd.bad.undo, 'applyPlan：形の違いは全体を断る（部分適用しない・undo も積まない）', J(dd.bad));
  check(J(dd.ai.p0) === J({ kind: 'talk' }) && !dd.ai.p1 && dd.ai.untouched && dd.ai.check
    && J(dd.ai.codes) === J([['panels[0].intent.who', 'BAD_INTENT_WHO'], ['panels[0].intent.note', 'BAD_INTENT_NOTE'], ['panels[1].intent', 'BAD_INTENT']]), 'AI の案：形の違う項目は途中で切らずに外し、そのまま流し込める（元の案は書き換えない）', J(dd.ai));

  console.log('--- E. 話の束とテンプレート ---');
  const e = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const ids = state.panels.map(p => p.id);
    for (let i = 0; i < 4; i++) await KomaAPI.call('setPanel', { panelId: ids[i], prompt: 'P' + (i + 1), ...(i < 2 ? { intent: { note: 'N' + (i + 1) } } : {}) });
    await KomaAPI.call('pages', { action: 'add' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, prompt: 'Q1', intent: { kind: 'punch' } });
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    await KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 3 });
    const row = pg => state.pages[pg].panels.map(p => [p.prompt, p.intent?.note || p.intent?.kind || null]);
    out.move = row(0);
    await KomaAPI.call('pages', { action: 'moveContent', from: 5, to: 1 });   // 2ページ目のコマ1の話を1ページ目の先頭へ
    out.cross = [row(0)[0], row(1)[0]];
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    await KomaAPI.call('applyTemplate', { templateId: 'v3' });                // 中身を残す（既定）
    out.tpl = row(0);
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    out.fresh = state.panels.every(p => !('intent' in p));
    return out;
  });
  check(J(e.move) === J([['P2', 'N2'], ['P3', null], ['P1', 'N1'], ['P4', null]]), '並べ替え（moveContent）で演出意図もト書きと一緒に動く', J(e.move));
  check(J(e.cross) === J([['Q1', 'punch'], ['P4', null]]), 'ページをまたいだ並べ替えでも一緒に動く', J(e.cross));
  check(J(e.tpl.map(r => r[1])) === J(['punch', 'N2', null]) && e.tpl.length === 3, 'テンプレートを当て直しても（中身を残す既定）演出意図を引き継ぐ', J(e.tpl));
  check(e.fresh, '中身を残さないで当て直すと演出意図も無くなる');

  console.log('--- F. 保存と読み込み ---');
  const f = await page.evaluate(async (FULL) => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const plain = (await KomaAPI.call('project', { action: 'save' })).data;
    out.plainHas = plain.includes('"intent"');
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, intent: FULL });
    await KomaAPI.call('setPanel', { panelId: state.panels[2].id, intent: { angle: 'dutch' } });
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    out.saved = JSON.parse(data).pages[0].panels.map(p => p.intent || null);
    // 足して消したら、保存結果は元と1文字も変わらない（開き直すとページの項目の並びが変わるので、その前に比べる）
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, intent: null });
    await KomaAPI.call('setPanel', { panelId: state.panels[2].id, intent: { angle: null } });
    { const now = (await KomaAPI.call('project', { action: 'save' })).data; let i = 0; while (i < now.length && now[i] === plain[i]) i++;
      out.restored = now === plain; out.restoredAt = now === plain ? '' : `@${i}: ${now.slice(Math.max(0, i - 80), i + 80)} ／ ${plain.slice(Math.max(0, i - 80), i + 80)}`; }
    await KomaAPI.call('project', { action: 'clear' });
    let r = await KomaAPI.call('project', { action: 'load', data });
    out.loaded = { ok: r.ok, warnings: r.warnings || [], intents: state.panels.map(p => p.intent || null) };
    // 壊れた演出意図の入った古いファイル：読めない項目だけ空にして開く
    const doc = JSON.parse(data);
    doc.pages[0].panels[0].intent = { kind: 'react', size: 'face', who: Array.from({ length: 9 }, (_, i) => 'n' + i), note: 'あ'.repeat(201) };
    doc.pages[0].panels[1].intent = 'talk';
    doc.pages[0].panels[2].intent = { angle: 'high', mood: 'x' };
    r = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(doc) });
    out.broken = { ok: r.ok, intents: state.panels.map(p => p.intent || null), warnings: (r.warnings || []).map(w => [w.code, w.path]) };
    return out;
  }, FULL);
  check(!f.plainHas, '演出意図の無い作品の保存結果に intent は出ない');
  check(J(f.saved) === J([FULL, null, { angle: 'dutch' }, null]) && f.loaded.ok && J(f.loaded.intents) === J(f.saved) && !f.loaded.warnings.length, '作業ファイルに演出意図が残り、開くと戻る（警告なし）', J(f.loaded));
  check(f.restored, '演出意図を足して全部消すと、保存結果は足す前と同じ', f.restoredAt);
  check(f.broken.ok && J(f.broken.intents) === J([{ size: 'face' }, null, { angle: 'high' }, null]), '読めない項目だけ空にして作品は開く（9人を詰めず・201文字を切らない）', J(f.broken.intents));
  check(J(f.broken.warnings) === J([['INTENT_VALUE_DROPPED', 'pages[0].panels[0].intent.kind'], ['INTENT_VALUE_DROPPED', 'pages[0].panels[0].intent.who'], ['INTENT_VALUE_DROPPED', 'pages[0].panels[0].intent.note'],
    ['INTENT_VALUE_DROPPED', 'pages[0].panels[1].intent'], ['INTENT_VALUE_DROPPED', 'pages[0].panels[2].intent.mood']]), '開いた結果の warnings に、空にした項目が場所つきで出る', J(f.broken.warnings));

  console.log('--- H. describe ---');
  const doc = await page.evaluate(async () => (await KomaAPI.call('describe', {})).commands.find(c => c.name === 'setPanel'));
  const argDoc = String((doc && (doc.args || {}).intent) || '');
  check(Object.values(core.INTENT_CHOICES).flat().every(([v, ja, , term, def]) => argDoc.includes(`'${v}'=${ja}`) && argDoc.includes(def) && (!term || argDoc.includes(term))), 'describe：setPanel の intent の説明に、選択肢・画面の言葉・専門用語・定義が並ぶ', argDoc.slice(0, 200));
  check(errs.length === 0, 'ページのエラー・警告が無い', errs.join(' / '));
  await page.context().close();

  console.log('--- G. 古い版（1.1.0）との往復 ---');
  let old = null;
  try { old = execFileSync('git', ['show', 'd98acfb:studio.html'], { cwd: root, maxBuffer: 64 << 20 }); } catch (_) { old = null; }   // 公開用の書き出しなど、履歴の無い作業コピーでは取り出せない
  if (!old) console.log('SKIP 1.1.0 の studio.html を git から取り出せない');
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-intent-'));
    try {
      const file = path.join(tmp, 'studio-1.1.0.html'); fs.writeFileSync(file, old);
      const cur = await open(process.env.KOMA_STUDIO || path.join(root, 'studio.html'));
      await cur.evaluate(() => localStorage.clear());
      const data = await cur.evaluate(async (FULL) => {
        await KomaAPI.call('project', { action: 'clear' });
        await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
        await KomaAPI.call('setPanel', { panelId: state.panels[1].id, intent: FULL, name: '声かけ' });
        return (await KomaAPI.call('project', { action: 'save' })).data;
      }, FULL);
      const oldPage = await open(file);
      const ver = await oldPage.evaluate(() => typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?');
      const back = await oldPage.evaluate(async (data) => {
        const r = await KomaAPI.call('project', { action: 'load', data });
        await KomaAPI.call('setPanel', { panelId: state.panels[1].id, prompt: '古い版で直したト書き' });
        return { ok: r.ok, data: (await KomaAPI.call('project', { action: 'save' })).data };
      }, data);
      const again = await cur.evaluate(async (data) => {
        const r = await KomaAPI.call('project', { action: 'load', data });
        return { ok: r.ok, warnings: r.warnings || [], intent: state.panels[1].intent, prompt: state.panels[1].prompt };
      }, back.data);
      check(ver === '1.1.0' && back.ok, '1.1.0 で演出意図の入った作品を開ける', `${ver} ${J(back.ok)}`);
      check(again.ok && J(again.intent) === J(FULL) && again.prompt === '古い版で直したト書き' && !again.warnings.length, '1.1.0 で開いて直して保存し直しても、intent はそのまま残る', J(again));
      await oldPage.context().close(); await cur.context().close();
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
} finally {
  await browser.close();
}

console.log('--- H. MCP ---');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-intent-mcp-'));
  const env = { ...process.env, KOMA_SESSION: path.join(tmp, 'work.json') };
  delete env.KOMA_SERVER;
  const client = new Client({ name: 'koma-intent', version: '1.0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools/src/mcp.mjs')], env }));
    const tools = Object.fromEntries((await client.listTools()).tools.map(t => [t.name, t.inputSchema]));
    const sp = tools.setPanel?.properties?.intent;
    const fields = s => Object.keys((s?.anyOf || [s]).find(x => x && x.properties)?.properties || {});
    check(J(fields(sp)) === J(core.INTENT_FIELDS), 'MCP：setPanel に intent（5項目）がある', J(sp));
    const specPanel = tools.applySpec?.properties?.pages?.items?.properties?.panels?.items?.properties?.intent;
    const planPanel = tools.applyPlan?.properties?.panels?.items?.properties?.intent;
    check(J(fields(specPanel)) === J(core.INTENT_FIELDS) && J(fields(planPanel)) === J(core.INTENT_FIELDS), 'MCP：applySpec・applyPlan のコマにも intent がある');
    const kindDoc = (s => (s?.anyOf || [s]).find(x => x && x.properties)?.properties?.kind?.description || '')(sp);
    check(core.intentValues('kind').every(v => kindDoc.includes(v + '=')) && !((s => (s?.anyOf || [s]).find(x => x && x.properties)?.properties?.kind?.enum)(sp)), 'MCP：選択肢は説明に並べ、型では弾かない（前の値を残す扱いを KomaAPI に揃える）', kindDoc);
  } finally {
    await client.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (failures) { console.log(`\n${failures} 件失敗`); process.exit(1); }
console.log('\nすべて成功');
