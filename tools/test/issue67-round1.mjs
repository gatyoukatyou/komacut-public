/** Issue #67 Round 1 — Critical/High の回帰試験（a〜e）。
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/issue67-round1.mjs
 * - a) 起動直後 undo で2ページ作品が消えない（undo.can===false、undoは状態不変）
 * - b) MUTATING に applySpec/assets が含まれ、単体でセッション保存される
 * - c) pages delete index:99 が BAD_INDEX（別ページを消さない）
 * - d) export 後も redo できる（exportは履歴を汚さない）
 * - e) 並行 setPanel×2 の後 undo 1回で1段だけ戻る（直列化キュー）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { StudioDriver, MUTATING } from '../src/driver.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
if (!process.env.KOMA_STUDIO) process.env.KOMA_STUDIO = path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-issue67-'));
const SESSION = path.join(TMP, '.koma-session.json');
process.env.KOMA_SESSION = SESSION;

const spec2 = { pages: [{ template: 'v4' }, { template: 'v4' }] };
const spec1 = { pages: [{ template: 'v4' }] };
const png1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
const png2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==';

let driver = null;
try {
  console.log('\n--- b) MUTATING に applySpec/assets が含まれる ---');
  check(MUTATING.has('applySpec'), 'MUTATING has applySpec');
  check(MUTATING.has('assets'), 'MUTATING has assets');

  console.log('\n--- a) 起動直後 undo で2ページ作品が消えない ---');
  fs.rmSync(SESSION, { force: true });
  driver = new StudioDriver();
  await driver.open();
  let r = await driver.call('applySpec', spec2);
  check(r.ok !== false && (r.pages === 2 || r.current === 2 || JSON.stringify(r).includes('"pages"')), 'applySpec 2ページが組める', JSON.stringify(r).slice(0, 200));
  let st = await driver.call('state');
  check(st.pages === 2, '2ページ作品ができている', JSON.stringify(st).slice(0, 200));
  await driver.close(); // 保存される（applySpec が MUTATING のため dirty）
  check(fs.existsSync(SESSION), 'applySpec 単体でセッションが保存される', SESSION);
  await driver.page?.catch?.(() => {});
  driver = null;

  // 新プロセス相当：別ドライバで読み直す
  const d2 = new StudioDriver();
  await d2.open();
  driver = d2;
  st = await driver.call('state');
  check(st.pages === 2, '読み直し後も2ページ', JSON.stringify(st).slice(0, 200));
  check(st.undo && st.undo.can === false, '起動直後 state の undo.can===false', JSON.stringify(st.undo));
  const beforeUndo = JSON.stringify(await driver.call('project', { action: 'save' }));
  const u = await driver.call('undo', {});
  const afterUndo = JSON.stringify(await driver.call('project', { action: 'save' }));
  check(u.ok === false && u.error && (u.error.code === 'NOTHING_TO_UNDO' || u.remaining === 0),
    '起動直後 undo は NOTHING_TO_UNDO/remaining:0 相当', JSON.stringify(u).slice(0, 200));
  check(beforeUndo === afterUndo, '起動直後 undo は状態を変えない', `${beforeUndo.length} vs ${afterUndo.length}`);
  st = await driver.call('state');
  check(st.pages === 2, 'undo 後も2ページのまま', JSON.stringify(st).slice(0, 200));
  // 同一プロセス内の balloon add→undo は従来どおり動く
  const pid = st.panels[0].id;
  const n0 = (await driver.call('state', { detail: true })).balloons.length;
  await driver.call('balloon', { action:'add', panelId: pid, type: 'bubble', text: 'issue67-a' });
  const n1 = (await driver.call('state', { detail: true })).balloons.length;
  check(n1 === n0 + 1, 'balloon add で+1', `${n0}→${n1}`);
  const uu = await driver.call('undo', {});
  const n2 = (await driver.call('state', { detail: true })).balloons.length;
  check(uu.ok !== false && n2 === n0, '同一プロセスの undo は戻す', JSON.stringify(uu).slice(0, 160));

  console.log('\n--- b2) assets 単体でもセッション保存される ---');
  // assets add（画像つき）だけで dirty→保存されること
  await driver.call('applySpec', spec1);
  driver.dirty = false;
  const mtime0 = fs.existsSync(SESSION) ? fs.statSync(SESSION).mtimeMs : 0;
  await new Promise(rr => setTimeout(rr, 20));
  const addRes = await driver.call('assets', { action: 'add', src: png1, prompt: 'issue67-b' });
  check(addRes.ok !== false && addRes.id, 'assets add が通る', JSON.stringify(addRes).slice(0, 160));
  check(driver.dirty === true, 'assets add で dirty になる', String(driver.dirty));
  const sv = await driver.saveSession();
  check(sv.ok !== false && fs.existsSync(SESSION), 'assets 単体で保存できる', JSON.stringify(sv).slice(0, 160));
  const saved = JSON.parse(fs.readFileSync(SESSION, 'utf8'));
  check(Array.isArray(saved.assets) && saved.assets.length >= 1, '保存に assets が含まれる', `assets=${saved.assets?.length}`);

  console.log('\n--- c) pages delete index:99 は BAD_INDEX ---');
  await driver.call('applySpec', { pages: [{ template: 'v4' }, { template: 'v4' }, { template: 'v4' }] });
  st = await driver.call('state');
  check(st.pages === 3, '3ページ用意', String(st.pages));
  const del = await driver.call('pages', { action: 'delete', index: 99 });
  check(del.ok === false && del.error && del.error.code === 'BAD_INDEX', 'delete index:99 は BAD_INDEX', JSON.stringify(del).slice(0, 200));
  st = await driver.call('state');
  check(st.pages === 3, '範囲外 delete でページ数は変わらない', String(st.pages));

  console.log('\n--- d) export 後も redo できる ---');
  await driver.call('applySpec', spec1);
  const dPid = (await driver.call('state')).panels[0].id;
  const b0 = (await driver.call('state', { detail: true })).balloons.length;
  await driver.call('balloon', { action:'add', panelId: dPid, type: 'bubble', text: 'issue67-d' });
  await driver.call('undo', {});
  const canRedoBefore = (await driver.call('state')).undo;
  check(canRedoBefore && canRedoBefore.redo === true, 'undo 後に redo 可能', JSON.stringify(canRedoBefore));
  const ex = await driver.call('export', { what: 'png', inline: true });
  check(ex.ok !== false && ex.dataUrl, 'export が通る', JSON.stringify({ ok: ex.ok, bytes: ex.bytes }).slice(0, 160));
  const canRedoAfter = (await driver.call('state')).undo;
  check(canRedoAfter && canRedoAfter.redo === true, 'export 後も redo 可能（履歴を消さない）', JSON.stringify(canRedoAfter));
  const rd = await driver.call('undo', { redo: true });
  check(rd.ok !== false, 'export 後の redo が成功する', JSON.stringify(rd).slice(0, 160));
  const bAfter = (await driver.call('state', { detail: true })).balloons.length;
  check(bAfter === b0 + 1, 'redo で吹き出しが戻る', `${b0}→${bAfter}`);

  console.log('\n--- e) 並行 setPanel×2 の後 undo 1回で1段だけ戻る ---');
  await driver.call('applySpec', spec1);
  const ePid = (await driver.call('state')).panels[0].id;
  // 画像つきで await を挟む経路にし、キュー無しでは履歴が壊れる条件にする
  const [ra, rb] = await Promise.all([
    driver.call('setPanel', { panelId: ePid, prompt: 'issue67-A', imageDataUrl: png1 }),
    driver.call('setPanel', { panelId: ePid, prompt: 'issue67-B', imageDataUrl: png2 }),
  ]);
  check(ra.ok !== false && rb.ok !== false, '並行 setPanel×2 が両方 ok', `${ra.ok} ${rb.ok}`);
  const eDetail = await driver.call('state', { detail: true });
  const ePanel = eDetail.panels[0];
  const layersAfter2 = ePanel.layers.filter(L => L.kind === 'image').length;
  check(layersAfter2 === 2, '画像層が2枚積まれる', `imageLayers=${layersAfter2}`);
  await driver.call('undo', {});
  const eAfter1 = await driver.call('state', { detail: true });
  const layersAfter1 = eAfter1.panels[0].layers.filter(L => L.kind === 'image').length;
  const promptAfter1 = eAfter1.panels[0].prompt;
  check(layersAfter1 === 1, 'undo 1回で1枚だけ戻る（両方は戻らない）', `imageLayers=${layersAfter1} prompt=${promptAfter1}`);
  check(promptAfter1 !== '' || layersAfter1 === 1, 'undo 1回で空の初期状態に戻らない', `prompt=${promptAfter1}`);

  console.log('\n--- f) setPage 部分反映なし・destructive 整合（ついで） ---');
  await driver.call('applySpec', spec1);
  const g0 = (await driver.call('state')).page.gutter;
  const bad = await driver.call('setPage', { gutter: 77, title: 123 });
  check(bad.ok === false && bad.error.code === 'BAD_TITLE', '不正 title は BAD_TITLE', JSON.stringify(bad).slice(0, 160));
  const g1 = (await driver.call('state')).page.gutter;
  check(g1 !== 77, 'BAD_TITLE のとき gutter も適用されない（部分反映なし）', `gutter ${g0}→${g1}`);
  const desc = await driver.call('describe');
  const byName = Object.fromEntries(desc.commands.map(c => [c.name, c]));
  check(byName.applySpec && byName.applySpec.destructive === true, 'applySpec は destructive', JSON.stringify(byName.applySpec));
  const dryDel = await driver.call('reshapePanel', { action: 'delete' }, { dryRun: true });
  check(dryDel.destructive === true, 'reshapePanel delete は destructive', JSON.stringify(dryDel));
  const dryLayers = await driver.call('setPanel', { panelId: ePid, layers: [] }, { dryRun: true });
  check(dryLayers.destructive === true, 'setPanel layers は destructive', JSON.stringify(dryLayers));
} finally {
  try { if (driver) await driver.close({ save: false }); } catch (_) {}
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
