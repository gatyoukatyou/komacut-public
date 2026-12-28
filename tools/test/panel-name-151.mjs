/** コマの名前（#151）の試験。
 * A. core：名前の整え方・検査・仕様の検証・コマ割りのみの座標 JSON
 * B. API：setPanel で付ける・消す・不正な値は断る（何も変えず undo も積まない）・undo／redo
 * C. 仕様：state format:"spec" に出る（名前があるコマだけ）・applySpec で入る／無ければ消える
 * D. 保存：作業ファイルに残る。名前が壊れた旧ファイルも断らずに整えて開く
 * E. 表示：紙面の目印・コマ割りのみの PNG・選択中の案内（HTML を実行しない）・「〜の中に収める」・レイヤー一覧・
 *    ページの層の一覧・形の編集の札・AI のネーム一覧。話を入れ替えると名前も一緒に動く。テンプレートを当て直しても名前は残る
 * F. 入力欄：選んだコマの名前と「コマ N」の案内を出す。確定で1段だけ undo を積み、変わらなければ積まない。英語の画面
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/panel-name-151.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const { normalizePanelName: norm, panelNameProblem: prob, PANEL_NAME_MAX: MAX } = core;
  check(MAX === 40, '名前は40文字まで', String(MAX));
  check(norm('  導入  ') === '導入' && norm('a\nb\tc') === 'a b c' && norm(12) === '' && norm(null) === '', '整え方：前後の空白を除き、改行・制御文字は空白、文字列でなければ空');
  const emoji = '😀'.repeat(MAX + 5);
  check([...norm(emoji)].length === MAX && norm('あ'.repeat(MAX + 1)) === 'あ'.repeat(MAX), '整え方：上限の文字数で切る（絵文字も1文字と数える）');
  check(prob(undefined) === null && prob(null) === null && prob('') === null && prob('😀'.repeat(MAX)) === null && prob('  ' + 'あ'.repeat(MAX) + '  ') === null, '検査：省略・null・空・上限ちょうどは受け付ける');
  check(/文字列/.test(prob(3)) && /改行/.test(prob('a\nb')) && /40文字/.test(prob('あ'.repeat(MAX + 1))), '検査：文字列でない・改行・長すぎは断る', [prob(3), prob('a\nb'), prob('あ'.repeat(MAX + 1))].join(' / '));
  const spec = { page: { shape: 'v' }, pages: [{ template: 'v4', panels: [{ name: 'あ'.repeat(MAX + 1) }, {}, {}, {}] }] };
  check(core.validateSpec(spec).some(p => p.code === 'BAD_PANEL_NAME'), '仕様の検証：長すぎる名前は BAD_PANEL_NAME');
  const j = JSON.parse(core.layoutPlanJson([{ id: 'p1', poly: [[0, 0], [1, 0], [1, 1]], name: ' 導入 ' }, { id: 'p2', poly: [[0, 0], [1, 0], [1, 1]] }], { shape: 'v', W: 1, H: 1 }));
  check(j.panels[0].name === '導入' && !('name' in j.panels[1]) && j.panels[0].no === 1 && j.panels[1].no === 2, 'コマ割りのみの座標 JSON：名前があるコマだけ name（番号 no はそのまま）', JSON.stringify(j.panels.map(p => [p.no, p.name])));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));

  console.log('--- B. API ---');
  const b = await page.evaluate(async () => {
    const out = {};
    const st0 = await KomaAPI.call('state', {});
    const id = st0.panels[0].id;
    out.default = st0.panels[0].name;
    const r = await KomaAPI.call('setPanel', { panelId: id, name: '  導入  ' });
    out.set = { ok: r.ok, name: r.name, state: (await KomaAPI.call('state', {})).panels[0].name, raw: state.panels[0].name };
    const depth = undoStack.length;
    const bad = await Promise.all([3, 'a\nb', 'あ'.repeat(41)].map(v => KomaAPI.call('setPanel', { panelId: id, name: v })));
    out.bad = { codes: bad.map(x => x.error && x.error.code), same: state.panels[0].name, depth: undoStack.length === depth };
    await KomaAPI.call('setPanel', { panelId: id, name: 'オチ' });
    await KomaAPI.call('undo', {});
    out.undo = state.panels[0].name;
    await KomaAPI.call('undo', { redo: true });
    out.redo = state.panels[0].name;
    await KomaAPI.call('setPanel', { panelId: id, name: null });
    out.cleared = { has: 'name' in state.panels[0], state: (await KomaAPI.call('state', {})).panels[0].name };
    await KomaAPI.call('setPanel', { panelId: id, name: '導入' });
    await KomaAPI.call('setPanel', { panelId: id, name: '' });
    out.clearedEmpty = 'name' in state.panels[0];
    return out;
  });
  check(b.default === '', '名前が無いコマは state の name が空', JSON.stringify(b.default));
  check(b.set.ok && b.set.name === '導入' && b.set.state === '導入' && b.set.raw === '導入', 'setPanel で名前を付ける（前後の空白は除く）', JSON.stringify(b.set));
  check(b.bad.codes.every(c => c === 'BAD_PANEL_NAME') && b.bad.same === '導入' && b.bad.depth, '不正な名前は BAD_PANEL_NAME で断り、何も変えず undo も積まない', JSON.stringify(b.bad));
  check(b.undo === '導入' && b.redo === 'オチ', 'undo で前の名前に戻り、進めるで戻る', JSON.stringify([b.undo, b.redo]));
  check(!b.cleared.has && b.cleared.state === '' && !b.clearedEmpty, 'null・空文字で名前を消す（項目ごと外れる）', JSON.stringify(b.cleared));

  console.log('--- C. 仕様 ---');
  const c = await page.evaluate(async () => {
    const out = {};
    const id0 = state.panels[0].id, id1 = state.panels[1].id;
    await KomaAPI.call('setPanel', { panelId: id1, name: 'オチ' });
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    out.spec = spec.pages[0].panels.map(p => ('name' in p) ? p.name : null);
    spec.pages[0].panels[0].name = '導入';
    delete spec.pages[0].panels[1].name;
    const r = await KomaAPI.call('applySpec', spec);
    out.applied = { ok: r.ok, names: state.panels.map(p => p.name || null), ids: [state.panels[0].id === id0, state.panels[1].id === id1] };
    const bad = JSON.parse(JSON.stringify(spec)); bad.pages[0].panels[2].name = 'x\ny';
    const before = JSON.stringify(state.panels.map(p => p.name || null));
    const rb = await KomaAPI.call('applySpec', bad);
    out.bad = { code: rb.error && rb.error.code, same: JSON.stringify(state.panels.map(p => p.name || null)) === before };
    return out;
  });
  check(JSON.stringify(c.spec) === JSON.stringify([null, 'オチ', null, null]), 'spec には名前があるコマだけ name が出る', JSON.stringify(c.spec));
  check(c.applied.ok && c.applied.names[0] === '導入' && c.applied.names[1] === null && c.applied.ids.every(Boolean), 'applySpec：name があれば入り、無ければ消える（宣言的）', JSON.stringify(c.applied));
  check(c.bad.code === 'BAD_PANEL_NAME' && c.bad.same, 'applySpec：不正な名前は断り、作品は変わらない', JSON.stringify(c.bad));

  console.log('--- D. 保存 ---');
  const d = await page.evaluate(async () => {
    const out = {};
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    out.saved = JSON.parse(data).pages[0].panels.map(p => p.name || null);
    await KomaAPI.call('project', { action: 'clear' });
    const r = await KomaAPI.call('project', { action: 'load', data });
    out.loaded = { ok: r.ok, names: state.panels.map(p => p.name || null) };
    const doc = JSON.parse(data);
    doc.pages[0].panels[0].name = 42;
    doc.pages[0].panels[1].name = '  改行\nあり  ';
    doc.pages[0].panels[2].name = 'あ'.repeat(60);
    const r2 = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(doc) });
    out.repaired = { ok: r2.ok, names: state.panels.map(p => p.name === undefined ? null : p.name) };
    return out;
  });
  check(d.saved[0] === '導入' && d.loaded.ok && d.loaded.names[0] === '導入', '作業ファイルに名前が残り、開くと戻る', JSON.stringify(d));
  check(d.repaired.ok && d.repaired.names[0] === null && d.repaired.names[1] === '改行 あり' && d.repaired.names[2] === 'あ'.repeat(40),
    '名前が壊れた作業ファイルも断らずに開き、名前を整える（型違いは外す・改行は空白・長すぎは切る）', JSON.stringify(d.repaired));

  console.log('--- E. 表示 ---');
  const e = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });   // 名前は中身と一緒に残るので、残さずに当て直す
    const ids = state.panels.map(p => p.id);
    await KomaAPI.call('setPanel', { panelId: ids[0], name: '<img src=x onerror="window.__xss=1">' });
    await KomaAPI.call('setPanel', { panelId: ids[1], name: 'オチ' });
    // 紙面に描く文字を拾う
    const texts = [];
    const orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (s, ...rest) { texts.push(String(s)); return orig.call(this, s, ...rest); };
    try {
      render();
      out.canvas = texts.slice();
      texts.length = 0;
      const c = offscreen(); renderLayoutOnly(c.getContext('2d'));
      out.plan = texts.slice();
    } finally { CanvasRenderingContext2D.prototype.fillText = orig; }
    // 選択中の案内・レイヤー一覧・「〜の中に収める」
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    out.sel = { html: document.getElementById('sel-info').innerHTML, img: !!document.querySelector('#sel-info img'), xss: !!window.__xss };
    out.layersFor = document.getElementById('layers-for').textContent;
    state.sel = { kind: 'panel', i: 1 }; syncInspector(); render();
    out.status = [document.getElementById('sb-left').textContent];
    state.sel = { kind: 'panel', i: 2 }; syncInspector(); render();
    out.status.push(document.getElementById('sb-left').textContent);
    const b = await KomaAPI.call('balloon', { action: 'add', panelId: ids[1], type: 'bubble', text: 'A' });
    state.sel = { kind: 'obj', i: state.objects.findIndex(o => o.id === b.balloonId) }; syncInspector();
    out.clip = [...document.querySelectorAll('#o-clip option')].map(o => o.textContent).filter(s => /収める/.test(s)).slice(0, 4);
    // 形の編集の札
    enterFrameEdit(1); render();
    syncFrameUI();
    out.frame = { aux: document.getElementById('pal-shape-aux').textContent, hud: (document.getElementById('hud-num') || {}).textContent || '' };
    exitFrameEditSilent();
    syncPageLayersUI();
    out.pageLayers = [...document.querySelectorAll('#page-layers-list > div')].map(r => r.textContent);
    // AI のネーム一覧：名前を出し、話の入れ替えで名前も動く
    await KomaAPI.call('project', { action: 'ui', mode: 'ai' });
    out.cards = [...document.querySelectorAll('#ai-cards .aicard')].map(c => (c.querySelector('.ai-pname') || {}).textContent || '');
    await KomaAPI.call('pages', { action: 'moveContent', from: 2, to: 4 });
    out.moved = state.panels.map(p => p.name || '');
    out.cardsAfter = [...document.querySelectorAll('#ai-cards .aicard')].map(c => (c.querySelector('.ai-pname') || {}).textContent || '');
    await KomaAPI.call('project', { action: 'ui', mode: 'hand' });
    // テンプレートを当て直しても（中身を残す既定）名前は中身と一緒に残る。中身を残さなければ消える
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    out.tplKeep = state.panels.map(p => p.name || '');
    await KomaAPI.call('applyTemplate', { templateId: 'v3' });
    out.tplFewer = state.panels.map(p => p.name || '');
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    out.tplFresh = state.panels.every(p => !('name' in p));
    return out;
  });
  const xname = '<img src=x onerror="window.__xss=1">';
  check(e.canvas.includes(xname) && e.canvas.includes('オチ') && e.canvas.includes('コマ 3'), '紙面の目印：名前があれば名前、無ければ「コマ N」', JSON.stringify(e.canvas.filter(s => /コマ|オチ|img/.test(s))));
  check(e.plan.includes('オチ') && e.plan.includes('コマ 3') && e.plan.includes('コマ 4'), 'コマ割りのみの PNG：名前があれば名前、無ければ「コマ N」', JSON.stringify(e.plan));
  check(!e.sel.img && !e.sel.xss && e.sel.html.includes('&lt;img'), '選択中の案内：名前の HTML は実行しない（文字として出す）', e.sel.html.slice(0, 80));
  check(e.layersFor === xname, 'レイヤー一覧の見出しは名前', e.layersFor);
  check(/^オチ \d+×\d+px/.test(e.status[0]) && /^コマ3 \d+×\d+px/.test(e.status[1]), '状態バー：名前があれば名前（無ければ今までどおり「コマN」）', JSON.stringify(e.status));
  check(e.clip.some(s => s === '「オチ」の中に収める') && e.clip.some(s => s === 'コマ 3 の中に収める'), '「〜の中に収める」：名前があれば名前', JSON.stringify(e.clip));
  check(e.frame.aux === 'オチ' && /^オチ \d+×\d+px$/.test(e.frame.hud), '形の編集：パレットの見出しと寸法の札も名前', JSON.stringify(e.frame));
  check(e.pageLayers.some(s => s.startsWith('オチ（コマ）')) && e.pageLayers.some(s => s.startsWith('コマ 3（コマ）')), 'ページの層の一覧：名前があれば名前', JSON.stringify(e.pageLayers));
  check(e.cards[0] === xname && e.cards[1] === 'オチ' && e.cards[2] === '', 'AI のネーム一覧：番号の横に名前（無ければ出さない）', JSON.stringify(e.cards));
  check(JSON.stringify(e.tplKeep) === JSON.stringify(e.moved) && JSON.stringify(e.tplFewer) === JSON.stringify(e.moved.slice(0, 3)) && e.tplFresh,
    'テンプレートを当て直しても名前は中身と一緒に残る（中身を残さなければ消える）', JSON.stringify([e.moved, e.tplKeep, e.tplFewer, e.tplFresh]));
  check(JSON.stringify(e.moved) === JSON.stringify([xname, '', '', 'オチ']) && e.cardsAfter[3] === 'オチ', '話を入れ替えると、名前も話と一緒に動く', JSON.stringify(e.moved));

  console.log('--- F. 入力欄 ---');
  const f1 = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });   // 名前は中身と一緒に残るので、残さずに当て直す
    await KomaAPI.call('setPanel', { panelId: state.panels[1].id, name: 'オチ' });
    state.sel = { kind: 'panel', i: 1 }; syncInspector(); render();
    openPalette('pal-adjust');
    const inp = document.getElementById('panel-name');
    const r = { value: inp.value, ph: inp.placeholder, max: inp.maxLength };
    state.sel = { kind: 'panel', i: 2 }; syncInspector(); render();
    r.value2 = inp.value; r.ph2 = inp.placeholder;
    r.depth = undoStack.length;
    return r;
  });
  check(f1.value === 'オチ' && f1.ph === 'コマ 2' && f1.value2 === '' && f1.ph2 === 'コマ 3' && f1.max === 40, '選んだコマの名前と、空欄の案内「コマ N」を出す', JSON.stringify(f1));
  await page.click('#panel-name');
  await page.keyboard.type('主人公のアップ');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => state.panels[2].name === '主人公のアップ', null, { timeout: 3000 }).catch(() => {});
  const f2 = await page.evaluate(d0 => ({ name: state.panels[2].name, steps: undoStack.length - d0, focus: document.activeElement && document.activeElement.id }), f1.depth);
  check(f2.name === '主人公のアップ' && f2.steps === 1 && f2.focus !== 'panel-name', '入力して Enter で確定し、undo を1段だけ積む', JSON.stringify(f2));
  const f3 = await page.evaluate(async () => {
    const d0 = undoStack.length;
    const inp = document.getElementById('panel-name');
    inp.value = '  主人公のアップ '; inp.dispatchEvent(new Event('change'));
    await new Promise(r => setTimeout(r, 50));
    return { steps: undoStack.length - d0, value: inp.value };
  });
  check(f3.steps === 0 && f3.value === '主人公のアップ', '変わっていなければ undo を積まない', JSON.stringify(f3));
  const f4 = await page.evaluate(async () => {
    setLang('en');
    state.sel = { kind: 'panel', i: 1 }; syncInspector(); render();
    const lab = document.querySelector('label[for="panel-name"]').textContent;
    const ph = document.getElementById('panel-name').placeholder;
    const sel = document.getElementById('sel-info').textContent;
    setLang('ja');
    return { lab, ph, sel };
  });
  check(f4.lab === 'Panel name' && f4.ph === 'Panel 2' && /オチ selected/.test(f4.sel), '英語の画面：欄の名前・案内・選択中の表示', JSON.stringify(f4));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
