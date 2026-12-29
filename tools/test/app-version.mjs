// Issue #36: app version shown next to the studio name (single source: core APP_VERSION).
// GUI header, describe/CLI/MCP appVersion, both modes, JA/EN, reload, narrow screen, old work files.
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const { APP_VERSION } = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const out = process.env.KOMA_VERSION_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-app-version-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

check(/^\d+\.\d+\.\d+(-(dev|beta)\.\d+)?$/.test(APP_VERSION), 'core APP_VERSION has release form (not pinned, survives bumps)', String(APP_VERSION));

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // Header shows the version from the single source; describe matches; existing contract kept.
  const d0 = await page.evaluate(async () => {
    const d = await KomaAPI.call('describe');
    const el = document.getElementById('app-version');
    const cs = el ? getComputedStyle(el) : null;
    const r = el ? el.getBoundingClientRect() : null;
    return {
      appVersion: d.appVersion, version: d.version, n: d.commands.length,
      header: el ? el.textContent : null, fontSize: cs ? cs.fontSize : null,
      color: cs ? cs.color : null, visible: !!r && r.width > 0 && r.height > 0,
    };
  });
  check(d0.header === 'v' + APP_VERSION, 'header shows v + APP_VERSION', String(d0.header));
  check(d0.appVersion === APP_VERSION, 'describe appVersion matches core', String(d0.appVersion));
  check(d0.version === '1.0', 'existing describe version kept', String(d0.version));
  check(d0.n === VERB_COUNT, 'describe command count matches lib/verbs.mjs', String(d0.n));
  check(d0.visible && d0.fontSize === '10px', 'version is small but rendered', `${d0.fontSize} visible=${d0.visible}`);
  check(!!d0.color, 'version has readable style', String(d0.color));

  // β 版（-beta.N）のあいだだけ「β」の札が見える。開発版・正式版では出さない（版番号から決める）
  const isBeta = /-beta\.\d+$/.test(APP_VERSION);
  const badge = await page.evaluate(() => {
    const b = document.getElementById('beta-badge'); if (!b) return null;
    const r = b.getBoundingClientRect(), v = document.getElementById('app-version').getBoundingClientRect();
    const logo = [...document.querySelectorAll('.brand img')].find(x => x.getClientRects().length).getBoundingClientRect();
    // ロゴの右上に重ね、版の文字にはかぶらない
    return { text: b.textContent, shown: !b.hidden && r.width > 0 && r.height > 0,
      onLogo: r.left < logo.right && r.right > logo.right - 1 && r.top <= logo.top + 4, clearOfVersion: r.right <= v.left + 0.5, title: b.title,
      // 画面の上端で切れない（ロゴの上端より上に出さない。beta.1 で上端に付いて切れて見えた）
      inside: r.top >= logo.top - 0.5 && r.top >= 2 };
  });
  check(!!badge && badge.shown === isBeta, `beta badge shown only for -beta.N (${isBeta ? 'beta' : 'not beta'})`, JSON.stringify(badge));
  if (isBeta) check(badge.text === 'β' && badge.onLogo && badge.clearOfVersion && badge.inside && !!badge.title, 'beta badge reads β, sits on the logo corner (not cut at the top) clear of the version, has a title', JSON.stringify(badge));

  // Reading the version changes nothing: work snapshot and undo depth are stable.
  const stable = await page.evaluate(async () => {
    const s1 = JSON.stringify(await KomaAPI.call('state', { detail: true }));
    const u1 = undoStack.length;
    await KomaAPI.call('describe');
    await KomaAPI.call('describe');
    await KomaAPI.call('describe');
    const s2 = JSON.stringify(await KomaAPI.call('state', { detail: true }));
    return { same: s1 === s2, undoSame: undoStack.length === u1 };
  });
  check(stable.same && stable.undoSame, 'describe reads change no work or undo');

  // Both creation modes keep the same version.
  for (const mode of ['ai', 'hand']) {
    const r = await page.evaluate(async (m) => {
      await KomaAPI.call('project', { action: 'ui', mode: m });
      const read = await KomaAPI.call('project', { action: 'ui' });
      const el = document.getElementById('app-version');
      return { mode: read.mode, header: el ? el.textContent : null };
    }, mode);
    check(r.mode === mode && r.header === 'v' + APP_VERSION, `${mode} mode keeps version`, `${r.mode} ${r.header}`);
  }

  // JA/EN keep the version; reload keeps it too.
  const en = await page.evaluate(async () => {
    (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})();
    await new Promise(r => setTimeout(r, 300));
    return document.getElementById('app-version').textContent;
  });
  check(en === 'v' + APP_VERSION, 'EN locale keeps version', String(en));
  const enTitle = await page.evaluate(() => document.getElementById('beta-badge').title);
  check(enTitle === 'Beta (public test)', 'EN locale translates the beta badge title', String(enTitle));
  const ja = await page.evaluate(async () => {
    (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})();
    await new Promise(r => setTimeout(r, 300));
    return document.getElementById('app-version').textContent;
  });
  check(ja === 'v' + APP_VERSION, 'JA locale keeps version', String(ja));
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  const afterReload = await page.evaluate(() => document.getElementById('app-version').textContent);
  check(afterReload === 'v' + APP_VERSION, 'reload keeps version', String(afterReload));

  // From 1.2.0 the saved work records the version that saved it (appVersion). Opening a work saved
  // with another version never changes the running app version (header and describe).
  const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  check(typeof saved === 'string' && JSON.parse(saved).appVersion === APP_VERSION, 'saved work records the version that saved it (appVersion)');
  const other = JSON.stringify({ ...JSON.parse(saved), appVersion: '9.0.0' });
  const loaded = await page.evaluate(async (data) => {
    const r = await KomaAPI.call('project', { action: 'load', data });
    const d = await KomaAPI.call('describe');
    return { ok: r.ok, appVersion: d.appVersion, header: document.getElementById('app-version').textContent };
  }, other);
  check(loaded.ok && loaded.appVersion === APP_VERSION && loaded.header === 'v' + APP_VERSION,
    'loading a work saved with another version keeps the running app version');

  // Screenshots for review (wide + narrow).
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: path.join(out, 'header-wide.png') });
  console.log('PASS screenshot header-wide', path.join(out, 'header-wide.png'));

  // Narrow screen: version stays visible and never covers the action buttons.
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, r => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    const r = await narrow.evaluate(() => {
      const v = document.getElementById('app-version').getBoundingClientRect();
      const ids = ['hd-export', 'hd-save', 'btn-undo'];
      const boxes = Object.fromEntries(ids.map(id => {
        const b = document.getElementById(id).getBoundingClientRect();
        return [id, { x: b.x, y: b.y, w: b.width, h: b.height }];
      }));
      const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      const vb = { x: v.x, y: v.y, w: v.width, h: v.height };
      return {
        header: document.getElementById('app-version').textContent,
        visible: v.width > 0 && v.height > 0 && v.x >= 0 && v.y >= 0,
        overlap: ids.filter(id => overlap(vb, boxes[id])),
        clickable: ids.filter(id => {
          const b = boxes[id];
          const el = document.elementFromPoint(b.x + b.w / 2, Math.min(b.y + b.h / 2, 699));
          return el && (el.id === id || el.closest('#' + id));
        }),
      };
    });
    check(r.header === 'v' + APP_VERSION && r.visible, 'narrow screen keeps version visible', r.header);
    check(r.overlap.length === 0, 'version overlaps no action buttons', r.overlap.join(',') || 'none');
    check(r.clickable.length === 3, 'action buttons stay clickable at 360px', r.clickable.join(','));
    await narrow.screenshot({ path: path.join(out, 'header-narrow.png') });
    console.log('PASS screenshot header-narrow', path.join(out, 'header-narrow.png'));
  } finally { await narrow.close(); }

  // CLI describe path carries the same appVersion.
  const cliOut = execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'describe'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      KOMA_SESSION: path.join(out, '.koma-session-cli.json'),
      KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html'),
    },
  });
  const cliJson = JSON.parse(cliOut.slice(cliOut.indexOf('{')));
  check(cliJson.appVersion === APP_VERSION && cliJson.version === '1.0',
    'CLI describe returns appVersion', `appVersion=${cliJson.appVersion} version=${cliJson.version}`);
  console.log('PASS CLI appVersion', cliJson.appVersion);

  // MCP describe path carries the same appVersion (real client).
  const session = path.join(out, '.koma-session-mcp.json');
  fs.rmSync(session, { force: true });
  const transport = new StdioClientTransport({
    command: 'node', args: [path.join(root, 'tools/src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: session },
  });
  const client = new Client({ name: 'app-version-test', version: '1.0.0' });
  await client.connect(transport);
  try {
    const mcp = JSON.parse((await client.callTool({ name: 'describe', arguments: {} })).content[0].text);
    check(mcp.appVersion === APP_VERSION && mcp.version === '1.0',
      'MCP describe returns appVersion', `appVersion=${mcp.appVersion} version=${mcp.version}`);
    console.log('PASS MCP appVersion', mcp.appVersion);
  } finally { await client.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_VERSION_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`App version: ${failures} failures`); process.exitCode = failures ? 1 : 0;
