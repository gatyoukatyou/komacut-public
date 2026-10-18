/** Untrusted AI plans must be rejected before changing the work or Undo history. */
import assert from 'node:assert/strict';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM });
try {
  const page = await browser.newPage({ locale: 'ja-JP' });
  const errors = [];
  collectPageErrors(page, errors);
  await page.goto(url.pathToFileURL(studio).href);
  await page.evaluate(() => KOMA_READY);
  const result = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    const added = await KomaAPI.call('balloon', { action: 'add', panelId, type: 'bubble', text: '既存の台詞' });
    if (!added.ok) return { setup: added };
    const cases = [
      { panels: [] },
      { panels: [{ prompt: 'test', lines: { bad: 'shape' } }] },
      { panels: [{ prompt: 'test', lines: [null] }] },
      { panels: [null] },
      { panels: [{ prompt: 42, lines: [] }] },
      { panels: [{ prompt: 'test', lines: [{ kind: 'bubble', text: { bad: 'shape' } }] }] },
      { panels: [{ prompt: 'test', lines: Array.from({ length: 101 }, () => ({ text: 'a' })) }] },
      { panels: Array.from({ length: 65 }, () => ({ prompt: 'a' })) },
    ];
    const before = snapshot(), undo = undoStack.length;
    const results = [];
    for (const plan of cases) {
      const api = await KomaAPI.call('applyPlan', { keepTemplate: true, ...plan });
      results.push({ code: api.error?.code, same: snapshot() === before,
        undoSame: undoStack.length === undo, objects: state.objects.length });
    }
    const gui = applyPlan(cases[0], true);
    return { results, gui: { code: gui.error?.code, same: snapshot() === before,
      undoSame: undoStack.length === undo }, objects: state.objects.map(o => o.text) };
  });
  assert.ok(!result.setup, JSON.stringify(result));
  assert.deepEqual(result.results.map(x => x.code),
    ['BAD_PLAN', 'BAD_PLAN', 'BAD_PLAN', 'BAD_PLAN', 'BAD_PLAN', 'BAD_PLAN', 'TOO_MANY_LINES', 'TOO_MANY_PANELS']);
  assert.ok(result.results.every(x => x.same && x.undoSame && x.objects === 1), JSON.stringify(result));
  assert.deepEqual(result.gui, { code: 'BAD_PLAN', same: true, undoSame: true });
  assert.deepEqual(result.objects, ['既存の台詞']);
  assert.deepEqual(errors, []);
  console.log('PASS: malformed AI plans leave the work and Undo unchanged in GUI and API paths');
} finally {
  await browser.close();
}
