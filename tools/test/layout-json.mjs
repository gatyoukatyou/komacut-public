// #54 第4⑦ Phase 1（案1）: コマ割り座標JSON併記書き出しの回帰試験。
// - core の純粋関数 layoutPlanJson（決定的・レイアウトのみ）
// - API（inline/save）・GUI（PNG+JSONペア）・CLI・MCP・EN
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { layoutPlanJson } = core;
const out = process.env.KOMA_PLANJSON_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-planjson-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };

console.log('\n--- 1. core: 構造・読み順・決定的（Node単体） ---');
{
  const panels = [
    { id: 'p1', poly: [[0, 0], [1, 0], [1, 0.4], [0, 0.4]], bleed: false },
    { id: 'p2', poly: [[0, 0.4], [1, 0.4], [1, 1], [0, 1]], bleed: true },
  ];
  const page = { shape: 'v', W: 1080, H: 1920, margin: 40, top: 138, bottom: 67, rtl: true };
  const a = layoutPlanJson(panels, page);
  const b = layoutPlanJson(panels, page);
  const o = JSON.parse(a);
  check(Object.keys(o).join(',') === 'shape,W,H,margin,top,bottom,rtl,panels', 'キーは shape/W/H/margin/top/bottom/rtl/panels', Object.keys(o).join(','));
  check(o.panels.length === 2 && o.panels[0].no === 1 && o.panels[1].no === 2, 'no は配列順（読み順）の 1..n', JSON.stringify(o.panels.map(p => p.no)));
  check(o.panels[0].id === 'p1' && JSON.stringify(o.panels[1].poly) === JSON.stringify(panels[1].poly), 'id と正規化 poly をそのまま出す');
  check(o.panels[1].bleed === true && o.panels[0].bleed === false, 'bleed を含める');
  check(o.shape === 'v' && o.W === 1080 && o.H === 1920 && o.margin === 40 && o.top === 138 && o.bottom === 67 && o.rtl === true, '判型・寸法・余白・帯・rtl を含める');
  check(a === b, '決定的（同じ入力→同じ文字列。タイムスタンプ無し）');
  check(!/\d{4}-\d{2}-\d{2}T/.test(a), 'ISOタイムスタンプを含まない');
  // 画像素材・吹き出し・見出し・クレジットは構造に持たない
  const withContent = layoutPlanJson(panels.map(p => ({ ...p, prompt: 'x', layers: [{ kind: 'image' }] })), { ...page, title: 'T', credit: 'C' });
  const oc = JSON.parse(withContent);
  check(JSON.stringify(oc.panels.map(p => Object.keys(p))) === JSON.stringify(o.panels.map(p => Object.keys(p))),
        '画像/吹き出し/見出し/クレジットの項目を出さない', JSON.stringify(oc.panels[0]));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP', acceptDownloads: true });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
await page.evaluate(() => window.KOMA_READY);
const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
const decode = du => Buffer.from(String(du).split(',')[1], 'base64').toString('utf8');

console.log('\n--- 2. API: JSON が state と一致・全判型・読み順・決定的 ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    // 内容を足しても JSON に出ないこと
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, prompt: 'x' });
    await KomaAPI.call('balloon', { action:'add', type: 'bubble', text: 'ふきだし', panelId: pid });
    await KomaAPI.call('setPage', { showTitle: true, title: '見出し', author: '作：A' });
    const e1 = await KomaAPI.call('export', { what: 'planjson', inline: true });
    const st = await KomaAPI.call('state', { detail: true });
    return { e1, st, page: state.page, W: PW(), H: PH(), margin: state.margin, rtl: state.rtl !== false };
  });
  const j = JSON.parse(decode(r.e1.dataUrl));
  check(r.e1.ok && r.e1.mime === 'text/plain' && r.e1.bytes > 0, 'API: planjson は text/plain', JSON.stringify({ mime: r.e1.mime, bytes: r.e1.bytes }));
  check(j.shape === r.page && j.W === r.W && j.H === r.H && j.margin === r.margin && j.rtl === r.rtl, '判型・寸法・余白・rtl が state と一致', JSON.stringify({ s: j.shape, W: j.W, H: j.H }));
  check(j.panels.length === r.st.panels.length, 'コマ数が state と一致', `${j.panels.length}/${r.st.panels.length}`);
  const polyOk = j.panels.every((p, i) => JSON.stringify(p.poly) === JSON.stringify(r.st.panels[i].poly) && p.id === r.st.panels[i].id && p.no === i + 1);
  check(polyOk, '各コマの poly/id/no が state と一致（no は読み順）', JSON.stringify(j.panels.map(p => p.no)));
  check(!/見出し|ふきだし/.test(decode(r.e1.dataUrl)), '見出し・吹き出しの本文を含まない');
  const e2 = await call('export', { what: 'planjson', inline: true });
  check(decode(r.e1.dataUrl) === decode(e2.dataUrl), '決定的（同状態→同JSON）');
}

console.log('\n--- 3. 全判型で寸法・コマ数が一致 ---');
{
  const shapes = ['v', 'v45', 'sq', 'wide', 'blog'];
  const res = await page.evaluate(async (shapes) => {
    const list = [];
    for (const shape of shapes) {
      const tpl = TEMPLATES.find(t => t.shapes.includes(shape)); if (!tpl) { list.push({ shape, missing: true }); continue; }
      await KomaAPI.call('setPage', { shape });
      await KomaAPI.call('applyTemplate', { templateId: tpl.id, keepContent: false });
      const e = await KomaAPI.call('export', { what: 'planjson', inline: true });
      list.push({ shape, W: PW(), H: PH(), n: state.panels.length, dataUrl: e.dataUrl });
    }
    return list;
  }, shapes);
  for (const r of res) {
    if (r.missing) { check(false, `${r.shape}: テンプレ`, 'none'); continue; }
    const j = JSON.parse(decode(r.dataUrl));
    check(j.shape === r.shape && j.W === r.W && j.H === r.H && j.panels.length === r.n, `${r.shape}: ${r.W}x${r.H}・${r.n}コマ`, JSON.stringify({ shape: j.shape, n: j.panels.length }));
  }
}

console.log('\n--- 4. GUI: 「コマ割りのみPNG」1クリックで PNG+JSON ペア ---');
{
  // Phase 3-B: 書き出しは #export-modal-body（hidden modal）に移設。showTab('page') では開かない。
  // openExportModal() で開き、節が畳まれていたら開いてから押す。意図は変えず1クリックで PNG+JSON ペア。
  await page.evaluate(() => { showTab('page'); openExportModal(); });
  const dls = [];
  page.on('download', d => { dls.push(d); });
  await page.evaluate(async () => { await KomaAPI.call('setPage', { shape: 'v' }); await KomaAPI.call('applyTemplate', { templateId: 'g22', keepContent: false }); });
  await page.evaluate(() => {
    const mb = document.getElementById('export-modal-body');
    const h = (mb && mb.querySelector('h3[data-sec="書き出し"]')) ||
      [...document.querySelectorAll('#export-modal-body h3')].find(x => (x.textContent || '').trim() === '書き出し');
    if (h && h.classList.contains('shut')) h.click();
  });
  await page.click('#ex-plan');
  const t0 = Date.now();
  while (dls.length < 2 && Date.now() - t0 < 8000) await page.waitForTimeout(100);
  check(dls.length === 2, '1クリックで2ファイルDL', dls.map(d => d.suggestedFilename()).join(','));
  const names = dls.map(d => d.suggestedFilename());
  check(names.some(n => /^komacut-layout-.*\.png$/.test(n)) && names.some(n => /^komacut-layout-.*\.json$/.test(n)), 'PNGとJSONの両方', names.join(','));
  const jsonDl = dls.find(d => /\.json$/.test(d.suggestedFilename()));
  const f = path.join(out, 'gui-layout.json');
  await jsonDl.saveAs(f);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  check(j.panels.length === 4 && j.shape === 'v', 'GUIで保存したJSONが読める', JSON.stringify({ shape: j.shape, n: j.panels.length }));
  for (const d of dls) { try { await d.delete(); } catch (_) {} }
  await page.evaluate(() => { try { closeExportModal(); } catch (_) {} });
}

console.log('\n--- 5. API save: komacut-layout-*.json をDL ---');
{
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 10000 }),
    page.evaluate(() => KomaAPI.call('export', { what: 'planjson', save: true })),
  ]);
  check(/^komacut-layout-.*\.json$/.test(dl.suggestedFilename()), 'save:true で komacut-layout-*.json', dl.suggestedFilename());
  try { await dl.delete(); } catch (_) {}
}

console.log('\n--- 6. CLI / MCP ---');
{
  const cliOut = path.join(out, 'cli-layout.json');
  execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'export', '--what', 'planjson', '--out', cliOut], {
    encoding: 'utf8', env: { ...process.env, KOMA_SESSION: path.join(out, '.koma-cli-session.json'),
      KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html') } });
  const j = JSON.parse(fs.readFileSync(cliOut, 'utf8'));
  check(Array.isArray(j.panels) && j.panels.length > 0 && j.W > 0, 'CLI: export --what planjson がJSONを書く', `panels=${j.panels.length}`);
  const d = await call('describe');
  const ex = d.commands.find(c => c.name === 'export');
  check(/planjson/.test(JSON.stringify(ex && ex.args)), 'describe の export args に planjson');
  const bad = await call('export', { what: 'bogus' });
  check(/planjson/.test(bad.error && bad.error.hint), 'BAD_WHAT の案内に planjson');

  // MCP クライアント経由（本物のサーバー）
  const session = path.join(out, '.koma-mcp-session.json');
  const transport = new StdioClientTransport({ command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session } });
  const client = new Client({ name: 'planjson-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const res = JSON.parse((await client.callTool({ name: 'export', arguments: { what: 'planjson', inline: true } })).content[0].text);
    const text = decode(res.dataUrl || '');
    const mj = JSON.parse(text);
    check(res.ok && Array.isArray(mj.panels) && mj.panels.length > 0, 'MCP: export planjson inline がJSONを返す', `mime=${res.mime}`);
  } finally { await client.close(); }
}

console.log('\n--- 7. EN ---');
{
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const en = await page.evaluate(() => {
    const t = (s) => document.body.textContent.includes(s);
    return { hint: t('Two files in one click') || t('saved together'), label: document.getElementById('ex-plan').textContent };
  });
  check(en.label === 'Panel layout only (numbered PNG)' && en.hint, 'EN: ボタン・hint', JSON.stringify(en));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
}

check(errs.length === 0, 'JS例外0', errs.join(';'));
await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
