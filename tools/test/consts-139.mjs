/** 数字の直書き・重複の整理（#139 の 4）の回帰試験。値の正本（core）と、それを読む各所が食い違わないことを見る。
 * A. core の RANGES：範囲と既定値が筋の通った形で、clampRange・inRange が省略や文字列を正しく扱う。既存の定数名は RANGES と同じ値
 * B. 画面のスライダーの範囲と初めの値は RANGES から入り、HTML には書いていない
 * C. 人形パレットのボタン・線種の選択肢は core の表から作る
 * D. MCP の引数スキーマの選択肢と範囲は core と同じ（MCP を実際に起動して listTools で確かめる）
 * E. 中継の許可ホストは、画面の提供元の表の接続先と同じ
 * F. 吹き出しの形：塗りと線種の外形が同じ数値の表（BALLOON_SHAPE）から作られる
 * G. 吹き出しの既定値：手で足す・applySpec は既定（字数9）、AI の構成は PLAN_BALLOON_COLS（12）。applySpec もしっぽの範囲を見る
 * H. 画像層の値の丸め：省略した項目は既定値に、範囲外は端に丸める
 * I. 生の色：HTML の style に色を直書きしない（手描きの色見本を除く）。新しいトークンは昼夜の両方で宣言する
 * J. PDF の上限・undo の段数などの名前付きの定数
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/consts-139.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as core from '../../src/core.mjs';
import { AI_HOSTS } from '../src/server.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const { RANGES, clampRange, inRange } = core;
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const tpl = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');

console.log('--- A. core の RANGES ---');
{
  const bad = Object.entries(RANGES).filter(([, r]) => !(r.min < r.max) || (r.def != null && (r.def < r.min || r.def > r.max)));
  check(bad.length === 0, 'どの範囲も min < max で、既定値は範囲の中', JSON.stringify(bad));
  check(clampRange('imageScale', null) === 100 && clampRange('imageScale', undefined) === 100 && clampRange('imageScale', '') === 100,
    '省略（null・undefined・空文字）は既定値（以前の Number(null)=0 で最小値に落ちる誤りを防ぐ）');
  check(clampRange('imageScale', '150') === 150 && clampRange('imageScale', 'abc') === 100, '数字の文字列は数として読み、数でなければ既定値');
  check(clampRange('imageScale', 5) === 20 && clampRange('imageScale', 9999) === 2000 && clampRange('imageRot', -90) === -45, '範囲外は端に丸める');
  check(inRange('balloonCols', 9, true) && !inRange('balloonCols', 9.5, true) && !inRange('balloonLh', 99) && !inRange('balloonLh', '145'), 'inRange は数値・整数・範囲を見る');
  check(core.IMAGE_SCALE_MIN === RANGES.imageScale.min && core.IMAGE_SCALE_MAX === RANGES.imageScale.max
    && core.MIN_TITLE_SIZE === RANGES.titleSize.min && core.MAX_TITLE_SIZE === RANGES.titleSize.max
    && core.DEFAULT_TITLE_SIZE === RANGES.titleSize.def && core.DEFAULT_AUTHOR_SIZE === RANGES.authorSize.def
    && core.FIG_SCALE_MIN === RANGES.figScale.min && core.FIG_SCALE_MAX === RANGES.figScale.max
    && core.PAINT_WIDTH_MIN === RANGES.paintWidth.min && core.PAINT_WIDTH_MAX === RANGES.paintWidth.max,
    '既存の定数名（IMAGE_SCALE_MIN など）は RANGES と同じ値');
  check(core.BALLOON_DEFAULTS.lh === RANGES.balloonLh.def && core.BALLOON_DEFAULTS.cols === RANGES.balloonCols.def && core.BALLOON_DEFAULTS.tail === RANGES.balloonTail.def,
    '吹き出しの既定値は RANGES の既定値と同じ');
  check(core.clampAuthorSize(10) === RANGES.authorSize.min && core.clampAuthorSize('x') === RANGES.authorSize.def, '作者名の大きさは作者名の範囲で丸める');
  let pdfErr = null; try { core.makeRasterPdf([]); } catch (e) { pdfErr = e; }
  check(pdfErr && pdfErr.code === 'BAD_PDF_PAGES' && pdfErr.message === 'BAD_PDF_PAGES', 'PDF の上限の例外に code が付く（文言は以前のまま）');
  check(core.PDF_MAX_PAGES === 200 && core.PDF_MAX_DIM === 16384 && core.PDF_MAX_PIXELS === 40000000, 'PDF の上限は名前付きの定数');
  check(core.CUTOUT.keyTol === 40 && core.CUTOUT.uniformMin === 0.8 && core.CUTOUT.edgeLeftMax === 0.08, '背景を抜くしきい値は名前付きの定数（値は以前のまま）');
}

console.log('--- B. スライダーは RANGES から ---');
const SLIDERS = {};
{
  const m = tpl.match(/const SLIDER_RANGES = \{([\s\S]*?)\};/);
  check(!!m, '（準備）SLIDER_RANGES がある');
  for (const [, id, key] of m[1].matchAll(/'([\w-]+)':'(\w+)'/g)) SLIDERS[id] = key;
  const leftovers = Object.keys(SLIDERS).filter(id => new RegExp(`<input type="range" id="${id}"[^>]*\\s(min|max|value)=`).test(tpl));
  check(Object.keys(SLIDERS).length >= 30 && leftovers.length === 0, 'HTML のスライダーに min・max・value を書いていない', leftovers.join(','));
  const unmapped = [...tpl.matchAll(/<input type="range" id="([\w-]+)"/g)].map(x => x[1]).filter(id => !SLIDERS[id]);
  check(unmapped.length === 0, 'id の付いたスライダーは全部 RANGES に結び付いている', unmapped.join(','));
  check(Object.values(SLIDERS).every(k => RANGES[k]), 'SLIDER_RANGES の名前は RANGES にある');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const STUDIO = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));
  return { ctx, page, errs };
}

try {
  {
    const { ctx, page, errs } = await open();
    const r = await page.evaluate(sliders => Object.entries(sliders).map(([id, key]) => {
      const el = document.getElementById(id), R = RANGES[key], k = R.ui || 1;
      // 目盛りを対数にしたスライダー（#164 の 3。文字サイズ）は、つまみが 0〜LOG_STEPS、数字の欄が RANGES の範囲
      if (LOG_SLIDERS[id]) { const num = el.closest('.row').querySelector('.ninp');
        return { id, ok: +el.min === 0 && +el.max === LOG_STEPS && +num.min === R.min && +num.max === R.max, min: el.min, max: el.max }; }
      return { id, ok: +el.min === R.min * k && +el.max === R.max * k, min: el.min, max: el.max };
    }), SLIDERS);
    check(r.every(x => x.ok), 'スライダーの min・max は RANGES（倍率 ui 込み）', JSON.stringify(r.filter(x => !x.ok)));
    const init = await page.evaluate(() => ({ gutter: document.getElementById('g-gutter').value, speed: document.getElementById('p-speed').value, erase: document.getElementById('erase-width').value, state: [state.gutter, state.margin, state.stroke, state.radius] }));
    check(init.gutter === String(RANGES.gutter.def) && init.speed === String(RANGES.imageSpeed.def * 100) && init.erase === String(RANGES.eraseWidth.def)
      && same(init.state, [RANGES.gutter.def, RANGES.margin.def, RANGES.stroke.def, RANGES.radius.def]), '初めの値と作品の既定の体裁も RANGES', JSON.stringify(init));

    console.log('--- C. 選択肢は core の表から ---');
    const c = await page.evaluate(() => {
      const q = (sel, attr) => [...document.querySelectorAll(sel)].map(e => [e.getAttribute(attr), e.textContent]);
      return { groups: q('#fig-groups button', 'data-fig-group'), bodies: q('#fig-bodies [data-fig-body]', 'data-fig-body'), dressed: q('#fig-dressed [data-fig-body]', 'data-fig-body'), edit: q('#figedit-bodies button', 'data-figedit-body').map(r => r[0]), modes: q('#fig-modes [data-fig-mode]', 'data-fig-mode'),
        marks: q('#fig-marks button', 'data-fig-v'), props: q('#fig-props button', 'data-fig-v'), parts: q('#fig-parts button', 'data-fig-v'),
        oline: q('#o-linestyle button', 'data-oline'), frame: q('#g-framestyle option', 'value'),
        panelFrame: q('#panel-frame option', 'value').filter(r => r[0]), mirror: !!document.getElementById('fig-mirror') };
    });
    check(same(c.groups, core.FIG_GROUPS) && same(c.marks, core.FIG_MARKS) && same(c.props, core.FIG_PROPS) && same(c.parts, core.FIG_PARTS), '人形の棚・漫符・持ち物・外す部位は core の表どおり');
    check(same(c.bodies.map(r => r[0]), core.FIG3D_BODIES) && same(c.dressed, Object.entries(core.FIG3D_PACK).map(([k, v]) => [k, v.label])) && same(c.edit, core.FIG3D_MODELS) && same(c.modes, core.FIG_MODES) && c.mirror, '人形と表示のボタンも core の表から（左右反転は残る）', JSON.stringify([c.bodies, c.modes]));
    const ls = core.LINE_STYLES.map(k => [k, core.LINE_STYLE_LABEL[k]]);
    check(same(c.oline, ls), '吹き出しの線種の選択肢は LINE_STYLES・LINE_STYLE_LABEL どおり');
    // コマ枠は吹き出しと別の一覧（1.1.0）。選択肢は「表示名（用途）」
    const fs = core.FRAME_STYLES.map(k => [k, `${core.FRAME_STYLE_LABEL[k]}（${core.FRAME_STYLE_USE[k]}）`]);
    check(same(c.frame, fs) && same(c.panelFrame, fs), '枠の種類の選択肢（作品の既定・コマごと）は FRAME_STYLES・表示名・用途どおり', JSON.stringify(c.frame));
    for (const [box, k] of [['fig-groups', 'data-fig-group'], ['fig-marks', 'data-fig-v']])
      check(!new RegExp(`id="${box}">\\s*<button`).test(tpl), `HTML の #${box} にボタンを手で並べていない`);

    console.log('--- E. 中継の許可ホスト ---');
    const hosts = await page.evaluate(() => [...new Set([...Object.values(TEXT_PROVIDERS), ...Object.values(IMAGE_PROVIDERS)].filter(d => d.base).map(d => new URL(d.base).host))].sort());
    check(same([...AI_HOSTS].sort(), hosts), '中継の許可ホストは画面の提供元の接続先と同じ', JSON.stringify({ relay: [...AI_HOSTS].sort(), ui: hosts }));

    console.log('--- F. 吹き出しの形は1つの表から ---');
    const f = await page.evaluate(() => {
      const o = { id: 'o-t', type: 'bubble', x: 100, y: 100, w: 240, h: 180, tail: 215, size: 34, lh: 145, cols: 9, text: '', lineStyle: 'hand' };
      const outlineTip = () => balloonOutline(o)[0][0];   // 輪郭は本体としっぽの1本の折れ線で、しっぽの先から始まる
      const before = outlineTip(), tailTip = balloonTail(o, BALLOON_SHAPE.bubbleTip, 1).tip;
      const draw = () => { const c = document.createElement('canvas'); c.width = 600; c.height = 600; drawBalloon(c.getContext('2d'), { ...o, lineStyle: 'straight' }); return c.toDataURL(); };
      const px0 = draw();
      const keep = BALLOON_SHAPE.bubbleTip; BALLOON_SHAPE.bubbleTip = 2.2;
      const after = outlineTip(), px1 = draw();
      BALLOON_SHAPE.bubbleTip = keep;
      const flash = { ...o, type: 'flash' };
      return { same: JSON.stringify(before) === JSON.stringify(tailTip), movedOutline: JSON.stringify(after) !== JSON.stringify(before), movedFill: px0 !== px1,
        flash: JSON.stringify(balloonOutline(flash)[0].slice(0, -1)) === JSON.stringify(flashPoints(flash)) };
    });
    check(f.same && f.flash, '線種の外形は balloonTail・flashPoints と同じ点を使う', JSON.stringify(f));
    check(f.movedOutline && f.movedFill, '表の数値を変えると、外形と塗りの両方が変わる（二重に持っていない）', JSON.stringify(f));

    console.log('--- G. 吹き出しの既定値 ---');
    const g = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', {});
      const add = await KomaAPI.call('balloon', { action: 'add', panelId: st.panels[0].id, type: 'bubble', text: 'A' });
      const a = state.objects.find(o => o.id === add.balloonId);
      const spec = { page: { shape: 'v' }, pages: [{ template: 'v4', panels: [{ balloons: [{ type: 'bubble', text: 'B' }] }, {}, {}, {}] }] };
      const r = await KomaAPI.call('applySpec', spec);
      const b = state.objects.find(o => o.text === 'B');
      await KomaAPI.call('applyPlan', { panels: [{ prompt: 'p', lines: [{ kind: 'bubble', text: 'C' }] }] });
      const c = state.objects.find(o => o.text === 'C');
      const badTail = await KomaAPI.call('applySpec', { page: { shape: 'v' }, pages: [{ template: 'v4', panels: [{ balloons: [{ type: 'bubble', text: 'D', tail: 400 }] }, {}, {}, {}] }] });
      const pick = o => o && { lh: o.lh, cols: o.cols, tail: o.tail, color: o.color, lineStyle: o.lineStyle, font: o.font, autoFit: o.autoFit };
      return { a: pick(a), applied: r.ok, b: pick(b), c: pick(c), badTail: badTail.ok === false && badTail.error.code };
    });
    const d = core.BALLOON_DEFAULTS;
    const want = { lh: d.lh, cols: d.cols, tail: d.tail, color: d.color, lineStyle: d.lineStyle, font: d.font, autoFit: d.autoFit };
    check(same(g.a, want), '手で足した吹き出しは BALLOON_DEFAULTS', JSON.stringify(g.a));
    check(g.applied && same(g.b, want), 'applySpec で字数を省くと既定（9。説明どおり）', JSON.stringify(g.b));
    check(same(g.c, { ...want, cols: core.PLAN_BALLOON_COLS }), 'AI の構成は PLAN_BALLOON_COLS（12）', JSON.stringify(g.c));
    check(g.badTail === 'BAD_BALLOON_NUMBER', 'applySpec もしっぽの角度の範囲外を断る（balloon set と同じ）', String(g.badTail));

    console.log('--- H. 画像層の値の丸め ---');
    const h = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 6; c.height = 6; c.getContext('2d').fillRect(0, 0, 6, 6);
      const src = c.toDataURL('image/png');
      const st = await KomaAPI.call('state', {});
      await KomaAPI.call('setPanel', { panelId: st.panels[1].id, layers: [{ kind: 'image', src }] });   // 項目を渡さない＝省略
      const L1 = state.panels[1].layers.find(x => x.kind === 'image');
      await KomaAPI.call('setPanel', { panelId: st.panels[2].id, layers: [{ kind: 'image', src, scale: 9999, opacity: -5, speed: 10, rot: 90 }] });
      const L2 = state.panels[2].layers.find(x => x.kind === 'image');
      return { omitted: [L1.scale, L1.opacity, L1.speed, L1.rot], over: [L2.scale, L2.opacity, L2.speed, L2.rot] };
    });
    check(same(h.omitted, [RANGES.imageScale.def, RANGES.opacity.def, RANGES.imageSpeed.def, RANGES.imageRot.def]), '省略した項目は既定値', JSON.stringify(h.omitted));
    check(same(h.over, [RANGES.imageScale.max, RANGES.opacity.min, RANGES.imageSpeed.max, RANGES.imageRot.max]), '範囲外は端に丸める', JSON.stringify(h.over));

    console.log('--- J. そのほかの定数 ---');
    const j = await page.evaluate(() => {
      for (let i = 0; i < UNDO_MAX + 5; i++) pushUndo();
      return { undo: undoStack.length, max: UNDO_MAX, slack: clampToPage(-1000, 100), slackHi: clampToPage(1000, 100) };
    });
    check(j.undo === 30 && j.max === 30, 'undo の段数は UNDO_MAX（30）', JSON.stringify(j));
    check(Math.abs(j.slack + 8) < 1e-9 && Math.abs(j.slackHi - 108) < 1e-9, 'コマの移動範囲は ±8%（PANEL_MOVE_SLACK）', JSON.stringify(j));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- I. 生の色 ---');
  {
    const i = tpl.indexOf('</style>');
    // 手描きの色見本（${c} に利用者の色を入れる行）は、色そのものが中身なので対象外
    const inline = [...tpl.slice(i).matchAll(/style="([^"]*)"/g)].map(m => m[1]).filter(st => !st.includes('${c}') && /#[0-9a-fA-F]{3,8}\b|rgba?\((?!var)/.test(st));
    check(inline.length === 0, 'HTML の style に色を直書きしない', inline.join(' / ').slice(0, 200));
    const blockOf = sel => { const m = tpl.match(new RegExp(sel.replace(/[[\]"]/g, '\\$&') + '\\{([\\s\\S]*?)\\n  \\}')); return m ? m[1] : ''; };
    const light = blockOf(':root'), dark = blockOf('body[data-theme="dark"]');
    const toks = ['--fxBtn', '--fxBtnTx', '--grad1', '--grad2', '--grad3', '--paintChk', '--paintChk2'];
    check(toks.every(t => light.includes(t + ':') && dark.includes(t + ':')), '新しいトークンは昼夜の両方で宣言する', toks.filter(t => !light.includes(t + ':') || !dark.includes(t + ':')).join(','));
  }

  console.log('--- D. MCP の引数スキーマ ---');
  {
    const client = new Client({ name: 'consts-139', version: '1.0.0' });
    const env = { ...process.env }; delete env.KOMA_SERVER;
    env.KOMA_SESSION = path.join(fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'komacut-consts-')), 'work.json');
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'tools/src/mcp.mjs')], env });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      const props = name => tools.find(t => t.name === name).inputSchema.properties;
      const en = (name, key) => props(name)[key].enum;
      const rng = (name, key) => { const p = props(name)[key]; const n = p.anyOf ? p.anyOf.find(x => x.type === 'number' || x.type === 'integer') : p; return [n.minimum, n.maximum]; };
      const ids = rows => rows.map(r => r[0]);
      const enN = (name, key) => { const p = props(name)[key]; return p.enum || ((p.anyOf || []).find(x => x.enum) || {}).enum; };   // null も受ける引数
      check(same(en('setPage', 'shape'), Object.keys(core.PAGES)) && same(en('setPage', 'frameStyle'), core.FRAME_STYLE_VALUES), 'setPage の判型・枠の種類は core（旧い値も通してアプリで置き換える）');
      check(same(enN('setPanel', 'frameStyle'), core.FRAME_STYLE_VALUES) && same(enN('setPage', 'background'), core.PAGE_BACKGROUNDS), 'setPanel の枠の種類・setPage のページの地は core');
      check(same(en('balloon', 'type'), core.BALLOON_TYPES) && same(en('balloon', 'lineStyle'), core.LINE_STYLES) && same(en('balloon', 'fxStyle'), Object.keys(core.FXSTYLES)), 'balloon の種類・線種・描き文字は core');
      check(same(rng('balloon', 'lh'), [RANGES.balloonLh.min, RANGES.balloonLh.max]) && same(rng('balloon', 'cols'), [RANGES.balloonCols.min, RANGES.balloonCols.max])
        && same(rng('balloon', 'rot'), [RANGES.fxRot.min, RANGES.fxRot.max]) && same(rng('balloon', 'tail'), [RANGES.balloonTail.min, RANGES.balloonTail.max]), 'balloon の範囲は RANGES');
      check(same(rng('setPage', 'titleSize'), [RANGES.titleSize.min, RANGES.titleSize.max]) && same(rng('setPage', 'authorSize'), [RANGES.authorSize.min, RANGES.authorSize.max]), '見出し・作者名の大きさの範囲は RANGES');
      check(same(en('figure', 'model'), core.FIG3D_MODELS) && same(en('figure', 'mode'), core.FIG_MODES.map(m => m[0])) && same(rng('figure', 'scale'), [RANGES.figScale.min, RANGES.figScale.max]), '人形・表示・範囲は core');
      check(same(en('export', 'what'), core.EXPORT_KINDS), '書き出しの種類は EXPORT_KINDS');
      const a = props('assets');
      check(same(a.subject.enum, ids(core.ASSET_SUBJECTS)) && same(a.fx.enum, ids(core.ASSET_FX)) && same(a.kind.enum, ids(core.ASSET_KINDS)) && same(a.format.enum, ids(core.STOCK_FMTS)), '素材の選択肢は core');
      const opsItem = a.ops.items.properties;
      check(same(opsItem.tool.enum, core.PAINT_TOOLS) && same(opsItem.tip.enum, core.PAINT_TIPS), '手描きの道具・ペン先は core');
      const ver = client.getServerVersion();
      check(ver && ver.version === core.APP_VERSION, 'MCP サーバーの版はアプリの版', JSON.stringify(ver));
    } finally { await client.close(); }
  }
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
