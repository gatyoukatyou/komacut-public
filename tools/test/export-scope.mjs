// 書き出しの範囲指定 (#75): parsePageRange (core純関数), API export pages (png/pdf/zip),
// 後方互換（指定なし=既定）、pypdfでPDFのページ数・PillowでPNGの寸法を独立確認、
// GUIの範囲UI（表示・押せるか・実行）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { parsePageRange } = core;
const out = process.env.KOMA_EXPORT_SCOPE_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-export-scope-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const py = (code, args) => execFileSync('python3', ['-c', code, ...args], { encoding: 'utf8' }).trim();
const pdfPageCount = (f) => py(`import sys
from pypdf import PdfReader
print(len(PdfReader(sys.argv[1]).pages))`, [f]);
const pngInfo = (f) => py(`import sys
from PIL import Image
im=Image.open(sys.argv[1])
print(im.size[0], im.size[1], im.mode)`, [f]);

// ---- A. parsePageRange (Node, no browser) ----
{
  check(parsePageRange(undefined, 4, 2).ok && parsePageRange(undefined, 4, 2).indices === null, 'undefined → 既定（null）');
  const r1 = parsePageRange('1-3,5', 5, 0);
  check(r1.ok && JSON.stringify(r1.indices) === '[0,1,2,4]', 'string range 1-3,5 with 5 pages', JSON.stringify(r1));
  const r2 = parsePageRange({ from: 2, to: 3 }, 4, 0);
  check(r2.ok && JSON.stringify(r2.indices) === '[1,2]', 'object from/to');
  const r2b = parsePageRange({ from: 2, to: 2 }, 4, 0);
  check(r2b.ok && r2b.indices.length === 1, 'single-page object range');
  const r3 = parsePageRange([2, 4, 2], 4, 0);
  check(r3.ok && JSON.stringify(r3.indices) === '[1,3]', 'array dedups and sorts', JSON.stringify(r3));
  const r4 = parsePageRange(3, 4, 0);
  check(r4.ok && r4.indices[0] === 2, 'single number');
  const r5 = parsePageRange('all', 4, 0);
  check(r5.ok && r5.indices.length === 4, 'all');
  const r6 = parsePageRange('cur', 4, 2);
  check(r6.ok && r6.indices[0] === 2, 'cur');
  for (const spec of ['1-0', '0-2', '3-2', 'abc', '', '1-', [], [0], [9], [1.5],
    { from: 3, to: 2 }, { from: 0, to: 2 }, { from: 1, to: 99 }, true, {}, null]) {
    const r = parsePageRange(spec, 4, 0);
    check(!r.ok && r.code === 'BAD_PAGES', `reject ${JSON.stringify(spec)}`, r.code);
  }
  check(parsePageRange('2-9', 4, 0).ok === false, 'out-of-range end rejected (黙って切り詰めない)');
  check(parsePageRange(1, 4, 0).ok && parsePageRange(1, 4, 0).indices[0] === 0, 'page 1 maps to index 0');
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  // 4ページ作る（どのページかは png/zip の名前と pypdf のページ数で確認する）
  const prep = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    for (let i = 0; i < 3; i++) await KomaAPI.call('pages', { action: 'add' });
    state.cur = 0;   // 現在ページを1にそろえてから試験する
    const st = await KomaAPI.call('state', { detail: true });
    return { pages: st.pages, doc: st.doc, cur: st.current };
  });
  check(prep.pages === 4, '4 pages prepared', `pages=${prep.pages}`);

  // ---- B. API: 既定（後方互換）と範囲 ----
  const B = await page.evaluate(async () => {
    const o = {};
    o.pdfAll = await KomaAPI.call('export', { what: 'pdf', inline: true });           // 既定=全部
    o.pdfRange = await KomaAPI.call('export', { what: 'pdf', pages: { from: 2, to: 3 }, inline: true });
    o.pdfSingle = await KomaAPI.call('export', { what: 'pdf', pages: [3], inline: true });
    o.pdfStr = await KomaAPI.call('export', { what: 'pdf', pages: '1-4' });
    o.zipRange = await KomaAPI.call('export', { what: 'zip', pages: [2, 4], inline: true });
    o.pngRange = await KomaAPI.call('export', { what: 'png', pages: [2], inline: true });
    o.pngMulti = await KomaAPI.call('export', { what: 'png', pages: [2, 3] });
    o.pngStr = await KomaAPI.call('export', { what: 'png', pages: '3' });
    o.pngCur = await KomaAPI.call('export', { what: 'png', pages: 'cur', inline: true });
    o.pngDef = await KomaAPI.call('export', { what: 'png', inline: true });   // 既定=今のページ（後方互換）
    o.badRange = await KomaAPI.call('export', { what: 'pdf', pages: { from: 3, to: 2 } });
    o.badIdx = await KomaAPI.call('export', { what: 'zip', pages: [0] });
    o.badBig = await KomaAPI.call('export', { what: 'pdf', pages: '1-9' });
    o.badEmpty = await KomaAPI.call('export', { what: 'zip', pages: [] });
    o.gifPages = await KomaAPI.call('export', { what: 'gif', pages: [1] });
    o.nonContig = await KomaAPI.call('export', { what: 'pdf', pages: [1, 3], inline: true });
    return o;
  });
  check(B.pdfAll.ok && B.pdfAll.count === 4, 'pdf default = all pages (backward compat)', JSON.stringify(B.pdfAll));
  check(B.pdfRange.ok && B.pdfRange.count === 2 && /p2-3\.pdf/.test(B.pdfRange.name || ''),
    'pdf range 2-3 makes a 2-page PDF', JSON.stringify({ name: B.pdfRange.name, count: B.pdfRange.count }));
  check(B.pdfSingle.ok && B.pdfSingle.count === 1 && /komacut-p3\.pdf/.test(B.pdfSingle.name || ''),
    'pdf single page named komacut-p3.pdf', B.pdfSingle.name);
  check(B.pdfStr.ok && B.pdfStr.count === 4, 'pdf string range 1-4');
  check(B.zipRange.ok && B.zipRange.count === 2, 'zip range exports 2 pages', JSON.stringify(B.zipRange));
  check(B.pngRange.ok && /komacut-p2\.png/.test(B.pngRange.name || ''), 'png pages:[2] exports page 2', B.pngRange.name);
  check(B.pngRange.count === 1, 'png response carries count', JSON.stringify(B.pngRange.count));
  check(!B.pngMulti.ok && B.pngMulti.error.code === 'BAD_PAGES', 'png with 2+ pages rejected', B.pngMulti.error && B.pngMulti.error.code);
  check(B.pngStr.ok && /komacut-p3\.png/.test(B.pngStr.name || ''), 'png string range "3"', B.pngStr.name);
  check(B.pngCur.ok && /komacut-p1\.png/.test(B.pngCur.name || ''), 'png "cur" exports the open page', B.pngCur.name);
  check(!B.badRange.ok && B.badRange.error.code === 'BAD_PAGES', 'from>to rejected');
  check(!B.badIdx.ok && B.badIdx.error.code === 'BAD_PAGES', 'page 0 rejected');
  check(!B.badBig.ok && B.badBig.error.code === 'BAD_PAGES', 'out-of-bounds string rejected');
  check(!B.badEmpty.ok && B.badEmpty.error.code === 'BAD_PAGES', 'empty array rejected');
  check(!B.gifPages.ok && B.gifPages.error.code === 'BAD_PAGES', 'pages on unsupported what rejected as BAD_PAGES',
    B.gifPages.error && B.gifPages.error.code);
  check(B.nonContig.ok && /komacut-2p\.pdf/.test(B.nonContig.name || ''),
    'non-contiguous pdf named komacut-Np.pdf (not pA-B)', B.nonContig.name);

  // ---- C. 中身の独立検証（pypdf・Pillow・ZIPヘッダ走査） ----
  {
    const f = path.join(out, 'pdf-all.pdf');
    fs.writeFileSync(f, Buffer.from(String(B.pdfAll.dataUrl).split(',')[1], 'base64'));
    check(pdfPageCount(f) === '4', 'pypdf: default PDF has 4 pages', pdfPageCount(f));
    const f2 = path.join(out, 'pdf-range.pdf');
    fs.writeFileSync(f2, Buffer.from(String(B.pdfRange.dataUrl).split(',')[1], 'base64'));
    check(pdfPageCount(f2) === '2', 'pypdf: scoped PDF has 2 pages');
    const f3 = path.join(out, 'png-page2.png');
    fs.writeFileSync(f3, Buffer.from(String(B.pngRange.dataUrl).split(',')[1], 'base64'));
    check(pngInfo(f3).startsWith('1080 1920 RGBA'), 'Pillow opens scoped page PNG 1080x1920', pngInfo(f3));
    // scoped png は「2ページ目に切り替えて書き出したもの」と同一であること（決定的レンダリング）
    const ref = await page.evaluate(() => KomaAPI.call('export', { what: 'png', pages: 2, inline: true }));
    check(ref.dataUrl === B.pngRange.dataUrl, 'pages:2 and pages:[2] produce identical bytes');
    // ZIP内の名前（元のページ番号を保持）
    const zbuf = Buffer.from(String(B.zipRange.dataUrl).split(',')[1] || '', 'base64');
    const fnames = [];
    { let off = 0;
      while (off + 30 <= zbuf.length && zbuf.readUInt32LE(off) === 0x04034b50) {
        const nl = zbuf.readUInt16LE(off + 26), el = zbuf.readUInt16LE(off + 28);
        fnames.push(zbuf.slice(off + 30, off + 30 + nl).toString());
        off += 30 + nl + el + zbuf.readUInt32LE(off + 18);
      } }
    check(fnames.join(',') === 'page-02.png,page-04.png', 'zip keeps original page numbers', fnames.join(','));
  }

  // ---- D. GUI: 範囲UI（表示・押せるか・実行） ----
  await page.evaluate(() => { if (typeof openExportModal === 'function') openExportModal(); else if (typeof openSection === 'function') openSection('書き出し'); });
  const C1 = await page.evaluate(() => {
    const o = {};
    o.initial = {
      png: document.getElementById('ex-png').textContent,
      pdf: document.getElementById('ex-pdf').textContent,
      pngOn: !document.getElementById('ex-png').disabled,
      scope: document.getElementById('ex-scope').value,
      rangeHidden: document.getElementById('ex-range').style.display === 'none',
    };
    const sel = document.getElementById('ex-scope');
    sel.value = 'all'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    o.all = { pdf: document.getElementById('ex-pdf').textContent, pngOn: !document.getElementById('ex-png').disabled };
    sel.value = 'range'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    o.rangeShown = document.getElementById('ex-range').style.display !== 'none';
    document.getElementById('ex-range').value = '2-3';
    document.getElementById('ex-range').dispatchEvent(new Event('input', { bubbles: true }));
    o.range2 = { pngOn: !document.getElementById('ex-png').disabled,
                 pdfOn: !document.getElementById('ex-pdf').disabled,
                 note: document.getElementById('ex-scope-note').textContent };
    document.getElementById('ex-range').value = '9';
    document.getElementById('ex-range').dispatchEvent(new Event('input', { bubbles: true }));
    o.rangeInvalid = { pdfOn: !document.getElementById('ex-pdf').disabled,
                       note: document.getElementById('ex-scope-note').textContent };
    sel.value = 'cur'; sel.dispatchEvent(new Event('change', { bubbles: true }));
    return o;
  });
  check(C1.initial.pngOn && C1.initial.rangeHidden && /PDFで保存/.test(C1.initial.pdf),
    'scope UI: initial state (cur)', JSON.stringify(C1.initial));
  check(/全ページ/.test(C1.all.pdf) && C1.all.pngOn === false, 'scope=all disables PNG, relabels PDF', C1.all.pdf);
  check(C1.range2.pngOn === false && C1.range2.pdfOn && /2ページ/.test(C1.range2.note),
    'scope=range 2-3: PNG disabled, note shows count', JSON.stringify(C1.range2));
  check(C1.rangeInvalid.pdfOn === false, 'scope=range invalid input disables export', C1.rangeInvalid.note);
  // 実行: PDF（範囲）→ dl が範囲付きの名前で1回だけ呼ばれる
  const pdfScope = await page.evaluate(async () => {
    const saved = [];
    const oldDl = window.dl;
    window.dl = (blob, name) => { saved.push(name); };
    try {
      document.getElementById('ex-scope').value = 'range';
      document.getElementById('ex-scope').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('ex-range').value = '2-3';
      document.getElementById('ex-range').dispatchEvent(new Event('input', { bubbles: true }));
      await document.getElementById('ex-pdf').onclick();
    } finally { window.dl = oldDl; }
    return saved;
  });
  check(Array.isArray(pdfScope) && pdfScope.length === 1 && /komacut-p2-3\.pdf/.test(pdfScope[0] || ''),
    'GUI PDF with range downloads scoped pdf', JSON.stringify(pdfScope));
  const zipScope = await page.evaluate(async () => {
    const saved = [];
    const oldDl = window.dl;
    window.dl = (blob, name) => { saved.push(name); };
    try {
      document.getElementById('ex-scope').value = 'range';
      document.getElementById('ex-scope').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('ex-range').value = '2-4';
      document.getElementById('ex-range').dispatchEvent(new Event('input', { bubbles: true }));
      await document.getElementById('ex-all').click();
      await new Promise((r) => setTimeout(r, 1500));
    } finally { window.dl = oldDl; }
    return saved;
  });
  check(zipScope.length === 1 && /^komacut-3p-.*\.zip$/.test(zipScope[0] || ''),
    'GUI ZIP with range downloads scoped zip', JSON.stringify(zipScope));
  // PNG: 範囲が1ページのときだけ押せる（cur に戻して実行。現在ページは戻る）
  const pngScope = await page.evaluate(async () => {
    const saved = [];
    const oldDl = window.dl;
    window.dl = (blob, name) => { saved.push(name); };
    try {
      document.getElementById('ex-scope').value = 'range';
      document.getElementById('ex-scope').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('ex-range').value = '2';
      document.getElementById('ex-range').dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => { document.getElementById('ex-png').onclick(); r(); });
      await new Promise((r) => setTimeout(r, 600));
    } finally { window.dl = oldDl; }
    return { saved, cur: state.cur + 1 };
  });
  check(/^komacut-p02-.*\.png$/.test(pngScope.saved[0] || '') && pngScope.cur === 1,
    'GUI PNG with single-page range downloads that page and restores the current page', JSON.stringify(pngScope));

  // ---- E. CLI: --pages ----
  const cliPdf = path.join(out, 'cli-range.pdf');
  const cli = (args, session) => execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), ...args],
    { encoding: 'utf8', env: { ...process.env, KOMA_SESSION: session,
      KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html') } });
  // 新規セッションは1ページ。3ページ足してから範囲指定で書き出す
  for (let i = 0; i < 3; i++) cli(['call', 'pages', '--json', '{"action":"add"}'], path.join(out, '.koma-cli1.json'));
  cli(['export', '--what', 'pdf', '--pages', '1-2', '--out', cliPdf], path.join(out, '.koma-cli1.json'));
  check(fs.existsSync(cliPdf) && pdfPageCount(cliPdf) === '2', 'CLI export --pages writes a 2-page PDF');
  let cliBad = '';
  try {
    cli(['export', '--what', 'pdf', '--pages', '9-9', '--out', path.join(out, 'x.pdf')], path.join(out, '.koma-cli2.json'));
    cliBad = 'accepted';
  } catch (e) { cliBad = ((e.stdout || '') + (e.stderr || '')).includes('BAD_PAGES') ? 'rejected' : 'other:' + e.status; }
  check(cliBad === 'rejected', 'CLI rejects out-of-range pages', cliBad);

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_EXPORT_SCOPE_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Export scope: ${failures} failures`); process.exitCode = failures ? 1 : 0;
