/**
 * 意図しない画像生成の回帰試験。
 *
 * 偽の画像AI（Google generateContent）を立て「何回届いたか」で送信回数を測る。
 * 画面の文言ではなく、実ハンドラ（onkeydown / genPanelImage / genAsset）を通す。
 *
 * 見るもの
 *   - 通常Enter・IME変換確定・キー長押し(repeat)では生成しない
 *   - Ctrl/Cmd + Enter と明示ボタンだけで生成する
 *   - 生成中の多重呼出（ボタン・キー・関数直呼び）で送信は1回だけ
 *   - 成功後・失敗後に再実行できる／失敗時に生成中表示が解除される
 *   - タブを切り替えても生成中の状態が見える
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/image-gen-guard.mjs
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

/* ---- 偽Google。hold 中は応答を保留し、failNext で1回だけ500を返す ---- */
function fakeGoogle() {
  const reqs = [], waiting = [];
  let hold = false, fail = false;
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
      const finish = () => {
        if (fail) {
          fail = false;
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
           failNext(){ fail = true; } };
}

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const aiCfg = base => ({
  keepTpl: true,
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov: 'google', model: 'fake-img', key: 'test-key', base },
  noText: true, avoidIP: true
});

async function openStudio(browser, fileURL, cfg) {
  const page = await browser.newPage();
  page.on('pageerror', e => console.log('  PAGEERROR', e.message));
  await page.goto(fileURL);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), cfg);
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // file:// では、OpenAI互換以外の提供元に保存された接続先（base）を、読み込みで捨てる（#234。画面の外から書かれたものとみなす）。
  // 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
  await page.evaluate(c => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: c.image.prov, model: c.image.model, apiKey: c.image.key, base: c.image.base }), cfg);
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));
  return page;
}

// #p-edit に keydown を送る。composing / kc229 / repeat を任意で付ける
const press = (page, init) => page.evaluate(i => {
  const inp = document.getElementById('p-edit');
  const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true,
    ctrlKey: !!i.ctrl, metaKey: !!i.meta, repeat: !!i.repeat });
  if (i.composing) Object.defineProperty(e, 'isComposing', { value: true });
  if (i.kc229) Object.defineProperty(e, 'keyCode', { value: 229 });
  inp.dispatchEvent(e);
  return true;
}, init);

const idle = page => page.waitForFunction(() => !GEN.panel && !GEN.asset, null, { timeout: 30000 });
const pill = page => page.evaluate(() => {
  const e = document.getElementById('gen-pill');
  return { hidden: e.hidden, cls: e.className, text: e.textContent };
});
const panelBusy = page => page.evaluate(() => ({
  busy: GEN.panel, disabled: document.getElementById('p-gen').disabled,
  msg: document.getElementById('p-gen-msg').textContent }));
const pause = ms => new Promise(r => setTimeout(r, ms));

const g = fakeGoogle();
await new Promise(r => g.server.listen(0, '127.0.0.1', r));
const port = g.server.address().port;
const browser = await chromium.launch({ executablePath: CHROME });
const page = await openStudio(browser, 'file://' + STUDIO, aiCfg(`http://127.0.0.1:${port}`));

// コマにプロンプトを入れ、選択中にしてインスペクタを表示する
await page.evaluate(async () => {
  await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
  const st = await KomaAPI.call('state');
  await KomaAPI.call('setPanel', { panelId: st.panels[0].id, prompt: 'a cat sitting' });
  window.Studio.state.sel = { kind: 'panel', i: 0 };
  showTab('sel');
  syncInspector();
});
check(await page.evaluate(() => !document.getElementById('p-gen').disabled), '前提：明示ボタンが押せる（画像AI設定済み）');

console.log('\n--- 1. 通常Enter・IME確定・キー長押しでは生成しない ---');
{
  let n = g.reqs.length;
  await press(page, {}); await pause(250);
  check(g.reqs.length === n, '通常のEnterでは送信しない', `送信=${g.reqs.length - n}`);

  n = g.reqs.length;
  await press(page, { ctrl: true, composing: true }); await pause(250);
  check(g.reqs.length === n, 'IME変換中/確定（isComposing）では送信しない', `送信=${g.reqs.length - n}`);

  n = g.reqs.length;
  await press(page, { ctrl: true, kc229: true }); await pause(250);
  check(g.reqs.length === n, 'IME確定相当（keyCode 229）では送信しない', `送信=${g.reqs.length - n}`);

  n = g.reqs.length;
  await press(page, { ctrl: true, repeat: true }); await pause(250);
  check(g.reqs.length === n, 'キー長押し（repeat）では送信しない', `送信=${g.reqs.length - n}`);
}

console.log('\n--- 2. 明示ボタン／Ctrl+Enter（Cmd+Enter）で1回だけ生成する ---');
{
  let n = g.reqs.length;
  await page.evaluate(() => document.getElementById('p-gen').click());
  await idle(page);
  check(g.reqs.length === n + 1, '明示ボタンで1回だけ送信する', `送信=${g.reqs.length - n}`);

  await page.evaluate(() => { document.getElementById('p-edit').value = 'make it blue'; });
  n = g.reqs.length;
  await press(page, { ctrl: true });
  await idle(page);
  check(g.reqs.length === n + 1, 'Ctrl+Enter で1回だけ描き直す', `送信=${g.reqs.length - n}`);

  n = g.reqs.length;
  await press(page, { meta: true });
  await idle(page);
  check(g.reqs.length === n + 1, 'Cmd+Enter（metaKey）でも1回だけ描き直す', `送信=${g.reqs.length - n}`);
}

console.log('\n--- 2b. 有効な絵と指示がある状態でも通常Enter/IME/長押しでは送信しない ---');
{
  await page.evaluate(() => { document.getElementById('p-edit').value = 'make the cat orange'; syncInspector(); });
  const cond = await page.evaluate(() => ({
    hasImg: panelHasImage(Studio.state.panels[0]),
    val: document.getElementById('p-edit').value }));
  check(cond.hasImg && cond.val.length > 0, '前提：絵と指示が入っている（描き直しが有効な状態）', JSON.stringify(cond));

  let n = g.reqs.length;
  await press(page, {}); await pause(200);
  check(g.reqs.length === n, '有効な状態でも通常Enterは送信しない', `送信=${g.reqs.length - n}`);
  await press(page, { ctrl: true, composing: true }); await pause(200);
  check(g.reqs.length === n, '有効な状態でもIME確定は送信しない', `送信=${g.reqs.length - n}`);
  await press(page, { ctrl: true, kc229: true }); await pause(200);
  check(g.reqs.length === n, '有効な状態でもkeyCode229は送信しない', `送信=${g.reqs.length - n}`);
  await press(page, { ctrl: true, repeat: true }); await pause(200);
  check(g.reqs.length === n, '有効な状態でも長押し(repeat)は送信しない', `送信=${g.reqs.length - n}`);
  await press(page, { ctrl: true }); await idle(page);
  check(g.reqs.length === n + 1, '対照：有効な状態ではCtrl+Enterで1回だけ送信する', `送信=${g.reqs.length - n}`);
}

console.log('\n--- 3. 生成中の多重呼出は1回だけ／状態表示・解除 ---');
{
  g.hold(true);
  const n = g.reqs.length;
  await page.evaluate(() => {
    genPanelImage(false);   // ボタン相当
    genPanelImage(false);   // 連打相当
    genPanelImage(true);    // キー相当（描き直し）
  });
  await pause(300);
  const b = await panelBusy(page);
  const pl = await pill(page);
  check(g.reqs.length === n + 1, '生成中の多重呼出でも送信は1回だけ', `送信=${g.reqs.length - n}`);
  check(b.busy && b.disabled, '生成中は入口ガードが立ち、ボタンも無効', JSON.stringify(b));
  check(!pl.hidden && pl.cls === 'busy', '生成中はヘッダーに状態が出る', JSON.stringify(pl));
  g.release(); await idle(page);
  check(g.reqs.length === n + 1, '生成完了まで送信は増えない', `送信=${g.reqs.length - n}`);

  let m = g.reqs.length;
  await page.evaluate(() => document.getElementById('p-gen').click());
  await idle(page);
  check(g.reqs.length === m + 1, '成功後に再実行できる', `送信=${g.reqs.length - m}`);
}

console.log('\n--- 4. 失敗時はエラーを出して解除し、再実行できる ---');
{
  g.failNext();
  const n = g.reqs.length;
  await page.evaluate(() => document.getElementById('p-gen').click());
  await idle(page); await pause(150);
  const b = await panelBusy(page);
  const pl = await pill(page);
  check(g.reqs.length === n + 1 && /⚠/.test(b.msg), '失敗時はエラーを表示する', b.msg);
  check(!b.busy && !b.disabled, '失敗時は入口ガードとボタンを解除する', JSON.stringify(b));
  check(pl.cls === 'err' || pl.hidden, '失敗時は生成中表示を解除する', JSON.stringify(pl));

  const m = g.reqs.length;
  await page.evaluate(() => document.getElementById('p-gen').click());
  await idle(page);
  check(g.reqs.length === m + 1, '失敗後に再実行できる', `送信=${g.reqs.length - m}`);
}

console.log('\n--- 5. タブを切り替えても生成中の状態が見える ---');
{
  g.hold(true);
  await page.evaluate(() => { genPanelImage(false); showTab('asset'); });
  await pause(300);
  const pl = await pill(page);
  check(!pl.hidden && pl.cls === 'busy', 'タブ切替後も生成中表示が見える', JSON.stringify(pl));
  g.release(); await idle(page);
}

console.log('\n--- 6. 素材生成も多重呼出で1回だけ送信する ---');
{
  await page.evaluate(() => { showTab('asset'); document.getElementById('asset-prompt').value = 'a dog'; });
  g.hold(true);
  const n = g.reqs.length;
  await page.evaluate(() => { genAsset(); genAsset(); });
  await pause(300);
  check(g.reqs.length === n + 1, '素材生成中の多重呼出でも送信は1回だけ', `送信=${g.reqs.length - n}`);
  g.release(); await page.waitForFunction(() => !GEN.asset);
}

console.log('\n--- 7. コマ生成と素材生成が重なっても、片方の完了で「生成中」を消さない ---');
{
  await page.evaluate(() => {
    showTab('asset');
    document.getElementById('asset-prompt').value = 'a bird';
    document.getElementById('asset-kind').value = 'still';
    window.Studio.state.sel = { kind: 'panel', i: 0 };
  });
  g.hold(true);
  const n = g.reqs.length;
  await page.evaluate(() => { genPanelImage(false); genAsset(); });
  await page.waitForFunction(() => GEN.active === 2, null, { timeout: 5000 });
  let pl = await pill(page);
  check(!pl.hidden && pl.cls === 'busy', '同時生成中は「生成中」を出す', JSON.stringify(pl));
  check(g.reqs.length === n + 2, 'コマ生成と素材生成がそれぞれ1回送信する', `送信=${g.reqs.length - n}`);

  g.releaseOne();                                   // 先に片方だけ完了させる
  await page.waitForFunction(() => GEN.active === 1, null, { timeout: 5000 });
  await pause(120);
  pl = await pill(page);
  check(!pl.hidden && pl.cls === 'busy', '片方の完了後も、もう片方が動いていれば「生成中」を維持する', JSON.stringify(pl));

  g.releaseOne();                                   // 残りも完了させる
  await page.waitForFunction(() => GEN.active === 0, null, { timeout: 5000 });
  await pause(120);
  pl = await pill(page);
  check(!pl.hidden && (pl.cls === 'ok' || pl.cls === 'err'), '両方の完了後に結果表示へ切り替わる', JSON.stringify(pl));
}

await browser.close();
await new Promise(r => g.server.close(r));
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
