/** Regression coverage for legacy panel-layer IDs and selection changes. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { migratePanelLayers } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const chrome = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', chromium.executablePath()]
  .filter(Boolean).find(file => { try { return fs.existsSync(file); } catch { return false; } });
if (!chrome) { console.error('SKIP Chromium is unavailable'); process.exit(0); }

let failures = 0;
const check = (ok, name, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` ${detail}` : ''}`);
  if (!ok) failures++;
};

const coreA = migratePanelLayers({ id:'legacy-A', img:'image-a' });
const coreB = migratePanelLayers({ id:'legacy-B', bg:'focus', img:'image-b' });
check(new Set([...coreA, ...coreB].map(layer => layer.id)).size === coreA.length + coreB.length,
  'core migration namespaces IDs by panel');

const browser = await chromium.launch({ executablePath: chrome });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  const pageErrors = [];
  collectPageErrors(page, pageErrors);
  await page.route(/^https?:/, route => route.abort());
  await page.goto(pathToFileURL(studio).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);

  const imageData = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
    const context = canvas.getContext('2d'); context.fillStyle = '#d33'; context.fillRect(0, 0, 8, 8);
    return canvas.toDataURL('image/png');
  });
  const load = await page.evaluate(async imageData => {
    await KomaAPI.call('applyTemplate', { templateId:'v4' });
    const saved = JSON.parse((await KomaAPI.call('project', { action:'save' })).data);
    const pg = saved.pages[0];
    pg.panels = pg.panels.slice(0, 3);
    pg.objects = [];
    pg.pageLayers = [];
    delete pg.elements;
    const [a, b, c] = pg.panels;
    [a, b].forEach(panel => { delete panel.layers; panel.img = imageData; });
    b.bg = 'focus'; b.bgOp = 40; b.bgFront = false;
    c.layers = [{ id:`legacy:${a.id}:l1`, kind:'tone', tone:'dotM', opacity:100, visible:true }];
    saved.v = 2;
    return KomaAPI.call('project', { action:'load', data:JSON.stringify(saved) });
  }, imageData);
  check(load.ok === true, 'legacy project with two migrated panels loads', JSON.stringify(load.error || ''));

  const migrated = await page.evaluate(() => {
    const [a, b, c] = state.pages[0].panels;
    const ids = state.pages[0].panels.flatMap(panel => panel.layers.map(layer => layer.id));
    state.sel = { kind:'panel', i:0 }; syncInspector();
    const selectedA = state.selLayer;
    state.sel = { kind:'panel', i:1 }; syncInspector();
    const selectedB = state.selLayer;
    const selectedKind = selectedLayer()?.kind;
    state.selLayer = b.layers.find(layer => layer.kind === 'tone').id;
    syncInspector();
    const samePanelSelection = state.selLayer;
    return {
      kindsA:a.layers.map(layer => layer.kind), kindsB:b.layers.map(layer => layer.kind),
      unique:new Set(ids).size === ids.length,
      explicitIdPreserved:c.layers[0].id === `legacy:${a.id}:l1`,
      selectedAIsImage:a.layers.find(layer => layer.id === selectedA)?.kind === 'image',
      selectedBIsImage:b.layers.find(layer => layer.id === selectedB)?.kind === 'image',
      selectedKind, toneSelectionPreserved:samePanelSelection === b.layers.find(layer => layer.kind === 'tone').id,
    };
  });
  check(migrated.unique, 'migrated layer IDs are unique across panels');
  check(migrated.explicitIdPreserved, 'an existing explicit ID is preserved even when it collides with the legacy prefix');
  check(migrated.kindsA.join(',') === 'image' && migrated.kindsB.join(',') === 'tone,image',
    'legacy image and tone layers migrate in order', JSON.stringify(migrated));
  check(migrated.selectedAIsImage && migrated.selectedBIsImage && migrated.selectedKind === 'image',
    'switching panels selects the destination image');
  check(migrated.toneSelectionPreserved, 'a manually selected layer stays selected within the same panel');

  const template = await page.evaluate(async () => {
    const before = Object.fromEntries(state.panels.map(panel => [panel.id, panel.layers.map(layer => layer.id)]));
    const result = await KomaAPI.call('applyTemplate', { templateId:'v4', keepContent:true });
    const after = Object.fromEntries(state.panels.map(panel => [panel.id, panel.layers.map(layer => layer.id)]));
    const same = Object.entries(before).every(([id, ids]) => JSON.stringify(after[id]) === JSON.stringify(ids));
    return { ok:result.ok !== false, same };
  });
  check(template.ok && template.same, 'template carry-over preserves migrated layer IDs');

  const saveLoad = await page.evaluate(async () => {
    const idsBefore = state.pages.map(pg => pg.panels.map(panel => [panel.id, panel.layers.map(layer => layer.id)]));
    const saved = (await KomaAPI.call('project', { action:'save' })).data;
    const loaded = await KomaAPI.call('project', { action:'load', data:saved });
    const idsAfter = state.pages.map(pg => pg.panels.map(panel => [panel.id, panel.layers.map(layer => layer.id)]));
    return { ok:loaded.ok, same:JSON.stringify(idsBefore) === JSON.stringify(idsAfter) };
  });
  check(saveLoad.ok && saveLoad.same, 'current project save/load keeps explicit layer IDs');

  const history = await page.evaluate(async () => {
    const panel = state.panels[1];
    const existing = new Set(state.panels.flatMap(p => p.layers.map(layer => layer.id)));
    const added = await KomaAPI.call('setPanel', {
      panelId:panel.id, layerAction:'add', layer:{ kind:'tone', tone:'dotM' }
    });
    const addedId = added.layer?.id || added.id || state.panels[1].layers.at(-1)?.id;
    const unique = added.ok && !existing.has(addedId) &&
      state.panels.flatMap(p => p.layers).filter(layer => layer.id === addedId).length === 1;
    const undo = await KomaAPI.call('undo');
    const absentAfterUndo = !state.panels[1].layers.some(layer => layer.id === addedId);
    const redo = await KomaAPI.call('undo', { redo:true });
    const restoredAfterRedo = state.panels[1].layers.some(layer => layer.id === addedId);
    return { unique, undo:undo.ok && absentAfterUndo, redo:redo.ok && restoredAfterRedo };
  });
  check(history.unique, 'adding a layer allocates a fresh page-unique ID');
  check(history.undo && history.redo, 'undo/redo preserves the newly allocated layer ID');
  check(pageErrors.length === 0, 'browser reports no page errors', pageErrors.join('; '));
} finally {
  await browser.close();
}

if (failures) process.exit(1);
