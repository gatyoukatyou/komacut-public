/**
 * #262：画面から ChatGPT のプランを使う（koma serve で開いた画面・本物のブラウザ）。
 *
 * 偽の認証サーバーと偽の Responses（lib/fake-siwc.mjs）に向けた koma serve を、Chromium で開いて確かめる。
 *   A. 提供元に「ChatGPT のプラン」がある。選ぶとキーの欄が消え、Continue with ChatGPT が出る
 *   B. ボタンで別のタブに認証の画面が開き、戻ると「サインイン中」。初回の説明は1回だけ（読み込み直しても出ない）
 *   C. Using ChatGPT plan と Manage usage が、モデルの欄と「テーマから全部組み立てる」の近くに出る
 *   D. 「テーマから全部組み立てる」が ChatGPT のプランで構成を入れる。操作層（aiStatus・applyPlan）も同じ
 *   E. 利用上限では「Manage usage」を主な操作にした案内を出す
 *   F. サインアウト
 *   G. 画面（ページの要求・保存領域・DOM）にトークンが出ない。外部へは何も送らない
 *   H. HTML を直接開いた版・トークンの無い URL では使えないことを示し、何も送らない
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/chatgpt-plan-ui-262.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';
import { startFakeSiwc } from './lib/fake-siwc.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : '  → ' + detail}`); if (!ok) failures++; };
const section = s => console.log(`\n--- ${s} ---`);

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.log('SKIP（Chromium が無い）'); process.exit(0); }

const fake = await startFakeSiwc();
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-siwc-ui-'));
const s = createServer({ studio: STUDIO, chatgpt: { configDir, authBase: fake.base, apiBase: fake.apiBase, issuer: fake.issuer } });
const addr = await s.listen(0);
const BASE = `http://127.0.0.1:${addr.port}`;
const browser = await chromium.launch({ executablePath: CHROME });
const errs = [];
const external = [], pageReqs = [];

async function openServe(ctx, url){
  const page = await ctx.newPage();
  collectPageErrors(page, errs);
  page.on('request', r => { pageReqs.push({ url: r.url(), headers: r.headers(), body: (() => { try { return r.postData() || ''; } catch (_) { return ''; } })() }); });
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  return page;
}
const waitFor = (page, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms });
const vis = (page, id) => page.evaluate(id => { const e = document.getElementById(id); if (!e) return false; const r = e.getBoundingClientRect(); return !e.closest('[hidden]') && getComputedStyle(e).display !== 'none' && r.width > 0 && r.height > 0; }, id);

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' });
  // 外への要求は止めて数える（偽サーバーと koma serve は 127.0.0.1。書体の取得は数えない）
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => { const u = r.request().url(); if (!/fonts\.(googleapis|gstatic)\.com/.test(u)) external.push(u); r.abort(); });
  let page = await openServe(ctx, `${BASE}/?token=${encodeURIComponent(s.token)}`);
  await waitFor(page, () => SYNC.on === true);

  section('A. 提供元とカード');
  {
    const opts = await page.evaluate(() => [...document.querySelectorAll('#ai-t-prov option')].map(o => o.value));
    check(opts.includes('chatgpt'), '構成AIの提供元に chatgpt がある', JSON.stringify(opts));
    const imgOpts = await page.evaluate(() => [...document.querySelectorAll('#ai-i-prov option')].map(o => o.value));
    check(!imgOpts.includes('chatgpt'), '画像AIの提供元には無い（画像生成は未対応）', JSON.stringify(imgOpts));
    await page.click('#btn-ai-cfg');
    await page.selectOption('#ai-t-prov', 'chatgpt');
    await waitFor(page, () => /サインインしていません/.test(document.getElementById('cgpt-state').textContent));
    check(await vis(page, 'ai-cgpt') && await vis(page, 'cgpt-signin'), 'ChatGPT の欄と Continue with ChatGPT が出る');
    check(await page.textContent('#cgpt-signin') === 'Continue with ChatGPT', 'ボタンの文字は公式どおり', await page.textContent('#cgpt-signin'));
    check(!(await vis(page, 'row-t-key')) && !(await vis(page, 'ai-t-keynote')) && !(await vis(page, 'ai-t-clear')), 'キーの欄・キーの注意・キーを消去は出さない');
    check(!(await vis(page, 'cgpt-signout')) && !(await vis(page, 'cgpt-using')), 'サインイン前はサインアウトと Using ChatGPT plan を出さない');
    const st = await page.evaluate(() => KomaAPI.call('aiStatus', {}));
    check(st.ok && st.text.provider === 'chatgpt' && st.text.configured === false && st.chatgpt.available && !st.chatgpt.signedIn, '操作層：提供元は chatgpt・まだ使えない', JSON.stringify(st.chatgpt));
  }

  section('B. サインイン（別のタブ）と初回の説明');
  {
    // 本物の認証サーバーの遅さを再現する（画面は 1.5 秒ごとに見に来る。交換の途中に当たっても、最後は「サインイン中」になる）
    fake.opts.tokenDelayMs = 3500;
    const popupP = ctx.waitForEvent('page');
    await page.click('#cgpt-signin');
    const popup = await popupP;
    await popup.waitForURL(/\/auth\/callback\?/, { timeout: 15000 });
    await popup.waitForLoadState();
    check(/サインインしました/.test(await popup.textContent('body')), '別のタブで認証し、戻り先に「サインインしました」', (await popup.textContent('body')).slice(0, 80));
    check(await popup.evaluate(() => window.opener === null), '認証のタブから元の画面を触れない（opener なし）');
    const a = fake.log.authorize.at(-1);
    check(a.client_id === 'dynamic_agent_client' && a.redirect_uri === `http://127.0.0.1:${addr.port}/auth/callback`, '認証の問い：初回登録・127.0.0.1 の戻り先', JSON.stringify({ c: a.client_id, r: a.redirect_uri }));
    await popup.close();
    fake.opts.tokenDelayMs = 0;
    const stateTxt = await waitFor(page, () => { const t = document.getElementById('cgpt-state').textContent; return /サインイン中：/.test(t) && t; }).then(h => h.jsonValue());
    check(stateTxt === 'サインイン中：user@example.com', '元の画面が「サインイン中：user@example.com」に変わる', stateTxt);
    await waitFor(page, () => !document.getElementById('cgpt-welcome').hidden);
    check(/ChatGPT のプランを使っています/.test(await page.textContent('#cgpt-welcome')) && /You're using your ChatGPT plan/.test(await page.textContent('#cgpt-welcome')),
          '初回の説明（You\'re using your ChatGPT plan）が出る');
    check(await page.getAttribute('#cgpt-welcome a', 'href') === 'https://chatgpt.com/settings/usage', '初回の説明に Manage usage（ChatGPT の利用状況の設定）');
    await page.click('#cgpt-welcome-ok');
    await waitFor(page, () => document.getElementById('cgpt-welcome').hidden && CGPT.st && CGPT.st.welcomed);
    const acc = fs.readdirSync(path.join(configDir, 'chatgpt', 'accounts')).filter(f => f.endsWith('.json'));
    check(acc.length === 1 && JSON.parse(fs.readFileSync(path.join(configDir, 'chatgpt', 'accounts', acc[0]), 'utf8')).welcomed === true,
          '「わかりました」で閉じ、出したことを koma serve に記録する');
    // 読み込み直しても、初回の説明は出ない
    await page.reload(); await page.evaluate(() => window.KOMA_READY);
    await waitFor(page, () => SYNC.on === true && CGPT.st && CGPT.st.signedIn);
    await page.waitForTimeout(400);
    check(await page.evaluate(() => document.getElementById('cgpt-welcome').hidden), '読み込み直しても、初回の説明は出ない');
  }

  section('C. 使用中の表示');
  {
    await page.click('#btn-ai-cfg');
    await waitFor(page, () => !document.getElementById('cgpt-using').hidden);
    check(await vis(page, 'cgpt-using') && /Using ChatGPT plan/.test(await page.textContent('#cgpt-using')), 'モデルの欄の近くに Using ChatGPT plan');
    check(await page.getAttribute('#cgpt-using a', 'href') === 'https://chatgpt.com/settings/usage', 'Manage usage は ChatGPT の利用状況の設定へ');
    check(await vis(page, 'cgpt-signout') && !(await vis(page, 'cgpt-signin')), 'サインイン中はサインアウトを出し、Continue は隠す');
    check(await page.evaluate(() => !document.getElementById('cgpt-using-run').hidden), '「テーマから全部組み立てる」の下にも Using ChatGPT plan');
    // モデルの一覧
    await page.click('#ai-t-models-btn');
    await waitFor(page, () => document.querySelectorAll('#ai-t-models option').length === 2);
    const models = await page.evaluate(() => [...document.querySelectorAll('#ai-t-models option')].map(o => o.value));
    check(JSON.stringify(models) === '["gpt-fake-1","gpt-fake-2"]', '一覧取得は ChatGPT のアカウントのモデル（visibility:list だけ）', JSON.stringify(models));
    const st = await page.evaluate(() => KomaAPI.call('aiStatus', {}));
    check(st.text.configured && st.chatgpt.signedIn && st.chatgpt.plan && st.chatgpt.email === 'user@example.com' && !st.text.keyMask, '操作層：構成AIは使える・キーは無い', JSON.stringify(st));
    await page.click('#ai-close');
  }

  section('D. ChatGPT のプランで構成を作る');
  {
    const n = await page.evaluate(() => state.panels.length);
    fake.opts.reply = JSON.stringify({ panels: Array.from({ length: n }, (_, i) => ({ prompt:`背景${i + 1}`, lines:[{ kind:'bubble', text:`セリフ${i + 1}` }] })) });
    await page.evaluate(() => { document.getElementById('btn-names').click(); document.getElementById('ai-theme-fold').open = true; });
    await page.fill('#ai-theme', '締切前日の会社員');
    const r0 = fake.log.responses.length;
    await page.click('#ai-run');
    await waitFor(page, () => /構成を入れました/.test(document.getElementById('ai-run-msg').textContent));
    const sent = fake.log.responses.at(-1);
    check(fake.log.responses.length === r0 + 1 && sent.body.stream === true && sent.body.store === false && /締切前日の会社員/.test(sent.body.input[0].content) && sent.body.instructions.length > 50,
          '「テーマから全部組み立てる」は ChatGPT のプランで送る（stream・store:false・指示は instructions）');
    const lines = await page.evaluate(() => state.panels.map(p => (state.objects || []).filter(o => o.panel === p.id || o.pid === p.id).length));
    const prompts = await page.evaluate(() => state.panels.map(p => p.prompt));
    check(prompts.every((p, i) => p === `背景${i + 1}`), '答えの構成がコマに入る', JSON.stringify(prompts) + ' ' + JSON.stringify(lines));
    const viaApi = await page.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'操作層から' }));
    check(viaApi.ok && viaApi.plan.panels.length === n, '操作層の applyPlan action:"plan" も ChatGPT のプランで作れる', JSON.stringify(viaApi).slice(0, 160));
    fake.opts.reply = null;
    const t = await page.evaluate(async () => { document.getElementById('btn-ai-cfg').click(); document.getElementById('ai-t-test').click();
      for (let i = 0; i < 100; i++){ await new Promise(r => setTimeout(r, 100)); const m = document.getElementById('ai-t-msg').textContent; if (/つながりました|⚠/.test(m)) return m; } return 'timeout'; });
    check(/つながりました/.test(t), '接続テストも ChatGPT のプランで通る', t);
    await page.click('#ai-close');
  }

  section('E. 利用上限');
  {
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', model:'limit' }));
    await page.fill('#ai-theme', '上限');
    await page.click('#ai-run');
    await waitFor(page, () => !document.getElementById('cgpt-limit').hidden);
    const box = await page.textContent('#cgpt-limit');
    check(/利用上限に達しました/.test(box), '利用上限の案内が出る', box.slice(0, 80));
    const first = await page.evaluate(() => { const b = document.querySelector('#cgpt-limit .cgpt-btns').firstElementChild; return { tag: b.tagName, text: b.textContent.trim(), href: b.getAttribute('href'), cls: b.className }; });
    check(first.tag === 'A' && first.text === 'Manage usage' && first.href === 'https://chatgpt.com/settings/usage' && /\bb1\b/.test(first.cls),
          '主な操作（先頭・強調）は Manage usage', JSON.stringify(first));
    check(/利用上限/.test(await page.textContent('#ai-run-msg')), '「テーマから全部組み立てる」の欄にも理由を出す');
    const sentAtLimit = fake.log.responses.length;
    const blocked = await page.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'上限後の再要求' }));
    check(!blocked.ok && blocked.error.code === 'USAGE_LIMIT' && fake.log.responses.length === sentAtLimit,
          '上限後の操作層も USAGE_LIMIT を返し、再試行を選ぶまで再送しない', JSON.stringify(blocked));
    await page.click('#cgpt-limit-close');
    check(await page.evaluate(() => document.getElementById('cgpt-limit').hidden), '「閉じる」で閉じる');
    const stillBlocked = await page.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'案内を閉じた後' }));
    check(!stillBlocked.ok && stillBlocked.error.code === 'USAGE_LIMIT' && fake.log.responses.length === sentAtLimit,
          '案内を閉じても再送は止めたまま', JSON.stringify(stillBlocked));
    await page.click('#cgpt-limit-retry');
    await page.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', model:'' }));
    fake.opts.reply = JSON.stringify({ panels:[] });
    const retried = await page.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'上限確認後の再試行' }));
    check(retried.ok && fake.log.responses.length === sentAtLimit + 1, '利用者が「再試行」を選んだ後は送れる', JSON.stringify(retried).slice(0, 160));
    fake.opts.reply = null;
  }

  section('F. サインアウト');
  {
    await page.click('#btn-ai-cfg');
    const nrev = fake.log.revoke.length;
    await page.click('#cgpt-signout');
    await waitFor(page, () => CGPT.st && !CGPT.st.signedIn && /サインアウトしました/.test(document.getElementById('ai-t-msg').textContent));
    check(fake.log.revoke.length === nrev + 1, 'サインアウトで koma serve が取り消しを送る');
    check(await vis(page, 'cgpt-signin') && !(await vis(page, 'cgpt-signout')) && !(await vis(page, 'cgpt-using')), 'Continue with ChatGPT に戻り、Using ChatGPT plan は消える');
    const so = await page.evaluate(() => { const e = document.getElementById('cgpt-state'); return { text: e.textContent, err: e.classList.contains('err') }; });
    check(so.text === 'サインアウトしています（前回のアカウント：user@example.com）' && !so.err, '自分でサインアウトしたときは「サインアウトしています」と出し、赤字（期限切れ）にしない', JSON.stringify(so));
    const st = await page.evaluate(() => KomaAPI.call('aiStatus', {}));
    check(!st.text.configured && !st.chatgpt.signedIn && st.chatgpt.signedOut && !st.chatgpt.needsReauth, '操作層：構成AIは使えない状態（signedOut）', JSON.stringify(st.chatgpt));
    const run = await page.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'サインアウト後' }));
    check(!run.ok && run.error.code === 'NOT_SIGNED_IN', 'サインアウト後の applyPlan plan は NOT_SIGNED_IN（送らない）', JSON.stringify(run));
    await page.click('#ai-close');
  }

  section('G. 画面にトークンが出ない・外へ送らない');
  {
    const secrets = [];
    for (const f of fs.readdirSync(path.join(configDir, 'chatgpt', 'accounts')).filter(f => f.endsWith('.json'))){
      const r = JSON.parse(fs.readFileSync(path.join(configDir, 'chatgpt', 'accounts', f), 'utf8'));
      for (const k of ['access_token', 'refresh_token', 'id_token']) if (r[k]) secrets.push(r[k]);
    }
    for (const t of fake.log.token) if (t.refresh_token) secrets.push(t.refresh_token);
    for (const x of fake.log.responses) secrets.push(x.bearer);
    const storage = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    const dom = await page.content();
    const reqText = pageReqs.map(r => r.url + JSON.stringify(r.headers) + r.body).join('\n');
    const leak = secrets.filter(x => x && (storage.includes(x) || dom.includes(x) || reqText.includes(x)));
    check(secrets.length > 3 && leak.length === 0 && !/\bat-\d+-|\brt-\d+-/.test(storage + dom), '保存領域・DOM・ページの要求のどこにもトークンが無い', `secrets=${secrets.length} leak=${leak.length}`);
    const direct = pageReqs.filter(r => r.url.startsWith(fake.base) && !/\/api\/accounts\/authorize\?/.test(r.url));
    check(direct.length === 0, '画面は OpenAI（偽）の API を直接呼ばない（認可の画面を開くだけ）', JSON.stringify(direct.map(r => r.url)));
    check(external.length === 0, '外部への要求は 0 件', JSON.stringify(external));
  }
  await page.close();

  section('H. 使えない開き方');
  {
    // トークンの無い URL（koma serve の画面だが同期のトークンが無い）
    const p2 = await openServe(ctx, `${BASE}/`);
    await waitFor(p2, () => SYNC.on === true);
    await p2.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'chatgpt' }));
    await p2.click('#btn-ai-cfg');
    const noTok = await waitFor(p2, () => { const t = document.getElementById('cgpt-state').textContent; return /token/.test(t) && t; }).then(h => h.jsonValue());
    check(/\?token=/.test(noTok), 'トークンの無い URL では「?token= 付きの URL で開いて」と出す', noTok);
    await p2.close();
    // HTML を直接開いた版
    const fctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' });
    await fctx.route(/^https?:\/\//, r => { const u = r.request().url(); if (!/fonts\.(googleapis|gstatic)\.com/.test(u)) external.push(u); r.abort(); });
    const fp = await fctx.newPage(); collectPageErrors(fp, errs);
    const freqs = []; fp.on('request', r => { if (!r.url().startsWith('file:')) freqs.push(r.url()); });
    await fp.goto('file://' + STUDIO); await fp.evaluate(() => window.KOMA_READY);
    await fp.evaluate(() => KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'chatgpt' }));
    await fp.click('#btn-ai-cfg');
    const msg = await fp.textContent('#cgpt-state');
    check(/koma serve で開いたときだけ/.test(msg) && !(await vis(fp, 'cgpt-signin')), 'HTML を直接開いた版では「koma serve で開いたときだけ」と出し、ボタンを出さない', msg);
    const si = await fp.evaluate(() => KomaAPI.call('aiStatus', { action:'signin' }));
    check(!si.ok && si.error.code === 'NOT_SERVE', '操作層の signin は NOT_SERVE', JSON.stringify(si));
    const pl = await fp.evaluate(() => KomaAPI.call('applyPlan', { action:'plan', theme:'file' }));
    check(!pl.ok && pl.error.code === 'NOT_SIGNED_IN', 'applyPlan plan も送らずに断る', JSON.stringify(pl));
    check(freqs.filter(u => !/fonts\.(googleapis|gstatic)\.com/.test(u)).length === 0, 'HTML を直接開いた版は、どこにも送らない', JSON.stringify(freqs));
    await fctx.close();
  }
  check(errs.length === 0, 'ページの例外なし', JSON.stringify(errs.slice(0, 3)));
} catch (e) {
  console.log('FAIL 例外', e && e.stack || e); failures++;
} finally {
  await browser.close(); await s.close(); await fake.close();
  fs.rmSync(configDir, { recursive:true, force:true });
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
