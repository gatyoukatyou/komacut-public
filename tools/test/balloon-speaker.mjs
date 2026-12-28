/** 吹き出しの話し手（speaker）の試験。台詞の text には名前を書かず、話し手は吹き出しの項目に持つ（吹き出しの中には描かない）。
 * A. 命令：balloon add・set で付ける・変える・消す、形の違いは BAD_SPEAKER で何も変えない、undo 1段、state・describe に出る
 * B. 保存：話し手の無い作品は保存の結果が1バイトも変わらない（足して消しても）。保存して読み込むと残る。壊れた値は断らずに整える
 * C. 構成の案：applyPlan の lines の speaker が吹き出しに入る。命令に渡した形の違いは全体を断る。AI の案の形の違いは話し手だけ外して警告
 * D. 仕様：applySpec の balloons の speaker
 * E. 並べ替え：話（ト書き・台詞）を動かすと話し手も一緒に動く
 * F. ネーム列：吹き出しの台詞の横に話し手の欄（ナレーション・描き文字・吹き出しの無い欄には出さない）。書くと命令を通る。候補（datalist）。7言語
 * G. 書き出し：注記の Markdown に「台詞（ハル）：」。作品の画像（png）は話し手で変わらない
 * H. 古い版（1.1.0）で開いて直して保存し直しても、話し手が残る（古い studio.html は git から取り出す。取り出せなければ SKIP）
 * I. 構成 AI の指示文：4つの型に speaker の項目と決まり（絵の中の文字は除く）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/balloon-speaker.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!ok) failures++; };
const J = JSON.stringify;
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
async function open(file, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP', ...extra });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => KOMA_READY);
  return { page, errs };
}
// 白紙（1ページ・4コマ）にする
const fresh = page => page.evaluate(async () => {
  await KomaAPI.call('project', { action: 'clear' });
  while (state.pages.length > 1) await KomaAPI.call('pages', { action: 'delete', index: state.pages.length });
  await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
  undoStack.length = 0;
});

try {
  const { page, errs } = await open(studio);

  console.log('--- A. 命令 ---');
  await fresh(page);
  const a = await page.evaluate(async () => {
    const o = {}, P = state.panels;
    const add = await KomaAPI.call('balloon', { action: 'add', panelId: P[0].id, type: 'bubble', text: '進捗どう？', speaker: ' ハル ' });
    o.add = add.ok; o.added = state.objects.find(x => x.id === add.balloonId).speaker;
    const id = add.balloonId, sp = () => state.objects.find(x => x.id === id).speaker;
    o.state = (await KomaAPI.call('state', {})).balloons.find(b => b.id === id).speaker;
    o.stateD = (await KomaAPI.call('state', { detail: true })).balloons.find(b => b.id === id).speaker;
    const u0 = undoStack.length;
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: 'ミナト' }); o.set = sp(); o.undo1 = undoStack.length - u0;
    await KomaAPI.call('undo', {}); o.undone = sp();
    o.bad = [];
    for (const v of [3, 'ミ\nナト', 'あ'.repeat(41), ['ハル']]) { const u = undoStack.length; const r = await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: v, text: '変えない' }); o.bad.push([r.ok === false && r.error.code, sp(), state.objects.find(x => x.id === id).text, undoStack.length === u]); }
    const n = state.objects.length, ra = await KomaAPI.call('balloon', { action: 'add', panelId: P[1].id, type: 'bubble', text: 'x', speaker: 'a\nb' });
    o.addBad = [ra.ok === false && ra.error.code, state.objects.length === n];
    o.forty = (await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: 'あ'.repeat(40) })).ok;
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: '' }); o.clearEmpty = 'speaker' in state.objects.find(x => x.id === id);
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: 'ハル' });
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: null }); o.clearNull = 'speaker' in state.objects.find(x => x.id === id);
    const plain = await KomaAPI.call('balloon', { action: 'add', panelId: P[2].id, type: 'bubble', text: '名前なし' });
    o.plain = 'speaker' in state.objects.find(x => x.id === plain.balloonId);
    o.plainState = 'speaker' in (await KomaAPI.call('state', {})).balloons.find(b => b.id === plain.balloonId);
    const d = (await KomaAPI.call('describe', {})).commands.find(c => c.name === 'balloon');
    o.doc = d.args.speaker || '';
    o.planDoc = (await KomaAPI.call('describe', {})).commands.find(c => c.name === 'applyPlan').args.panels || '';
    return o;
  });
  check(a.add && a.added === 'ハル' && a.state === 'ハル' && a.stateD === 'ハル', 'add で話し手を付ける（前後の空白は除く）・state に出る（detail の有無とも）', J(a));
  check(a.set === 'ミナト' && a.undo1 === 1 && a.undone === 'ハル', 'set で変える・undo 1段で戻る', J(a));
  check(a.bad.every(([c, s, t, u]) => c === 'BAD_SPEAKER' && s === 'ハル' && t === '進捗どう？' && u), '形の違い（数・改行・41文字・配列）は BAD_SPEAKER で何も変えない（本文も・undo も）', J(a.bad));
  check(a.addBad[0] === 'BAD_SPEAKER' && a.addBad[1], 'add でも形の違いは断り、吹き出しを足さない', J(a.addBad));
  check(a.forty && a.clearEmpty === false && a.clearNull === false, '40文字までは受け付ける・空文字と null で消す（項目ごと無くなる）', J(a));
  check(a.plain === false && a.plainState === false, '話し手を渡さない吹き出しは項目を持たない・state にも出ない', J(a));
  check(/話し手/.test(a.doc) && /40/.test(a.doc) && /speaker/.test(a.planDoc), 'describe：balloon の speaker と applyPlan の lines の speaker', J([a.doc, a.planDoc.slice(0, 120)]));

  console.log('--- B. 保存 ---');
  await fresh(page);
  const b = await page.evaluate(async () => {
    const o = {}, P = state.panels;
    const r1 = await KomaAPI.call('balloon', { action: 'add', panelId: P[0].id, type: 'bubble', text: '一' });
    await KomaAPI.call('balloon', { action: 'add', panelId: P[1].id, type: 'rect', text: '二' });
    const plain = (await KomaAPI.call('project', { action: 'save' })).data;
    o.plainHas = plain.includes('"speaker"');
    await KomaAPI.call('balloon', { action: 'set', balloonId: r1.balloonId, speaker: 'ハル' });
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    o.saved = JSON.parse(data).pages[0].objects.map(x => x.speaker || null);
    await KomaAPI.call('balloon', { action: 'set', balloonId: r1.balloonId, speaker: null });
    { const now = (await KomaAPI.call('project', { action: 'save' })).data; o.restored = now === plain; }
    await KomaAPI.call('project', { action: 'clear' });
    let r = await KomaAPI.call('project', { action: 'load', data });
    o.loaded = [r.ok, state.objects.map(x => x.speaker || null)];
    const doc = JSON.parse(data);
    doc.pages[0].objects[0].speaker = 'ハ\nル';
    doc.pages[0].objects[1].speaker = 12;
    r = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(doc) });
    o.broken = [r.ok, state.objects.map(x => 'speaker' in x ? x.speaker : null)];
    doc.pages[0].objects[0].speaker = 'あ'.repeat(45);
    r = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(doc) });
    o.long = [r.ok, [...(state.objects[0].speaker || '')].length];
    return o;
  });
  check(!b.plainHas && b.restored, '話し手の無い作品は保存の結果に speaker が無く、足して消すと1文字も変わらない', J(b));
  check(J(b.saved) === J(['ハル', null]) && b.loaded[0] && J(b.loaded[1]) === J(['ハル', null]), '保存すると吹き出しに残り、読み込むと戻る', J([b.saved, b.loaded]));
  check(b.broken[0] && J(b.broken[1]) === J(['ハ ル', null]) && b.long[0] && b.long[1] === 40, '壊れた話し手は断らずに整える（改行は空白・数は外す・長すぎは40文字）', J([b.broken, b.long]));

  console.log('--- C. 構成の案 ---');
  await fresh(page);
  const c = await page.evaluate(async () => {
    const o = {};
    const plan = { panels: [
      { prompt: 'p1', lines: [{ kind: 'bubble', text: '進捗どう？', speaker: 'ハル' }, { kind: 'bubble', text: '8割…', speaker: 'ミナト' }] },
      { prompt: 'p2', lines: [{ kind: 'narration', text: '翌朝' }] }, { prompt: 'p3', lines: [] }, { prompt: 'p4', lines: [] }] };
    const r = await KomaAPI.call('applyPlan', { action: 'apply', template: 'v4', panels: plan.panels, keepTemplate: true });
    o.apply = r.ok; o.sp = state.objects.map(x => [x.text, 'speaker' in x ? x.speaker : null]);
    const before = JSON.stringify(state.objects.map(x => [x.text, x.speaker]));
    const bad = { panels: plan.panels.map((p, i) => i ? p : { ...p, lines: [{ kind: 'bubble', text: 'x', speaker: 'a\nb' }] }) };
    const rb = await KomaAPI.call('applyPlan', { action: 'apply', template: 'v4', panels: bad.panels, keepTemplate: true });
    o.bad = [rb.ok === false && rb.error.code, /speaker/.test(rb.error && rb.error.message || ''), JSON.stringify(state.objects.map(x => [x.text, x.speaker])) === before];
    const f = planIntentFromAI({ panels: [{ prompt: 'p', lines: [{ kind: 'bubble', text: 'ok', speaker: 'ハル' }, { kind: 'bubble', text: '残す', speaker: 'a\nb' }, { kind: 'bubble', text: '数', speaker: 7 }] }] });
    o.ai = { lines: f.plan.panels[0].lines, warn: f.warnings.map(w => [w.code, w.path]) };
    o.aiCheck = checkPlanInput(f.plan).ok;
    return o;
  });
  check(c.apply && J(c.sp) === J([['進捗どう？', 'ハル'], ['8割…', 'ミナト'], ['翌朝', null]]), 'applyPlan：lines の speaker が吹き出しに入る（無い台詞は項目を持たない）', J(c));
  check(c.bad[0] === 'BAD_PLAN' && c.bad[1] && c.bad[2], '命令に渡した話し手の形の違いは、何も変えずに全体を断る', J(c.bad));
  check(J(c.ai.lines) === J([{ kind: 'bubble', text: 'ok', speaker: 'ハル' }, { kind: 'bubble', text: '残す' }, { kind: 'bubble', text: '数' }]) && J(c.ai.warn) === J([['SPEAKER_REJECTED', 'panels[0].lines[1].speaker'], ['SPEAKER_REJECTED', 'panels[0].lines[2].speaker']]) && c.aiCheck,
    'AI の案の形の違いは、話し手だけ外して台詞は残す（警告。外したあとは検査を通る）', J(c.ai));

  console.log('--- D. 仕様（applySpec） ---');
  const d = await page.evaluate(async () => {
    const spec = { pages: [{ template: 'v4', panels: [{ prompt: 'a', balloons: [{ type: 'bubble', text: 'やあ', speaker: 'ハル' }, { type: 'bubble', text: 'うん' }] }, {}, {}, {}] }] };
    const r = await KomaAPI.call('applySpec', spec);
    const ok = [r.ok, state.objects.map(x => 'speaker' in x ? x.speaker : null)];
    const rb = await KomaAPI.call('applySpec', { pages: [{ template: 'v4', panels: [{ balloons: [{ type: 'bubble', text: 'x', speaker: 5 }] }, {}, {}, {}] }] });
    return { ok, bad: rb.ok === false && rb.error.code, still: state.objects.map(x => x.text) };
  });
  check(d.ok[0] && J(d.ok[1]) === J(['ハル', null]), 'applySpec の balloons の speaker が入る', J(d));
  check(d.bad === 'BAD_SPEAKER' && J(d.still) === J(['やあ', 'うん']), 'applySpec でも形の違いは断る（作品は変えない）', J(d));

  console.log('--- E. 並べ替え ---');
  await fresh(page);
  const e = await page.evaluate(async () => {
    const P = state.panels;
    await KomaAPI.call('balloon', { action: 'add', panelId: P[0].id, type: 'bubble', text: '一番目', speaker: 'ハル' });
    await KomaAPI.call('setPanel', { panelId: P[0].id, prompt: 'ト書き1' });
    const r = await KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 3 });
    const o = state.objects.find(x => x.text === '一番目');
    return { ok: r.ok, panel: o.panel, speaker: o.speaker, prompt: state.panels[o.panel].prompt };
  });
  check(e.ok && e.panel === 2 && e.speaker === 'ハル' && e.prompt === 'ト書き1', '話を並べ替えると、話し手も吹き出しと一緒に動く', J(e));

  console.log('--- F. ネーム列 ---');
  await fresh(page);
  await page.evaluate(async () => {
    const P = state.panels;
    await KomaAPI.call('project', { action: 'ui', names: true });
    await KomaAPI.call('balloon', { action: 'add', panelId: P[0].id, type: 'bubble', text: 'やあ', speaker: 'ハル' });
    await KomaAPI.call('balloon', { action: 'add', panelId: P[0].id, type: 'narration', text: 'その頃' });
    await KomaAPI.call('balloon', { action: 'add', panelId: P[1].id, type: 'fx', text: 'ドン' });
    await KomaAPI.call('setPanel', { panelId: P[1].id, intent: { who: ['ミナト'] } });
    undoStack.length = 0;
  });
  await page.waitForTimeout(100);
  const f1 = await page.evaluate(() => [...document.querySelectorAll('#ai-cards .aicard')].map(c => ({ spk: [...c.querySelectorAll('input.ai-spk')].map(i => i.value), lines: c.querySelectorAll('textarea.ai-line').length })));
  check(J(f1.map(x => x.spk)) === J([['ハル'], [], [], []]) && f1[0].lines === 2, '話し手の欄は吹き出しの台詞の横だけ（ナレーション・描き文字・吹き出しの無い欄には出さない）', J(f1));
  await page.click('#ai-cards .aicard[data-panel="0"] .ai-status');
  await page.fill('#ai-cards .aicard[data-panel="0"] input.ai-spk', 'ミナト');
  await page.press('#ai-cards .aicard[data-panel="0"] input.ai-spk', 'Tab');
  await page.waitForTimeout(150);
  const f2 = await page.evaluate(() => ({ sp: state.objects.find(x => x.text === 'やあ').speaker, undo: undoStack.length,
    list: [...document.querySelectorAll('#ai-spk-names option')].map(o => o.value), ph: document.querySelector('input.ai-spk').placeholder }));
  check(f2.sp === 'ミナト' && f2.undo === 1, '欄に書くと命令を通って話し手が変わる（undo 1段）', J(f2));
  check(J(f2.list.slice().sort()) === J(['ミナト']) && f2.ph === '話し手', '候補はコマの登場人物とほかの話し手（重ねない）', J(f2));
  await page.evaluate(async () => { await KomaAPI.call('undo', {}); });
  await page.waitForTimeout(100);
  const f3 = await page.evaluate(() => document.querySelector('#ai-cards input.ai-spk').value);
  check(f3 === 'ハル', 'undo すると欄の値も戻る', f3);
  const tr = await page.evaluate(() => ['en', 'zh-TW', 'ko'].map(l => { setLang(l); return document.querySelector('input.ai-spk').placeholder; }));
  await page.evaluate(() => setLang('ja'));
  check(J(tr) === J(['Speaker', '說話者', '화자']), '7言語：欄の薄い字が訳される', J(tr));

  console.log('--- G. 書き出し ---');
  const g = await page.evaluate(async () => {
    const dec = r => new TextDecoder().decode(Uint8Array.from(atob(r.dataUrl.slice(r.dataUrl.indexOf(',') + 1)), ch => ch.charCodeAt(0)));
    const md = dec(await KomaAPI.call('export', { what: 'notesmd', inline: true }));
    setLang('en'); const en = dec(await KomaAPI.call('export', { what: 'notesmd', inline: true })); setLang('ja');
    const id = state.objects.find(x => x.text === 'やあ').id;
    const png1 = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    await KomaAPI.call('balloon', { action: 'set', balloonId: id, speaker: null });
    const png0 = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    return { md, en, same: png1 === png0 };
  });
  check(g.md.includes('- 台詞（ハル）：やあ') && g.md.includes('- 台詞：その頃'), '注記の Markdown：話し手のある台詞は「台詞（ハル）：」', g.md.slice(0, 300));
  check(g.en.includes('- Dialogue (ハル): やあ'), '英語の画面では「Dialogue (ハル):」', g.en.slice(0, 300));
  check(g.same, '作品の画像（png）は話し手の有無で1バイトも変わらない（吹き出しの中に描かない）');

  console.log('--- I. 構成 AI の指示文 ---');
  const i = await page.evaluate(() => {
    const o = [];
    for (const l of ['ja', 'en']) for (const keep of [true, false]) { setLang(l); AI.cfg.keepTpl = keep; o.push(planSystemPrompt()); }
    for (const l of ['ja', 'en']) { setLang(l); o.push(planSystemPrompt({ tpl: state.tpl, n: 4 })); }
    AI.cfg.keepTpl = true; setLang('ja');
    return { all: o.map(s => /"speaker": "</.test(s) && /speaker/.test(s)), ja: PLAN_LINE_RULE.ja, en: PLAN_LINE_RULE.en };
  });
  check(i.all.every(Boolean), '4つの型（とシナリオのページの組み立て）の JSON に speaker の項目', J(i.all));
  check(/speaker に書く/.test(i.ja) && /絵の中に出る文字/.test(i.ja) && /ローマ字にしない/.test(i.ja) && /"speaker"/.test(i.en) && /inside the picture/.test(i.en) && /do not romanize/.test(i.en),
    '決まり：話し手は speaker に・名前はあらすじと同じ書き方・絵の中の文字（スマホの画面など）は除く', J(i));
  check(errs.length === 0, 'ページのエラーが無い', errs.join(' / '));
  await page.context().close();

  console.log('--- H. 古い版（1.1.0）との往復 ---');
  let old = null;
  try { old = execFileSync('git', ['show', 'd98acfb:studio.html'], { cwd: root, maxBuffer: 64 << 20 }); } catch (_) { old = null; }   // 履歴の無い作業コピーでは取り出せない
  if (!old) console.log('SKIP 1.1.0 の studio.html を git から取り出せない');
  else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-speaker-'));
    try {
      const file = path.join(tmp, 'studio-1.1.0.html'); fs.writeFileSync(file, old);
      const cur = await open(studio);
      await cur.page.evaluate(() => localStorage.clear());
      const data = await cur.page.evaluate(async () => {
        await KomaAPI.call('project', { action: 'clear' });
        await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
        await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[1].id, type: 'bubble', text: '進捗どう？', speaker: 'ハル' });
        return (await KomaAPI.call('project', { action: 'save' })).data;
      });
      const oldP = await open(file);
      const ver = await oldP.page.evaluate(() => typeof APP_VERSION !== 'undefined' ? APP_VERSION : '?');
      const back = await oldP.page.evaluate(async data => {
        const r = await KomaAPI.call('project', { action: 'load', data });
        const id = state.objects[0].id;
        await KomaAPI.call('balloon', { action: 'set', balloonId: id, text: '古い版で直した台詞', x: 120, size: 30 });
        return { ok: r.ok, data: (await KomaAPI.call('project', { action: 'save' })).data };
      }, data);
      const again = await cur.page.evaluate(async data => {
        const r = await KomaAPI.call('project', { action: 'load', data });
        return { ok: r.ok, speaker: state.objects[0].speaker, text: state.objects[0].text };
      }, back.data);
      check(ver === '1.1.0' && back.ok, '1.1.0 で話し手の入った作品を開ける', `${ver} ${J(back.ok)}`);
      check(again.ok && again.speaker === 'ハル' && again.text === '古い版で直した台詞', '1.1.0 で開いて吹き出しを直して保存し直しても、話し手は残る', J(again));
      await oldP.page.context().close(); await cur.page.context().close();
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
} finally {
  await browser.close();
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
