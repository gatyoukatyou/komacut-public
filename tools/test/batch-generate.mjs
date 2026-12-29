/**
 * 全コマ一括生成の回帰試験（#20 後続要望）。
 *
 * 偽の画像AI（Google generateContent）を立て「何回・どの順で届いたか」で確かめる。
 * 画面の文言ではなく、GUIと同じ入口（assets action:batchStart / batchStop）を通す。
 *
 * 見るもの
 *   - 対象は「現在ページの画像なし・promptあり」だけ（画像ありは対象外と表示）
 *   - 1コマずつ順次（並列に呼ばない）／呼出は1コマ1回
 *   - 進捗が state の batch に出る
 *   - 失敗しても続行し、失敗コマだけ記録する
 *   - 失敗だけ再試行（成功済みは呼び直さない）
 *   - 停止は実行中の1コマが終わってから効く
 *   - 画像AI未設定なら開始しない
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/batch-generate.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const REPLY_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

/* ---- 偽Google。hold 中は応答を保留し、failAt(n) で n回目の要求だけ500を返す ---- */
function fakeGoogle() {
  const reqs = [], waiting = [], fail = new Set();
  let hold = false;
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
        'Access-Control-Allow-Private-Network': 'true' });
      return res.end();
    }
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      reqs.push({ url: req.url, body: raw });
      const n = reqs.length;
      const finish = () => {
        if (fail.has(n)) {
          fail.delete(n);
          res.writeHead(500, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'boom' } }));
        }
        res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ candidates: [{ content: { role: 'model',
          parts: [{ inlineData: { mimeType: 'image/png', data: REPLY_B64 } }] }, finishReason: 'STOP' }] }));
      };
      if (hold) waiting.push(finish); else finish();
    });
  });
  return { reqs, server, hold(v){ hold = v; },
           release(){ hold = false; while (waiting.length) waiting.shift()(); },
           releaseOne(){ const f = waiting.shift(); if (f) f(); },
           pending(){ return waiting.length; },
           failAt(n){ fail.add(n); } };
}

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const aiCfg = base => ({
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov: 'google', model: 'fake-img', key: 'test-key', base },
  noText: true, avoidIP: true
});

async function openStudio(browser, cfg) {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('  PAGEERROR', e.message));
  await page.goto('file://' + STUDIO);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), cfg);
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // file:// では、保存領域のキーと接続先（base）を、どの提供元でも使わない（#234・#255。画面の外から書かれたものと見分けられない）。
  // 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
  await page.evaluate(c => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: c.image.prov, model: c.image.model, apiKey: c.image.key, base: c.image.base }), cfg);
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));
  return page;
}

const idle = page => page.waitForFunction(() => typeof GEN!=='undefined' && !GEN.batch && !batchGen.running, null, { timeout: 30000 });
const pause = ms => new Promise(r => setTimeout(r, ms));
// Node 側の述語を待つ（偽サーバーの状態はブラウザから見えないため）
const waitNode = async (fn, timeout = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (fn()) return true; await pause(40); }
  throw new Error('waitNode timeout');
};
const batchState = page => page.evaluate(() => ({
  running: batchGen.running, total: batchGen.total, current: batchGen.current,
  done: batchGen.done.length, failed: batchGen.failed.map(f=>f.code),
  stopped: batchGen.stopped, msg: document.getElementById('batch-msg').textContent,
  startDisabled: document.getElementById('batch-start').disabled,
  stopDisabled: document.getElementById('batch-stop').disabled,
  list: document.getElementById('batch-list').textContent }));

// 4コマにプロンプトを入れ、コマ0には画像を直接置く（画像AIを呼ばない）
async function setupFour(page) {
  await page.evaluate(async (b64) => {
    await KomaAPI.call('applyTemplate', { templateId:'v4', keepContent:false });
    const st = await KomaAPI.call('state');
    for (let i=0;i<st.panels.length;i++)
      await KomaAPI.call('setPanel', { panelId: st.panels[i].id, prompt: `panel ${i+1} cat` });
    const p = Studio.state.panels[0];
    p.layers = p.layers || [];
    p.layers.push({ id:'batch-img-0', kind:'image', src:'data:image/png;base64,'+b64,
                    sx:0, sy:0, scale:100, rot:0, opacity:100, visible:true, speed:1, offset:0, clip:true });
  }, REPLY_B64);
}

const g = fakeGoogle();
await new Promise(r => g.server.listen(0, '127.0.0.1', r));
const port = g.server.address().port;
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ executablePath: CHROME });
const page = await openStudio(browser, aiCfg(base));

console.log('\n--- 1. 対象は「画像なし・promptあり」だけ ---');
{
  await setupFour(page);
  const plan = await page.evaluate(() => planBatch(false));
  check(plan.all.length === 4, '対象判定は全コマを見る', JSON.stringify(plan.all.map(t=>t.status)));
  check(plan.all[0].status === 'has-image', '画像ありのコマは has-image', JSON.stringify(plan.all[0]));
  check(plan.targets.length === 3 && plan.targets.map(t=>t.index).join(',') === '2,3,4',
        '画像なし・promptありの3コマだけが対象', JSON.stringify(plan.targets.map(t=>t.index)));

  await page.evaluate(() => renderBatchPanel(planBatch(false)));
  const b = await batchState(page);
  check(/コマ 1/.test(b.list) && /画像あり/.test(b.list), '一覧に「画像あり」を出す', b.list);
  check(/対象3コマ・呼出3回/.test(b.msg), '開始前にコマ数と回数を出す', b.msg);
}

console.log('\n--- 2. 1コマずつ順次（並列に呼ばない）／1コマ1回 ---');
{
  g.hold(true);
  const n = g.reqs.length;
  const res = await page.evaluate(() => KomaAPI.call('assets', { action:'batchStart' }));
  check(res.ok && res.started === true && res.total === 3, 'batchStart は開始だけ返す', JSON.stringify(res));
  await page.waitForFunction(() => batchGen.running, null, { timeout: 5000 });
  await waitNode(() => g.pending() === 1);
  check(g.pending() === 1, '同時に保持される要求は1件（並列に呼ばない）', `pending=${g.pending()}`);

  let st = await batchState(page);
  check(st.running && st.total === 3 && st.current === 1, '進捗は state の batch に出る', JSON.stringify(st));
  check(st.startDisabled, '実行中は「まとめて生成」を無効にする', JSON.stringify(st));

  g.releaseOne();                                   // 1件目完了 → 2件目が飛ぶ
  await page.waitForFunction(() => batchGen.done.length === 1 || !batchGen.running, null, { timeout: 5000 });
  await waitNode(() => g.pending() === 1 || g.reqs.length >= n + 3);
  await pause(100);
  st = await batchState(page);
  check(st.done === 1 && st.current === 2, '1件ずつ順に進む', JSON.stringify(st));

  g.release(); await idle(page);
  st = await batchState(page);
  check(g.reqs.length === n + 3, '送信は1コマ1回（合計3回）', `送信=${g.reqs.length - n}`);
  check(st.done === 3 && st.failed.length === 0, '全件成功で完了する', JSON.stringify(st));
  check(/結果：3件成功、0件失敗/.test(st.msg), '結果を表示する', st.msg);
  check(!st.running, '完了後は実行中を解除する', JSON.stringify(st));
  // 送った順に各コマのプロンプトが入っている
  const bodies = g.reqs.slice(n).map(r => (JSON.parse(r.body).contents?.[0]?.parts?.[0]?.text) || '');
  check(bodies.every((b,i)=>b.includes(`panel ${i+2} cat`)), '2→3→4コマの順に送る', JSON.stringify(bodies));
}

console.log('\n--- 3. 失敗しても続行し、失敗コマだけ記録する ---');
{
  await setupFour(page);
  const n = g.reqs.length;
  g.failAt(n + 2);                                  // 2件目だけ失敗させる
  await page.evaluate(() => KomaAPI.call('assets', { action:'batchStart' }));
  await idle(page); await pause(120);
  const st = await batchState(page);
  check(g.reqs.length === n + 3, '失敗しても残りを続行する', `送信=${g.reqs.length - n}`);
  check(st.done === 2 && st.failed.length === 1, '成功2件・失敗1件で完了する', JSON.stringify(st));
  check(/失敗だけ再試行できます/.test(st.msg), '失敗の再試行を案内する', st.msg);
  await page.evaluate(() => renderBatchPanel(planBatch(false)));
  const st2 = await batchState(page);
  check(st2.stopDisabled, '完了後は停止ボタンが無効', JSON.stringify(st2));
}

console.log('\n--- 4. 失敗だけ再試行（成功済みは呼び直さない） ---');
{
  const n = g.reqs.length;
  const res = await page.evaluate(() => KomaAPI.call('assets', { action:'batchStart', retry:true }));
  check(res.ok && res.started === true && res.total === 1, '再試行の対象は失敗した1コマだけ', JSON.stringify(res));
  await idle(page); await pause(120);
  const st = await batchState(page);
  check(g.reqs.length === n + 1, '再試行で送るのは1回だけ', `送信=${g.reqs.length - n}`);
  check(st.done === 1 && st.failed.length === 0, '再試行成功で失敗が消える', JSON.stringify(st));
}

console.log('\n--- 5. 停止は実行中の1コマが終わってから効く ---');
{
  await setupFour(page);
  g.hold(true);
  const n = g.reqs.length;
  await page.evaluate(() => KomaAPI.call('assets', { action:'batchStart' }));
  await page.waitForFunction(() => batchGen.running, null, { timeout: 5000 });
  await waitNode(() => g.pending() === 1);
  const stopRes = await page.evaluate(() => KomaAPI.call('assets', { action:'batchStop' }));
  check(stopRes.ok && stopRes.stopping === true, 'batchStop は停止要求を受け付ける', JSON.stringify(stopRes));
  await pause(150);
  const during = await batchState(page);
  check(during.current === 1, '停止要求後も実行中の1コマは続く', JSON.stringify(during));

  g.release(); await idle(page);
  const st = await batchState(page);
  check(g.reqs.length === n + 1, '停止後は次のコマを始めない', `送信=${g.reqs.length - n}`);
  check(st.stopped && st.done === 1, '途中で止めたことを記録する', JSON.stringify(st));
  check(/途中で停止しました/.test(st.msg), '停止を表示する', st.msg);

  const again = await page.evaluate(() => KomaAPI.call('assets', { action:'batchStop' }));
  check(!again.ok && again.error.code === 'NOT_RUNNING', '実行中でない停止はエラー', JSON.stringify(again));
}

console.log('\n--- 6. 対象が無いときは開始しない ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
  });
  const res = await page.evaluate(() => KomaAPI.call('assets', { action:'batchStart' }));
  check(res.ok && res.started === false && res.total === 0, '対象0件なら started:false', JSON.stringify(res));
}

console.log('\n--- 7. 画像AI未設定なら開始しない ---');
{
  const page2 = await openStudio(browser, {
    text: { prov: 'anthropic', model: '', key: '', base: '' },
    image: { prov: 'google', model: '', key: '', base: '' }, noText: true, avoidIP: true });
  await setupFour(page2);
  const res = await page2.evaluate(() => KomaAPI.call('assets', { action:'batchStart' }));
  check(!res.ok && res.error.code === 'NO_IMAGE_AI', '画像AI未設定では開始しない', JSON.stringify(res));
  const st = await batchState(page2);
  // #158 の2本目：鍵が無くても道具は押せるままにし、押したら AI設定を開いて案内する（ai-need-158.mjs が見る）。操作層からは画面を開かない
  const open = await page2.evaluate(() => !document.getElementById('ai-modal').hidden);
  check(!st.startDisabled && !open, '画像AI未設定でも開始ボタンは押せる。操作層から呼んだときは AI設定を開かない', JSON.stringify({ ...st, open }));
  await page2.close();
}

await browser.close();
await new Promise(r => g.server.close(r));
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
