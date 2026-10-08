/** 吹き出し・コマ枠の線種（要望。Issue #88 の後続）。
 * A. core の純関数（straight は入力をそのまま／決定論／スタイルで結果が変わる）
 * B. 吹き出し：4種で描画が実際に異なる（ブラウザ画素＋別実装 Pillow）
 * C. コマ枠：4種で描画が異なる
 * D. 決定論：保存→読み込みで同じ絵（ブレの形が変わらない）
 * E. spec 往復で lineStyle/frameStyle が落ちない・旧データ（無し）は straight
 * F. undo 1段（M-18）・describe/mcp の更新・不正値の拒否
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/line-styles.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { LINE_STYLES, styledStrokePoints, lineStyleSeed } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

console.log('--- A. core の純関数 ---');
{
  const poly = [[0,0],[100,0],[100,60],[0,60],[0,0]];
  const seed = lineStyleSeed('p1');
  const straight = styledStrokePoints(poly, 'straight', seed, 6);
  check(straight.mode === 'stroke' && JSON.stringify(straight.points) === JSON.stringify(poly), 'straight は入力をそのまま返す（現行維持）', straight.mode);
  const a1 = styledStrokePoints(poly, 'hand', seed, 6).points;
  const a2 = styledStrokePoints(poly, 'hand', seed, 6).points;
  const a3 = styledStrokePoints(poly, 'hand', lineStyleSeed('p2'), 6).points;
  check(JSON.stringify(a1) === JSON.stringify(a2), '同じ種なら同じ揺らぎ（決定論）');
  check(JSON.stringify(a1) !== JSON.stringify(a3), '種が違えば揺らぎも違う（要素ごとに変わる）');
  const g = styledStrokePoints(poly, 'gpen', seed, 10);
  check(g.mode === 'fill' && g.points.length > poly.length, 'gpen は塗りつぶしの輪郭（幅が変わる）', JSON.stringify({ mode: g.mode, n: g.points.length }));
  const c = styledStrokePoints(poly, 'cloud', seed, 6);
  check(c.mode === 'stroke' && c.points.length > 40, 'cloud はこぶ（点が増える）', String(c.points.length));
  check(LINE_STYLES.join(',') === 'straight,hand,cloud,gpen', 'LINE_STYLES の並び', LINE_STYLES.join(','));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(300);

  const url = () => page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);

  console.log('--- B. 吹き出し：4種で描画が異なる ---');
  const bid = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'bubble', text: 'あ' });
    return r.balloonId;
  });
  const urls = {};
  for (const st of LINE_STYLES) {
    await page.evaluate(async ({ id, st }) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: st }); }, { id: bid, st });
    urls[st] = await url();
  }
  check(new Set(Object.values(urls)).size === 4, 'straight/hand/cloud/gpen の4種で絵がすべて異なる', Object.keys(urls).join(','));
  check(urls.straight !== urls.hand, 'straight と hand の見た目が必ず違う', '');
  // 決定論（同じ描画を2回）
  const u1 = await url(), u2 = await url();
  check(u1 === u2, '同じ状態の書き出しは同一（毎フレームで形が変わらない）');
  if (havePillow) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-ls-'));
    const f1 = path.join(dir, 's.png'), f2 = path.join(dir, 'h.png');
    await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'straight' }); }, bid);
    fs.writeFileSync(f1, Buffer.from((await url()).split(',')[1], 'base64'));
    await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'hand' }); }, bid);
    fs.writeFileSync(f2, Buffer.from((await url()).split(',')[1], 'base64'));
    const out = execFileSync('python3', ['-c',
      'import sys,json\nfrom PIL import Image,ImageChops\na=Image.open(sys.argv[1]).convert("RGB"); b=Image.open(sys.argv[2]).convert("RGB")\n' +
      'd=ImageChops.difference(a,b); n=sum(1 for p in d.getdata() if p!=(0,0,0))\n' +
      'print(json.dumps({"diff":n}))', f1, f2], { encoding: 'utf8' });
    check(JSON.parse(out).diff > 0, '別実装(Pillow)でも straight と hand の画素が違う', out.trim());
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('--- C. コマ枠：4種で描画が異なる ---');
  const frameUrls = {};
  for (const st of LINE_STYLES) {
    await page.evaluate(async (st) => { await KomaAPI.call('setPage', { frameStyle: st }); }, st);
    frameUrls[st] = await url();
  }
  check(new Set(Object.values(frameUrls)).size === 4, 'コマ枠も4種で絵がすべて異なる', Object.keys(frameUrls).join(','));

  console.log('--- D. 決定論：保存→読み込みで同じ絵 ---');
  await page.evaluate(async (id) => {
    await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'cloud' });
    await KomaAPI.call('setPage', { frameStyle: 'hand' });
  }, bid);
  const before = await url();
  const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  await page.evaluate(async (data) => { await KomaAPI.call('project', { action: 'load', data }); }, saved);
  await page.waitForTimeout(200);
  const after = await url();
  check(before === after, '保存→読み込みでブレの形が変わらない（同じ絵）');

  console.log('--- E. spec 往復・旧データ ---');
  {
    const r = await page.evaluate(async (id) => {
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      const bs = (spec.pages[0].panels[0].balloons || [])[0];
      // 一度 straight に戻してから spec を当てて、往復で戻ることを見る
      await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'straight' });
      await KomaAPI.call('setPage', { frameStyle: 'straight' });
      const applied = await KomaAPI.call('applySpec', { page: spec.page, pages: spec.pages });
      const o = state.objects.find(x => x.id === id);
      return { specBalloon: bs && bs.lineStyle, specFrame: spec.page.frameStyle,
               appliedOk: applied.ok !== false, balloon: o && o.lineStyle, frame: state.frameStyle };
    }, bid);
    check(r.specBalloon === 'cloud' && r.specFrame === 'hand', 'spec に lineStyle/frameStyle が出る', JSON.stringify({ b: r.specBalloon, f: r.specFrame }));
    check(r.appliedOk && r.balloon === 'cloud' && r.frame === 'hand', 'applySpec で往復する', JSON.stringify({ b: r.balloon, f: r.frame }));

    const legacy = await page.evaluate(async () => {
      const saved = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      delete saved.frameStyle;
      saved.pages.forEach(pg => (pg.objects || []).forEach(o => { delete o.lineStyle; }));
      const load = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(saved) });
      const o = state.objects[0];
      return { loadOk: load.ok, frame: state.frameStyle, balloon: o && o.lineStyle };
    });
    // 項目が無い旧データは、描画側の既定（o.lineStyle||'straight'）で straight として扱われる
    check(legacy.loadOk && legacy.frame === 'straight' && (legacy.balloon == null || legacy.balloon === 'straight'),
      '旧データ（項目なし）は straight として読める（保存形式は v4 のまま）', JSON.stringify(legacy));
  }

  console.log('--- F. undo 1段・describe/mcp・不正値の拒否 ---');
  {
    const r = await page.evaluate(async (id) => {
      const before = state.objects.find(x => x.id === id).lineStyle || 'straight';
      const u0 = undoStack.length;
      await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'gpen' });
      const u1 = undoStack.length;
      const o1 = state.objects.find(x => x.id === id).lineStyle || 'straight';
      await KomaAPI.call('undo');
      const o2 = state.objects.find(x => x.id === id).lineStyle || 'straight';
      const u2 = undoStack.length;
      const uf0 = undoStack.length;
      await KomaAPI.call('setPage', { frameStyle: 'cloud' });
      const f1 = state.frameStyle;
      await KomaAPI.call('undo');
      const f2 = state.frameStyle;
      // 不正値・対象外
      const bad1 = await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'zigzag' });
      const st = await KomaAPI.call('state', { detail: true });
      const txt = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'メモ' });
      const bad2 = await KomaAPI.call('balloon', { action:'set', balloonId: txt.balloonId, lineStyle: 'hand' });
      const bad3 = await KomaAPI.call('setPage', { frameStyle: 'zigzag' });
      return { before, u1: u1 - u0, o1, o2, u2: u2 - u1, f1, f2, uf: undoStack.length - uf0,
               codes: [bad1.error && bad1.error.code, bad2.error && bad2.error.code, bad3.error && bad3.error.code] };
    }, bid);
    check(r.u1 === 1 && r.o1 === 'gpen' && r.o2 === r.before && r.u2 === -1, '吹き出しの線種は undo 1段で戻る（M-18）', JSON.stringify({ u1: r.u1, o1: r.o1, o2: r.o2, before: r.before }));
    check(r.f1 === 'cloud' && r.f2 === 'straight', 'コマ枠の線種も undo で戻る', JSON.stringify({ f1: r.f1, f2: r.f2 }));
    check(r.codes.every(c => c === 'BAD_LINE_STYLE' || c === 'BAD_FRAME_STYLE'), '不正値・対象外は機械可読に断る', JSON.stringify(r.codes));

    const d = await page.evaluate(async () => {
      const desc = (await KomaAPI.call('describe')).commands;
      return { sb: desc.find(c => c.name === 'balloon').args.lineStyle, sp: desc.find(c => c.name === 'setPage').args.frameStyle };
    });
    check(/straight/.test(String(d.sb)) && /straight/.test(String(d.sp)), 'describe に lineStyle/frameStyle がある', JSON.stringify(d).slice(0, 120));
    const mcp = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
    check(/lineStyle:\s*z\.enum/.test(mcp) && /frameStyle:\s*z\.enum/.test(mcp), 'mcp.mjs に lineStyle/frameStyle がある', '');
    const i18n = await page.evaluate(() => ['直線', 'もくもく', '線種', '枠の線種'].every(k => I18N.en[k] && I18N.en[k] !== k));
    check(i18n, 'en に線種のラベルがある（各言語の訳は暫定・テスター段階）');
  }

  console.log('--- スクリーンショット（4種・昼夜） ---');
  {
    const EVID = process.env.KOMA_LINESTYLE_EVIDENCE || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-line-styles-'));
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      await KomaAPI.call('setPage', { frameStyle: 'hand' });
      const st = await KomaAPI.call('state', { detail: true });
      const styles = ['straight', 'hand', 'cloud', 'gpen'];
      for (let i = 0; i < 4; i++) {
        const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[i].id, type: 'bubble', text: styles[i] });
        await KomaAPI.call('balloon', { action:'set', balloonId: r.balloonId, lineStyle: styles[i] });
      }
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      render();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'line-styles-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(EVID, 'line-styles-dark.png') });
    console.log('saved:', path.join(EVID, 'line-styles-light.png'), path.join(EVID, 'line-styles-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
