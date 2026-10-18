/**
 * #262：koma serve で ChatGPT のプランを使う（Sign in with ChatGPT のプラン利用）。ブラウザは使わない。
 *
 * 偽の認証サーバーと偽の Responses（lib/fake-siwc.mjs）に向けた koma serve で、次を確かめる。
 *   A. 入口の門番：同期のトークン・同じ配信元・ループバックの Host が無いと断る
 *   B. サインイン：初回登録の問い（dynamic_agent_client・agent_name_hint・ext_agent_host_id・127.0.0.1 の戻り先・PKCE）、
 *      state の確認、トークンの交換、保存（フォルダ 0700・ファイル 0600）、画面にトークンを返さない
 *   C. ID トークンと許可の確認：nonce・宛先・署名が違えば断る。プランの許可が無ければ推論しない
 *   D. 推論：stream:true・store:false で送り、completed までを1つの文章にまとめる。各エラーを決まった code にする
 *   E. トークンの更新：期限が近いと更新し、更新トークンが入れ替わる。同時の要求でも更新は1回（別の koma serve とも）
 *   F. もう一度のサインイン・サインアウト・初回の説明の記録
 *
 * 使い方: node tools/test/chatgpt-plan-262.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../src/server.mjs';
import { startFakeSiwc } from './lib/fake-siwc.mjs';

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : '  → ' + detail}`); if (!ok) failures++; };
const section = s => console.log(`\n--- ${s} ---`);

const fake = await startFakeSiwc();
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-siwc-'));
const chatgpt = { configDir, authBase: fake.base, apiBase: fake.apiBase, issuer: fake.issuer };
const s = createServer({ chatgpt });
const addr = await s.listen(0);
const BASE = `http://127.0.0.1:${addr.port}`;
const T = s.token;
const seen = [];   // 画面と操作層に返した本文（あとでトークンが混ざっていないか見る）

async function api(method, op, body, { token = T, origin = BASE, host } = {}){
  const headers = { 'content-type':'application/json' };
  if (token) headers['x-sync-token'] = token;
  if (origin) headers.origin = origin;
  if (host) headers.host = host;
  const r = await fetch(`${BASE}/api/chatgpt/${op}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); seen.push(text);
  let j = null; try { j = JSON.parse(text); } catch (_) { /* JSON でない答えは j=null のまま */ }
  return { status: r.status, j };
}
// 認可の画面を通ったことにする：偽の認可が 302 で返す戻り先へ、ブラウザの代わりに行く
async function consent(url){
  const a = await fetch(url, { redirect:'manual' });
  const loc = a.headers.get('location');
  const cb = await fetch(loc, { redirect:'manual' });
  return { status: cb.status, html: await cb.text(), headers: cb.headers, loc };
}
async function login(opts){
  const r = await api('POST', 'login', opts || {});
  if (!r.j || !r.j.ok) return { start: r };
  return { start: r, q: new URL(r.j.url).searchParams, url: r.j.url, cb: await consent(r.j.url) };
}
const accDir = path.join(configDir, 'chatgpt', 'accounts');
const accFiles = () => fs.existsSync(accDir) ? fs.readdirSync(accDir).filter(f => f.endsWith('.json')) : [];
const readAcc = () => JSON.parse(fs.readFileSync(path.join(accDir, accFiles()[0]), 'utf8'));
const writeAcc = rec => fs.writeFileSync(path.join(accDir, accFiles()[0]), JSON.stringify(rec));
const mode = p => (fs.statSync(p).mode & 0o777).toString(8);
const expireNow = () => { const r = readAcc(); r.expires_at = new Date(Date.now() - 1000).toISOString(); writeAcc(r); };

try {
  section('A. 入口の門番');
  {
    let r = await api('GET', 'status', null, { token:'' });
    check(r.status === 401 && r.j?.error?.code === 'UNAUTHORIZED', '同期のトークンが無いと断る', JSON.stringify(r));
    r = await api('GET', 'status', null, { token:'wrong' });
    check(r.status === 401, '違うトークンも断る', String(r.status));
    r = await api('GET', 'status', null, { origin:'http://127.0.0.1:9' });
    check(r.status === 403 && r.j?.error?.code === 'BAD_ORIGIN', 'ほかのポートの localhost の画面からは断る', JSON.stringify(r));
    r = await api('GET', 'status', null, { origin:'https://evil.example' });
    check(r.status === 403, '外部の Origin は断る', String(r.status));
    r = await api('GET', 'status', null, { origin:'' });
    check(r.status === 200 && r.j?.ok, 'Origin の無い呼び出し（CLI・MCP）はトークンがあれば通す', JSON.stringify(r));
    r = await api('GET', 'status');
    check(r.j?.ok && r.j.available && !r.j.signedIn && !r.j.plan && r.j.account === null, '最初はサインインしていない', JSON.stringify(r.j));
    check(r.j?.manageUsageUrl === 'https://chatgpt.com/settings/usage', 'Manage usage の行き先を返す', r.j?.manageUsageUrl);
    r = await api('POST', 'responses', { instructions:'x', input:'y' });
    check(r.status === 403 && r.j?.error?.code === 'NOT_SIGNED_IN', 'サインイン前の推論は断る（送らない）', JSON.stringify(r));
    check(fake.log.responses.length === 0, '偽の Responses には何も届いていない');
    r = await api('GET', 'nope');
    check(r.status === 404, '知らない入口は 404', String(r.status));
    check(!fs.existsSync(path.join(configDir, 'chatgpt')), '状態を見るだけでは設定フォルダを作らない');
  }

  section('B. サインイン（初回の登録）');
  let firstClient = '';
  {
    // state が違う戻りは断り、本物の試みは残す
    const st = await api('POST', 'login', {});
    check(st.j?.ok && st.j.url.startsWith(fake.base + '/api/accounts/authorize?'), '認可の入口（試験では偽の認証サーバー）の URL を返す', st.j?.url);
    {
      // 試験用の接続先を渡さなければ、本物の入口（auth.openai.com）を指す。通信はしない
      const { createChatGPT } = await import('../src/chatgpt.mjs');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-siwc-real-'));
      const u = createChatGPT({ configDir: dir }).startLogin({ port: 1455 });
      check(u.ok && u.url.startsWith('https://auth.openai.com/api/accounts/authorize?'), '既定は本物の認可の入口（https://auth.openai.com）', u.url);
      fs.rmSync(dir, { recursive:true, force:true });
    }
    const q = new URL(st.j.url).searchParams;
    check(q.get('client_id') === 'dynamic_agent_client', '初回は client_id=dynamic_agent_client', q.get('client_id'));
    check(q.get('agent_name_hint') === 'Komacut', 'agent_name_hint はアプリの名前', q.get('agent_name_hint'));
    check(/^urn:uuid:[0-9a-f-]{36}$/.test(q.get('ext_agent_host_id') || ''), 'ext_agent_host_id は urn:uuid の形', q.get('ext_agent_host_id'));
    check(q.get('redirect_uri') === `http://127.0.0.1:${addr.port}/auth/callback`, '戻り先は 127.0.0.1 の /auth/callback', q.get('redirect_uri'));
    check(q.get('scope') === 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', '求める許可の範囲', q.get('scope'));
    check(q.get('resource') === 'https://api.openai.com/v1' && q.get('response_type') === 'code' && q.get('code_challenge_method') === 'S256'
          && /^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') || '') && (q.get('state') || '').length >= 32 && (q.get('nonce') || '').length >= 32,
          'resource・code・PKCE（S256）・state・nonce');
    check(!q.has('id_token_hint') && !q.has('login_hint'), '初回は hint を送らない');
    const hostFile = path.join(configDir, 'chatgpt', 'host.json');
    check(fs.existsSync(hostFile) && mode(hostFile) === '600' && mode(path.join(configDir, 'chatgpt')) === '700', 'host.json は 0600・フォルダは 0700', fs.existsSync(hostFile) ? mode(hostFile) : 'none');
    const bad = await fetch(`${BASE}/auth/callback?code=x&state=forged&client_id=oaiapp_evil`);
    const badHtml = await bad.text();
    check(bad.status === 400 && /state/.test(badHtml), 'state が違う戻りは断る', String(bad.status));
    check(fake.log.token.length === 0, 'state が違うときは code を交換しない');
    const evil = await fetch(`${BASE}/auth/callback?error=%3Cscript%3Ealert(1)%3C%2Fscript%3E&state=${encodeURIComponent(q.get('state'))}`);
    const evilHtml = await evil.text();
    check(!/<script>/i.test(evilHtml) && /&lt;script&gt;/.test(evilHtml), '戻りの文字はエスケープして見せる', evilHtml.slice(0, 200));
    // 上で試みを使い切ったので、もう一度始めて最後まで通す
    const L = await login();
    check(L.cb.status === 200 && /サインインしました/.test(L.cb.html), '同意すると、戻り先のページが「サインインしました」', `${L.cb.status} ${L.cb.html.slice(0, 120)}`);
    const csp = L.cb.headers.get('content-security-policy') || '';
    check(/default-src 'none'/.test(csp) && /frame-ancestors 'none'/.test(csp) && !/<script/i.test(L.cb.html), '戻り先のページはスクリプトなし・埋め込み不可', csp);
    check(L.cb.headers.get('referrer-policy') === 'no-referrer' && L.cb.headers.get('cache-control') === 'no-store', '戻り先のページは参照元を送らず、残さない');
    const tok = fake.log.token.at(-1);
    check(tok.grant_type === 'authorization_code' && tok.client_id.startsWith('oaiapp_') && !tok.client_secret && tok.redirect_uri === q.get('redirect_uri').replace(/\d+\/auth/, `${addr.port}/auth`),
          '交換は戻ってきた client_id・code_verifier・同じ戻り先で、秘密の値なし', JSON.stringify({ ...tok, code_verifier:'…', code:'…' }));
    firstClient = tok.client_id;
    const st2 = await api('GET', 'status');
    check(st2.j.signedIn && st2.j.plan && st2.j.account?.email === 'user@example.com' && !st2.j.welcomed && st2.j.lastLogin?.ok, 'サインイン済み・プランの許可あり・まだ初回の説明を出していない', JSON.stringify(st2.j));
    check(accFiles().length === 1 && mode(path.join(accDir, accFiles()[0])) === '600' && mode(accDir) === '700', 'アカウントの記録は 0600・フォルダは 0700');
    const rec = readAcc();
    check(rec.client_id === firstClient && rec.subject === 'user-sub-1' && rec.access_token.startsWith('at-') && rec.refresh_token.startsWith('rt-')
          && rec.id_token && rec.scopes.includes('chatgpt.tokens.use.direct') && rec.ext_agent_host_id === q.get('ext_agent_host_id'),
          '記録：client_id・本人・トークン・許可の範囲・host id', JSON.stringify(Object.keys(rec)));
    check(JSON.parse(fs.readFileSync(hostFile, 'utf8')).active === firstClient, 'いま使うアカウントを host.json に記録');
  }

  section('B2. 戻りを受け取ってから記録を書くまでも「待っている」');
  {
    // 本物の認証サーバーは交換に時間がかかる。その間に状態を聞かれても、「サインインしていない・待っていない」と答えない
    fake.opts.tokenDelayMs = 1200;
    const st = await api('POST', 'login', {});
    const a = await fetch(st.j.url, { redirect:'manual' });
    const cbP = fetch(a.headers.get('location'), { redirect:'manual' }).then(async r => ({ status: r.status, html: await r.text() }));
    await new Promise(r => setTimeout(r, 400));
    const mid = await api('GET', 'status');
    check(mid.j.pending === true, '交換の途中の状態は pending:true（見に来た画面に、まだ終わっていないと伝える）', JSON.stringify(mid.j));
    const cb = await cbP;
    const end = await api('GET', 'status');
    check(cb.status === 200 && end.j.pending === false && end.j.signedIn && end.j.lastLogin?.ok, '交換が終わると pending:false・サインイン済み', JSON.stringify(end.j));
    fake.opts.tokenDelayMs = 0;
  }

  section('C. ID トークンと許可の確認');
  {
    const before = JSON.stringify(readAcc());
    for (const [name, set] of [['nonce が違う', o => o.nonceOverride = 'other-nonce'], ['宛先（aud）が違う', o => o.audOverride = 'oaiapp_other'],
                               ['署名が JWKS の鍵でない', o => o.badSignature = true]]){
      set(fake.opts);
      const L = await login({ addAccount:true });
      check(L.cb.status === 400 && /ID トークン/.test(L.cb.html), `${name}ときは断る`, `${L.cb.status} ${L.cb.html.replace(/<[^>]+>/g, ' ').slice(0, 160)}`);
      fake.opts.nonceOverride = null; fake.opts.audOverride = null; fake.opts.badSignature = false;
    }
    check(JSON.stringify(readAcc()) === before && accFiles().length === 1, '断ったとき、記録は変わらない');
    fake.opts.omitIdTokenExpiry = true;
    const missingExpiry = await login({ addAccount:true });
    check(missingExpiry.cb.status === 400 && /有効期限/.test(missingExpiry.cb.html), '有効期限の無い ID トークンを断る', String(missingExpiry.cb.status));
    fake.opts.omitIdTokenExpiry = false;
    check(JSON.stringify(readAcc()) === before && accFiles().length === 1, '有効期限の無い ID トークンでも記録は変わらない');
    fake.opts.omitClientId = true;
    let L = await login({ addAccount:true });
    check(L.cb.status === 400 && /登録が終わりませんでした/.test(L.cb.html), '初回の戻りに client_id が無いときは、登録が終わっていないとみなす', L.cb.html.replace(/<[^>]+>/g, ' ').slice(0, 160));
    fake.opts.omitClientId = false;
    fake.opts.deny = true;
    L = await login({ addAccount:true });
    check(L.cb.status === 400 && /取り消されました/.test(L.cb.html), '同意しなかった（access_denied）ときは交換しない', L.cb.html.replace(/<[^>]+>/g, ' ').slice(0, 160));
    fake.opts.deny = false;
    const nocb = await fetch(`${BASE}/auth/callback?code=x&state=y`);
    check(nocb.status === 400 && /見つからない/.test(await nocb.text()), '試みが無いときの戻りは断る');
  }

  section('D. 推論（Responses）');
  {
    let r = await api('POST', 'responses', { model:'gpt-fake-1', instructions:'あなたは漫画の構成係です', input:'猫の4コマ' });
    check(r.status === 200 && r.j?.ok && r.j.text === 'こんにちは、猫の4コマ' && r.j.status === 'completed', 'completed までの文章を1つにまとめて返す', JSON.stringify(r.j));
    const sent = fake.log.responses.at(-1).body;
    check(sent.stream === true && sent.store === false && sent.instructions === 'あなたは漫画の構成係です'
          && sent.input.length === 1 && sent.input[0].role === 'user' && !('max_output_tokens' in sent) && !('temperature' in sent),
          'stream:true・store:false・指示は instructions・使えない欄を送らない', JSON.stringify(sent));
    r = await api('GET', 'models');
    check(r.j?.ok && JSON.stringify(r.j.models.map(m => m.slug)) === '["gpt-fake-1","gpt-fake-2"]' && r.j.models[0].name === 'Fake 1',
          'モデルの一覧は visibility:list だけを、提供元の並びのまま', JSON.stringify(r.j));
    r = await api('POST', 'responses', { instructions:'i', input:'既定' });
    check(r.j?.ok && r.j.model === 'gpt-fake-1' && fake.log.responses.at(-1).body.model === 'gpt-fake-1', 'モデルを選んでいなければ一覧の先頭を使う', JSON.stringify(r.j));
    r = await api('POST', 'responses', { model:'limit', instructions:'i', input:'x' });
    check(r.status === 429 && r.j?.error?.code === 'USAGE_LIMIT' && r.j.error.manageUsage && r.j.error.manageUsageUrl === 'https://chatgpt.com/settings/usage' && r.j.error.requestId === 'req_429',
          '利用上限（429）は USAGE_LIMIT と Manage usage の行き先', JSON.stringify(r.j));
    r = await api('POST', 'responses', { model:'limit-stream', instructions:'i', input:'x' });
    check(r.j?.error?.code === 'USAGE_LIMIT', '送信の途中の response.failed でも USAGE_LIMIT', JSON.stringify(r.j));
    r = await api('POST', 'responses', { model:'incomplete', instructions:'i', input:'x' });
    check(r.j?.error?.code === 'INCOMPLETE' && r.j.error.reason === 'max_output_tokens', 'response.incomplete は成功にしない', JSON.stringify(r.j));
    r = await api('POST', 'responses', { model:'cut', instructions:'i', input:'x' });
    check(r.j?.error?.code === 'INTERRUPTED', '終わりの合図が無いまま切れたら成功にしない', JSON.stringify(r.j));
    const n0 = fake.log.responses.length;
    r = await api('POST', 'responses', { model:'notelig', instructions:'i', input:'x' });
    check(r.status === 403 && r.j?.error?.code === 'NOT_ELIGIBLE' && fake.log.responses.length === n0 + 1, '対象外のアカウントは NOT_ELIGIBLE で、送り直さない', JSON.stringify(r.j));
    fake.opts.unavailCount = 1;
    const t0 = Date.now(), n1 = fake.log.responses.length;
    r = await api('POST', 'responses', { model:'unavail', instructions:'i', input:'x' });
    check(r.j?.ok && fake.log.responses.length === n1 + 2 && Date.now() - t0 >= 900, '一時的に使えない（503）ときは、間を空けて送り直す', JSON.stringify(r.j));
    fake.opts.unavailCount = 9;
    r = await api('POST', 'responses', { model:'unavail', instructions:'i', input:'x' });
    check(r.status === 503 && r.j?.error?.code === 'UNAVAILABLE' && fake.opts.unavailCount === 6, '503 の送り直しは決まった回数まで', JSON.stringify(r.j) + ' left=' + fake.opts.unavailCount);
    fake.opts.unavailCount = 0;
    r = await api('POST', 'responses', { instructions:'i', input:'' });
    check(r.status === 400 && r.j?.error?.code === 'BAD_REQUEST', '本文が空なら送らない', JSON.stringify(r.j));
    {
      // 4MB を超えたところで断って接続を閉じるので、送っている側は 413 を読めるか、途中で切られる（EPIPE など）。どちらも「断った」
      const n0 = fake.log.responses.length;
      let got = '';
      try { got = String((await api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'x'.repeat(5 * 1024 * 1024) })).status); }
      catch (e) { got = (e.cause && e.cause.code) || e.message; }
      check(['413', 'EPIPE', 'ECONNRESET'].includes(got) && fake.log.responses.length === n0, '大きすぎる本文は断り、送らない（この接続は使い回させない）', got);
    }
  }

  section('E. トークンの更新');
  {
    const rt0 = readAcc().refresh_token, ref0 = fake.log.refresh;
    expireNow();
    let r = await api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'更新' });
    const rec = readAcc();
    check(r.j?.ok && fake.log.refresh === ref0 + 1 && rec.refresh_token !== rt0 && Date.parse(rec.expires_at) > Date.now() + 3000 * 1000, '期限切れなら更新して送る（更新トークンは入れ替わる）', JSON.stringify(r.j));
    const tk = fake.log.token.at(-1);
    check(tk.grant_type === 'refresh_token' && tk.client_id === firstClient && tk.resource === 'https://api.openai.com/v1' && !('scope' in tk), '更新は保存した client_id・resource で、scope を送らない', JSON.stringify({ ...tk, refresh_token:'…' }));
    check(!fake.validRefresh().includes(rt0), '古い更新トークンはもう使えない（偽サーバー側）');
    // 同時の要求でも、更新は1回だけ
    expireNow();
    const ref1 = fake.log.refresh;
    const all = await Promise.all([1, 2, 3].map(i => api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:`同時${i}` })));
    check(all.every(x => x.j?.ok) && fake.log.refresh === ref1 + 1, '同時に3回送っても、更新は1回', `refresh=${fake.log.refresh - ref1} ${all.map(x => x.j?.error?.code || 'ok')}`);
    // 別の koma serve（同じ設定フォルダ）と同時に更新しても、1回だけ
    const s2 = createServer({ chatgpt }); const a2 = await s2.listen(0);
    expireNow();
    const ref2 = fake.log.refresh;
    const both = await Promise.all([
      api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'一つ目' }),
      fetch(`http://127.0.0.1:${a2.port}/api/chatgpt/responses`, { method:'POST', headers:{ 'content-type':'application/json', 'x-sync-token': s2.token },
        body: JSON.stringify({ model:'gpt-fake-1', instructions:'i', input:'二つ目' }) }).then(async x => ({ j: await x.json() })),
    ]);
    check(both.every(x => x.j?.ok) && fake.log.refresh === ref2 + 1, '別の koma serve と同時でも、更新は1回（鍵ファイルで順番待ち）', `refresh=${fake.log.refresh - ref2} ${both.map(x => x.j?.error?.code || 'ok')}`);
    check(!fs.readdirSync(accDir).some(f => f.endsWith('.lock')), '更新のあとに鍵ファイルが残らない');
    await s2.close();
    // 提供元がアクセストークンを取り消した（401）→ 1回だけ更新して送り直す
    fake.revokeAllAccess();
    const ref3 = fake.log.refresh;
    r = await api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'401' });
    check(r.j?.ok && fake.log.refresh === ref3 + 1, '401 のときは更新して1回だけ送り直す', JSON.stringify(r.j));
    // 更新トークンがもう使えない → トークンを消し、もう一度サインインしてもらう
    fake.opts.refreshError = 'invalid_grant';
    expireNow();
    r = await api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'期限切れ' });
    const rec2 = readAcc();
    check(r.status === 403 && r.j?.error?.code === 'REAUTH' && !rec2.access_token && !rec2.refresh_token && rec2.client_id === firstClient && rec2.subject === 'user-sub-1',
          '更新トークンが使えなければ REAUTH。トークンは消し、登録と本人は残す', JSON.stringify(r.j));
    const st = await api('GET', 'status');
    check(!st.j.signedIn && st.j.needsReauth && !st.j.signedOut && st.j.account?.email === 'user@example.com', '状態は「もう一度サインイン」（サインアウトとは分ける）', JSON.stringify(st.j));
    fake.opts.refreshError = null;
  }

  section('F. もう一度のサインイン・初回の説明・サインアウト');
  {
    let L = await login();
    check(L.q.get('client_id') === firstClient && !L.q.has('agent_name_hint') && !L.q.has('login_hint') && !L.q.has('id_token_hint'),
          '2回目は保存した client_id を使い、URL にメール・ID トークンを載せない', L.q.toString().slice(0, 200));
    check(L.cb.status === 200 && !new URL(L.cb.loc).searchParams.has('client_id'), '戻りに client_id が無くても、保存した登録で続ける');
    let st = await api('GET', 'status');
    check(st.j.signedIn && st.j.plan && accFiles().length === 1, 'サインインし直せる（記録は1つのまま）', JSON.stringify(st.j));
    fake.opts.clientIdOverride = 'oaiapp_different';
    L = await login();
    check(L.cb.status === 400 && /違う登録/.test(L.cb.html), '前回と違う client_id が返ったら置き換えない', L.cb.html.replace(/<[^>]+>/g, ' ').slice(0, 160));
    fake.opts.clientIdOverride = null;
    fake.opts.sub = 'someone-else';
    L = await login();
    check(L.cb.status === 400 && /違う ChatGPT アカウント/.test(L.cb.html) && readAcc().subject === 'user-sub-1', '同じ登録で別の人が戻ったら置き換えない', L.cb.html.replace(/<[^>]+>/g, ' ').slice(0, 160));
    fake.opts.sub = 'user-sub-1';
    let r = await api('POST', 'welcomed', {});
    st = await api('GET', 'status');
    check(r.j?.ok && st.j.welcomed && readAcc().welcomed === true, '初回の説明を出したことを記録する', JSON.stringify(st.j));
    // プランの許可が無いサインイン
    fake.opts.scope = 'email offline_access openid profile resource.invoke';
    L = await login();
    st = await api('GET', 'status');
    const n0 = fake.log.responses.length;
    r = await api('POST', 'responses', { model:'gpt-fake-1', instructions:'i', input:'x' });
    check(L.cb.status === 200 && /許可されませんでした/.test(L.cb.html) && st.j.signedIn && !st.j.plan, 'プランの許可が無いサインインは、サインインだけ残す', JSON.stringify(st.j));
    check(r.status === 403 && r.j?.error?.code === 'PLAN_NOT_ALLOWED' && fake.log.responses.length === n0, '許可が無ければ推論を送らない', JSON.stringify(r.j));
    fake.opts.scope = 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke';
    await login();
    st = await api('GET', 'status');
    check(st.j.plan && st.j.welcomed, '許可し直すとプランを使える（初回の説明は出し直さない）', JSON.stringify(st.j));
    // サインアウト：更新トークンを取り消して、手元から消す
    const rt = readAcc().refresh_token;
    r = await api('POST', 'logout', {});
    const rv = fake.log.revoke.at(-1), rec = readAcc();
    check(r.j?.ok && r.j.revoked && rv.token === rt && rv.token_type_hint === 'refresh_token' && rv.client_id === firstClient, 'サインアウトは更新トークンを取り消す', JSON.stringify(rv && { ...rv, token:'…' }));
    check(!rec.access_token && !rec.refresh_token && !rec.id_token && rec.client_id === firstClient, '手元のトークンと ID トークンを消し、登録は残す', JSON.stringify(Object.fromEntries(Object.entries(rec).filter(([, v]) => v))));
    st = await api('GET', 'status');
    check(!st.j.signedIn && st.j.signedOut && !st.j.needsReauth && st.j.account?.email === 'user@example.com', 'サインアウト後は「サインアウトした」で、期限切れとは分ける（前回のアカウントだけを示す）', JSON.stringify(st.j));
    check(Array.isArray(rec.scopes) && rec.scopes.length === 0 && rec.signed_out === true, 'サインアウトで許可の範囲も消す', JSON.stringify({ scopes: rec.scopes, signed_out: rec.signed_out }));
    {
      // beta.31 でサインアウトした記録（印 signed_out が無く、ID トークンは消してある）も「サインアウトした」とみなす
      const old = readAcc(); delete old.signed_out; old.scopes = ['openid']; writeAcc(old);
      const s31 = await api('GET', 'status');
      check(s31.j.signedOut && !s31.j.needsReauth, 'beta.31 でサインアウトした記録も「サインアウトした」とみなす', JSON.stringify(s31.j));
    }
    L = await login();
    check(!L.q.has('id_token_hint') && L.q.get('client_id') === firstClient, 'サインアウト後のサインインは id_token_hint を送らない', L.q.toString().slice(0, 160));
    st = await api('GET', 'status');
    check(st.j.signedIn && st.j.plan && !st.j.signedOut && readAcc().signed_out === false, 'サインインし直すと「サインアウトした」は外れる', JSON.stringify(st.j));
    fake.opts.revokeStatus = 500;
    const t0 = Date.now(), nrev = fake.log.revoke.length;
    r = await api('POST', 'logout', {});
    check(r.j?.ok && r.j.revoked === false && fake.log.revoke.length === nrev + 3 && !readAcc().refresh_token && Date.now() - t0 >= 2500,
          '取り消しが確かめられないときは、間を空けて3回まで送り、revoked:false を返す（手元は消す）', JSON.stringify(r.j) + ` tries=${fake.log.revoke.length - nrev}`);
    fake.opts.revokeStatus = 200;
    // 別のアカウントを足す
    fake.opts.sub = 'user-sub-2'; fake.opts.email = 'second@example.com';
    L = await login({ addAccount:true });
    st = await api('GET', 'status');
    check(L.q.get('client_id') === 'dynamic_agent_client' && accFiles().length === 2 && st.j.account?.email === 'second@example.com',
          '「別のアカウントで」は新しく登録し、前のアカウントの記録は上書きしない', JSON.stringify(st.j));
    fake.opts.sub = 'user-sub-1'; fake.opts.email = 'user@example.com';
  }

  section('G. 画面と操作層に返した本文にトークンが無い');
  {
    const secrets = [];
    for (const f of accFiles()){ const r = JSON.parse(fs.readFileSync(path.join(accDir, f), 'utf8')); for (const k of ['access_token', 'refresh_token', 'id_token']) if (r[k]) secrets.push(r[k]); }
    for (const t of fake.log.token) if (t.refresh_token) secrets.push(t.refresh_token);
    const all = seen.join('\n');
    check(secrets.length > 0 && !secrets.some(x => all.includes(x)) && !/\bat-\d+-|\brt-\d+-/.test(all), 'どの答えにもアクセス・更新・ID トークンが含まれない', `secrets=${secrets.length}`);
  }
} catch (e) {
  console.log('FAIL 例外', e && e.stack || e, e && e.cause || ''); failures++;
} finally {
  await s.close(); await fake.close();
  fs.rmSync(configDir, { recursive:true, force:true });
}
console.log(failures ? `\n${failures} 件失敗` : '\nすべて通過');
process.exit(failures ? 1 : 0);
