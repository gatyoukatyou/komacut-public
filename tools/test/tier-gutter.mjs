/*
 * 段間（段と段のあいだのミゾ）と多段のテンプレートの試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/tier-gutter.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 段間の計算（core の gapInset）：横向きの辺（段の境目。斜めも含む）は段間、縦の辺はコマ間で空ける。
 *      外枠（余白の内側の上下）に乗った辺はコマ間のまま。段間が無ければ、どのテンプレートも今と同じ形。
 *      動くコマの形（movingShapes）も同じ決まり
 * - B. 値と保存：tierGap は作品ぜんぶの値。無ければ項目を持たない（今の作品の保存の中身は変わらない）。
 *      保存・作品の仕様（spec）・Undo で往復する。null で消す。範囲の外は断る。多段のテンプレートを当てると、
 *      段間が無い作品はコマ間の2倍になる（今のテンプレートでは変わらない）
 * - C. 書き出し（Pillow）：PNG と動くコマの HTML で、段の間の白い幅だけが広がり、コマの間は変わらない。
 *      斜めの大ゴマは、見出し・クレジットを出し入れしても上の段と段間ぶん離れる
 * - D. ページ設定の欄：「段間を広くする」で段間をコマ間の2倍にして「段間」のスライダーを出す。もう一度押すと消える。訳は7言語
 *
 * 外部には接続しない（要求はすべて止める）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { console.log('FAIL Pillow が要る（python3 -m pip install pillow）'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tier-gutter-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// 明るい画素（紙の色）が続く長さ。[x, y, 'v'|'h']：その点を通る縦（v）・横（h）の線で測る。点が暗ければ 0
const RUN = `
import json, sys
from PIL import Image
A = Image.open(sys.argv[1]).convert('L'); a = A.load(); W, H = A.size; out = []
for x, y, d in json.loads(sys.argv[2]):
    if a[x, y] < 128: out.append(0); continue
    if d == 'v':
        lo = hi = y
        while lo > 0 and a[x, lo - 1] >= 128: lo -= 1
        while hi < H - 1 and a[x, hi + 1] >= 128: hi += 1
    else:
        lo = hi = x
        while lo > 0 and a[lo - 1, y] >= 128: lo -= 1
        while hi < W - 1 and a[hi + 1, y] >= 128: hi += 1
    out.append(hi - lo + 1)
print(json.dumps(out))
`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await ctx.route(/^https?:/, r => r.abort());
const errs = [];
const page = await ctx.newPage(); collectPageErrors(page, errs);
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

console.log('--- A. 段間の計算 ---');
{
  const r = await page.evaluate(() => {
    if (typeof gapInset !== 'function') return { none: true };
    const box = { W: 1080, H: 1920, margin: 40, top: 0, bottom: 67 };
    const shapes = (id, g, tier) => TEMPLATES.find(t => t.id === id).panels.map(e => panelShapeOf({ poly: polyOf(e), bleed: isBleed(e) }, box, g, tier));
    const ys = s => s.map(q => q[1]), xs = s => s.map(q => q[0]);
    // 2-1-2型：1段目の左右・1段目と2段目の間・外枠の上と左
    const v5 = shapes('v5', 18, 36), v5o = shapes('v5', 18);
    const colGap = Math.min(...xs(v5[1])) - Math.max(...xs(v5[0]));
    const rowGap = Math.min(...ys(v5[2])) - Math.max(...ys(v5[0]));
    const frame = Math.min(...ys(v5[0])) === Math.min(...ys(v5o[0])) && Math.max(...ys(v5[4])) === Math.max(...ys(v5o[4])) && Math.min(...xs(v5[1])) === Math.min(...xs(v5o[1]));
    // 斜め2分割：斜めの境目の、辺に直角な幅
    const d2 = shapes('diag2', 18, 36), a = d2[0][3], b = d2[0][2], c = d2[1][0];
    const nx = -(b[1] - a[1]), ny = b[0] - a[0], L = Math.hypot(nx, ny), diag = Math.abs(((c[0] - a[0]) * nx + (c[1] - a[1]) * ny) / L);
    // 段間が無ければ（または段間＝コマ間なら）、どの判型・テンプレートも今の形（コマ間の半分だけ内側へ）
    let same = 0, all = 0;
    for (const t of TEMPLATES) for (const sh of t.shapes) {
      const bx = { ...box, W: PAGES[sh].W, H: PAGES[sh].H };
      for (const e of t.panels) {
        const pg = toPage(polyOf(e), isBleed(e), bx), want = JSON.stringify(insetPolygon(pg, 9));
        all += 2; same += JSON.stringify(gapInset(pg, 18, undefined, bx)) === want; same += JSON.stringify(gapInset(pg, 18, 18, bx)) === want;
      }
    }
    // 動くコマ：はじめの形は panelShapeOf と同じ
    const cells = TEMPLATES.find(t => t.id === 'v5').panels.map(e => toPage(polyOf(e), false, box));
    const mv = JSON.stringify(movingShapes(cells, 18, 36, box)) === JSON.stringify(v5);
    return { colGap, rowGap, frame, diag, same, all, mv };
  });
  check(!r.none, '段間を入れる関数がある');
  if (!r.none) {
    check(Math.abs(r.rowGap - 36) < 0.01 && Math.abs(r.colGap - 18) < 0.01, '段の間は段間（36）、コマの間はコマ間（18）', JSON.stringify({ row: r.rowGap, col: r.colGap }));
    check(r.frame, '外枠に乗った辺（上・下・左）は今と同じ位置');
    check(Math.abs(r.diag - 36) < 0.01, '斜めの段の境目も段間で空ける（辺に直角な幅）', JSON.stringify({ diag: r.diag }));
    check(r.same === r.all, '段間が無い・コマ間と同じなら、どのテンプレートも今と同じ形', `${r.same}/${r.all}`);
    check(r.mv, '動くコマの形も同じ決まり');
  }
}

console.log('--- B. 値と保存 ---');
{
  const r = await page.evaluate(async () => {
    const o = {};
    await KomaAPI.call('applyTemplate', { templateId: 'v5', keepContent: false });
    const has = () => 'tierGap' in JSON.parse((sv.data));
    let sv = await KomaAPI.call('project', { action: 'save' }); o.plain = !has() && state.tierGap == null;
    const set = await KomaAPI.call('setPage', { tierGap: 40 }); o.set = [set.ok, state.tierGap];
    sv = await KomaAPI.call('project', { action: 'save' }); o.saved = JSON.parse(sv.data).tierGap;
    await KomaAPI.call('setPage', { tierGap: 50 });
    o.undo = (await KomaAPI.call('undo', {})).ok && state.tierGap === 40;
    const bads = [];
    for (const v of [500, -1, 'x', Infinity]) { const b = await KomaAPI.call('setPage', { tierGap: v }); bads.push([b.ok, b.error && b.error.code]); }
    o.bad = bads; o.afterBad = state.tierGap;
    const gn = await KomaAPI.call('setPage', { gutter: null }); o.gutterNull = [gn.ok, gn.error && gn.error.code];
    await KomaAPI.call('setPage', { tierGap: null }); o.nulled = 'tierGap' in state && state.tierGap != null;
    await KomaAPI.call('project', { action: 'load', data: sv.data }); o.loaded = state.tierGap;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec; o.spec = spec.page.tierGap;
    o.statePage = (await KomaAPI.call('state', {})).page.tierGap;
    await KomaAPI.call('setPage', { tierGap: null });
    const ap = await KomaAPI.call('applySpec', spec); o.applySpec = [ap.ok, state.tierGap];
    const noTier = structuredClone(spec); delete noTier.page.tierGap; noTier.pages[0].template = 'tier3';
    const ap2 = await KomaAPI.call('applySpec', noTier); o.applySpecNone = [ap2.ok, state.tierGap == null];
    sv = await KomaAPI.call('project', { action: 'save' }); o.plainAgain = !has();
    // テンプレート：今のものでは変わらない。多段は段間が無い作品だけコマ間の2倍にする
    await KomaAPI.call('setPage', { gutter: 14 });
    await KomaAPI.call('applyTemplate', { templateId: 'v4' }); o.old = state.tierGap == null;
    await KomaAPI.call('applyTemplate', { templateId: 'tier4' }); o.tierApplied = state.tierGap;
    await KomaAPI.call('setPage', { tierGap: 50 });
    await KomaAPI.call('applyTemplate', { templateId: 'tier3' }); o.keep = state.tierGap;
    await KomaAPI.call('setPage', { tierGap: null, gutter: 18 });
    o.list = (await KomaAPI.call('templates', {})).templates.map(t => t.id);
    o.first = templatesForShape('v')[0].id;
    o.shapes = Object.fromEntries(['tier3b', 'tier3', 'tier4'].map(id => [id, (TEMPLATES.find(t => t.id === id) || {}).shapes]));
    o.doc = /"tierGap":"number/.test(JSON.stringify(await KomaAPI.call('describe', {})));
    return o;
  });
  check(r.plain, '段間が無い作品は、保存に項目を持たない（今の作品の保存の中身は変わらない）');
  check(r.set[0] && r.set[1] === 40 && r.saved === 40, 'setPage で段間を決めて、保存に入る', JSON.stringify(r.set));
  check(r.undo, 'Undo で前の段間に戻る');
  check(r.bad.every(b => !b[0] && b[1] === 'BAD_PAGE_NUMBER') && r.afterBad === 40, '範囲の外・数でない値は断り、段間は変わらない', JSON.stringify(r.bad));
  check(!r.gutterNull[0] && r.gutterNull[1] === 'BAD_PAGE_NUMBER', 'コマ間の null は今までどおり断る');
  check(!r.nulled, 'null で段間を消す');
  check(r.loaded === 40, '保存して開き直すと段間が戻る', JSON.stringify(r.loaded));
  check(r.spec === 40 && r.statePage === 40 && r.applySpec[0] && r.applySpec[1] === 40, '仕様（spec）で読み書きでき、state にも出る', JSON.stringify({ spec: r.spec, state: r.statePage, applySpec: r.applySpec }));
  check(r.applySpecNone[0] && r.applySpecNone[1] && r.plainAgain, '仕様に段間が無ければ、多段のテンプレートでも段間は無い（仕様のとおり）', JSON.stringify(r.applySpecNone));
  check(r.old && r.tierApplied === 28 && r.keep === 50, '今のテンプレートでは段間は変わらず、多段は段間が無い作品だけコマ間の2倍', JSON.stringify({ old: r.old, tier: r.tierApplied, keep: r.keep }));
  check(['tier3b', 'tier3', 'tier4'].every(id => r.list.includes(id)) && r.first === 'v4', '多段のテンプレート3つが一覧にあり、既定（縦4コマ）は変わらない', JSON.stringify(r.shapes));
  check(r.doc, 'describe に段間の説明がある');
}

console.log('--- C. 書き出し ---');
{
  // 2-1-2型の白い幅を測る：1段目と2段目の間（左の列の真ん中を縦に）、1段目の左右の間（1段目の真ん中を横に）
  const at = await page.evaluate(() => {
    const b = pageBox(), x = c => Math.round(b.margin + c * (b.W - 2 * b.margin)), y = c => Math.round(b.margin + (b.top || 0) + c * (b.H - 2 * b.margin - (b.top || 0) - (b.bottom || 0)));
    return [[x(.25), y(.30), 'v'], [x(.5), y(.15), 'h'], [x(.75), y(.56), 'v']];
  });
  const shoot = tier => page.evaluate(async tier => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v5', keepContent: false });
    await KomaAPI.call('setPage', { tierGap: tier, gutter: 18 });
    return (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  }, tier);
  const html = async () => {
    const f = save('m.html', (await page.evaluate(() => KomaAPI.call('export', { what: 'html', inline: true }))).dataUrl);
    const hp = await ctx.newPage(); const herrs = []; collectPageErrors(hp, herrs);
    await hp.goto(pathToFileURL(f).href);
    await hp.waitForFunction(() => { const c = document.querySelector('canvas'); return c && c.width > 0; });
    await hp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shot = await hp.evaluate(() => { const c = document.querySelector('canvas'); return { url: c.toDataURL('image/png'), w: c.width }; });
    await hp.close();
    return { ...shot, herrs };
  };
  const p0 = py(RUN, [save('t0.png', await shoot(null)), JSON.stringify(at)]); const h0 = await html();
  const p1 = py(RUN, [save('t1.png', await shoot(36)), JSON.stringify(at)]); const h1 = await html();
  check(p1[0] - p0[0] >= 17 && p1[0] - p0[0] <= 19 && p1[2] - p0[2] >= 17 && p1[2] - p0[2] <= 19 && Math.abs(p1[1] - p0[1]) <= 1, 'PNG：段の間だけ白い幅が 18px 広がり、コマの間は変わらない', JSON.stringify({ off: p0, on: p1 }));
  if (h0.w === 1080 && h1.w === 1080) {
    const q0 = py(RUN, [save('h0.png', h0.url), JSON.stringify(at)]), q1 = py(RUN, [save('h1.png', h1.url), JSON.stringify(at)]);
    check(JSON.stringify(q0) === JSON.stringify(p0) && JSON.stringify(q1) === JSON.stringify(p1) && !h0.herrs.length && !h1.herrs.length, '動くコマの HTML でも、白い幅は PNG と同じ', JSON.stringify({ off: q0, on: q1, herrs: [...h0.herrs, ...h1.herrs] }));
  } else check(false, '動くコマの HTML の大きさが紙面と同じ', JSON.stringify([h0.w, h1.w]));
  // 斜めの大ゴマ：見出し・クレジットの出し入れで、上の段との間が段間のまま
  const gaps = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    const t = await KomaAPI.call('applyTemplate', { templateId: 'tier3b', keepContent: false });
    if (!t.ok) return null;
    const out = [];
    for (const [title, credit] of [[false, true], [true, true], [false, false], [true, false]]) {
      await KomaAPI.call('setPage', { title: 'ある日', showTitle: title, showCredit: credit });
      const sh = state.panels.map((_, i) => panelShape(i)), maxY = s => Math.max(...s.map(q => q[1]));
      const bottom = sh.reduce((a, s) => maxY(s) > maxY(a) ? s : a), top = [...bottom].sort((p, q) => p[1] - q[1]).slice(0, 2);
      const nx = -(top[1][1] - top[0][1]), ny = top[1][0] - top[0][0], L = Math.hypot(nx, ny);
      const mids = sh.filter(s => s !== bottom && Math.max(...s.map(q => q[1])) > Math.min(...bottom.map(q => q[1])) - 200);
      const d = mids.flatMap(s => [...s].sort((p, q) => q[1] - p[1]).slice(0, 2)).map(c => Math.abs(((c[0] - top[0][0]) * nx + (c[1] - top[0][1]) * ny) / L));
      out.push({ title, credit, mids: mids.length, d: d.map(v => +v.toFixed(2)), tier: state.tierGap });
    }
    await KomaAPI.call('setPage', { showTitle: false, showCredit: true });
    return out;
  });
  check(gaps && gaps.every(g => g.mids === 2 && g.d.every(v => Math.abs(v - g.tier) < 0.5)), '斜めの大ゴマは、見出し・クレジットの出し入れでも上の段と段間ぶん離れる', JSON.stringify(gaps));
}

console.log('--- D. ページ設定の欄 ---');
{
  const ui = () => page.evaluate(() => {
    const c = document.getElementById('g-tierwide'), row = document.getElementById('g-tier-row');
    return c ? { has: true, text: c.textContent, on: c.classList.contains('on'), row: !!row && !row.hidden && getComputedStyle(row).display !== 'none', slider: document.getElementById('g-tiergap').value, tier: state.tierGap ?? null } : { has: false };
  });
  await page.evaluate(async () => { await KomaAPI.call('project', { action: 'clear' }); await KomaAPI.call('setPage', { gutter: 18, tierGap: null }); await KomaAPI.call('applyTemplate', { templateId: 'v5', keepContent: false }); });
  const s0 = await ui();
  check(s0.has && s0.text === '段間を広くする' && !s0.on && !s0.row && s0.tier === null, '「段間を広くする」があり、初めは消えている（「段間」は隠れる）', JSON.stringify(s0));
  if (s0.has) {
    const click = async () => {
      const prev = await page.evaluate(() => { const v = state.tierGap ?? null; document.getElementById('g-tierwide').click(); return v; });
      await page.waitForFunction(prev => (state.tierGap ?? null) !== prev, prev, { timeout: 5000 }).catch(() => {});
      return ui();
    };
    const s1 = await click();
    check(s1.on && s1.row && s1.tier === 36 && s1.slider === '36', '押すと段間がコマ間の2倍になり、「段間」が出る', JSON.stringify(s1));
    const s2 = await page.evaluate(() => { const el = document.getElementById('g-tiergap'); el.value = '48'; el.dispatchEvent(new Event('input', { bubbles: true })); return state.tierGap; });
    check(s2 === 48, '「段間」のスライダーで段間を変える', JSON.stringify(s2));
    const s3 = await click();
    check(!s3.on && !s3.row && s3.tier === null, 'もう一度押すと段間が消える（コマ間と同じ）', JSON.stringify(s3));
    await page.evaluate(() => { pushUndo(); document.querySelector('#tpl-grid .tpl[data-tpl="tier3b"]').click(); });
    const s4 = await ui();
    check(s4.on && s4.row && s4.tier === 36, '多段のテンプレートを選ぶと、段間がコマ間の2倍になって欄にも出る', JSON.stringify(s4));
  }
  const tr = await page.evaluate(() => {
    const langs = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'];
    const ok = ['段間を広くする', '段間', '3段 斜め断ち切り', '3段 大小5コマ', '4段 大小6コマ'].every(k => langs.every(l => I18N[l] && I18N[l][k] && I18N[l][k] !== k));
    setLang('en'); syncInspector();
    const en = [document.getElementById('g-tierwide').textContent, document.querySelector('#g-tier-row label').textContent];
    setLang('ja');
    return { ok, en };
  }).catch(e => ({ ok: false, en: String(e) }));
  check(tr.ok, '訳は7言語（テンプレートの名前も）');
  check(Array.isArray(tr.en) && tr.en[0] === 'Wider tier gaps' && tr.en[1] === 'Tier gap', '英語の画面に訳が出る', JSON.stringify(tr.en));
}

check(errs.length === 0, '画面の例外なし', JSON.stringify(errs.slice(0, 3)));
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} 件失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
