/**
 * ChatGPT のプランで構成AIを動かす（Sign in with ChatGPT のプラン利用。Komacut #262）。
 *
 * koma serve だけで使う。HTML を直接開く版と配布サイト版には無い。
 * サインインの戻り先を 127.0.0.1 で待ち受けられず、トークンをブラウザに置けないため。
 *
 * - サインイン：OAuth の認可コード＋PKCE。初回は client_id=dynamic_agent_client で登録し、
 *   戻ってきた client_id（oaiapp_…）を以後のサインインとトークンの交換に使う
 * - トークン：このパソコンのファイルにだけ置く（設定フォルダの chatgpt/。フォルダ 0700・ファイル 0600）。
 *   画面（ブラウザ）には渡さない。画面に返すのは、サインインの有無・プランの許可・メールアドレスだけ
 * - 推論：/v1/responses に stream:true・store:false で送り、response.completed までを1つの文章にまとめて返す
 *
 * 手順は OpenAI の公開文書（https://developers.openai.com/siwc/token-sharing-open-source）に従って書いた。
 * 公式 DevKit（非商用のライセンス）のコードは使っていない。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export const AUTH_BASE = 'https://auth.openai.com';
export const API_BASE = 'https://api.openai.com/v1';
export const ISSUER = 'https://auth.openai.com';
// 利用状況と上限を見る ChatGPT の設定（公式の案内どおり「Manage usage」の行き先）
export const MANAGE_USAGE_URL = 'https://chatgpt.com/settings/usage';
export const CALLBACK_PATH = '/auth/callback';

const APP_NAME = 'Komacut';                       // agent_name_hint。どの環境でも同じ名前にする（公式の決まり）
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const PLAN_SCOPE = 'chatgpt.tokens.use.direct';   // これが許可されていなければ、プランでの推論はしない
const NEW_CLIENT = 'dynamic_agent_client';        // 初回登録の入口。保存も交換にも使わない
const LOGIN_TTL_MS = 10 * 60 * 1000;              // サインインの試みの有効期限
const REFRESH_MARGIN_MS = 2 * 60 * 1000;          // 期限の2分前から更新する
const LOCK_STALE_MS = 60 * 1000;                  // 認証通信（最大30秒）中の鍵を古いと誤認しない
const INFER_TIMEOUT_MS = 180 * 1000;              // 中継（/api/ai）と同じ
const RETRY_503_MS = [1000, 3000];                // 一時的に使えないとき（503）の待ち。回数は有限
// 更新トークンがもう使えないことを示す答え。トークンを消して、もう一度サインインしてもらう
const TERMINAL_REFRESH = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired',
  'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

/** 設定フォルダ。Windows は %APPDATA%\komacut、ほかは $XDG_CONFIG_HOME/komacut（既定 ~/.config/komacut） */
export function defaultConfigDir(){
  if (process.platform === 'win32' && process.env.APPDATA) return path.join(process.env.APPDATA, 'komacut');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'komacut');
}

const b64url = buf => Buffer.from(buf).toString('base64url');
const randomToken = () => b64url(crypto.randomBytes(32));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const fail = (code, message, extra = {}) => ({ ok:false, error:{ code, message, ...extra } });
const clip = s => String(s == null ? '' : s).slice(0, 300);

/* ---- 保存（設定フォルダの chatgpt/） ----
   host.json：この環境の ext_agent_host_id と、いま使うアカウント（client_id）
   accounts/<client_id>.json：アカウントごとの記録（確かめた本人・トークン・許可の範囲）。
   アカウントは client_id ごとに別のファイルにし、ほかのアカウントの記録を上書きしない（公式の決まり） */
function makeStore(configDir){
  const root = path.join(configDir, 'chatgpt');
  const accDir = path.join(root, 'accounts');
  const hostFile = path.join(root, 'host.json');
  const ensure = () => {
    for (const d of [configDir, root, accDir]){
      fs.mkdirSync(d, { recursive:true, mode:0o700 });
      if (d !== configDir) { try { fs.chmodSync(d, 0o700); } catch (_) { /* Windows では権限の形が違う。作れていれば足りる */ } }
    }
  };
  const read = file => {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; }
    catch (_) { return null; }   // 無い・壊れているときは、無いものとして扱う
  };
  // 一時ファイルに 0600 で書いてから名前を変える（途中で止まっても壊れた記録を残さない）
  const write = (file, obj) => {
    ensure();
    const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode:0o600 });
      fs.renameSync(tmp, file);
      try { fs.chmodSync(file, 0o600); } catch (_) { /* Windows では権限の形が違う */ }
    } finally { try { fs.unlinkSync(tmp); } catch (_) { /* 名前を変えたあとは一時ファイルが無いので、消せなくて当然 */ } }
  };
  const safe = id => /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : 'id-' + crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 32);
  const accFile = clientId => path.join(accDir, safe(clientId) + '.json');
  return {
    root, hostFile, accFile,
    host(){
      const h = read(hostFile) || {};
      if (typeof h.ext_agent_host_id !== 'string' || !/^(urn:uuid:|urn:ietf:params:oauth:jwk-thumbprint:|did:key:)/.test(h.ext_agent_host_id)){
        // 最初のサインインの前に決めて保存し、以後この環境では同じ値を使う（公式の決まり。UUIDv4 の形）
        h.ext_agent_host_id = 'urn:uuid:' + crypto.randomUUID();
        write(hostFile, h);
      }
      return h;
    },
    setActive(clientId){ const h = this.host(); h.active = clientId; write(hostFile, h); },
    saveHost(host){ write(hostFile, host); },
    account(clientId){
      if (typeof clientId !== 'string' || !clientId) return null;
      const r = read(accFile(clientId));
      return r && r.client_id === clientId ? r : null;
    },
    active(){ const h = read(hostFile); return h && typeof h.active === 'string' ? this.account(h.active) : null; },
    saveAccount(rec){ write(accFile(rec.client_id), rec); }
  };
}

/* ---- 更新の順番待ち。同じアカウントの更新は、同じ process の中でも、別の koma serve とも同時に走らせない
   （更新トークンは使うたびに入れ替わるので、同時に使うと片方が無効になる） ---- */
async function withFileLock(file, fn){
  const lock = file + '.lock';
  const start = Date.now();
  for (;;){
    try { fs.closeSync(fs.openSync(lock, 'wx', 0o600)); break; }
    catch (e){
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch (_) { continue; }   // ちょうど消えた
      if (age > LOCK_STALE_MS) { try { fs.unlinkSync(lock); } catch (_) { /* 別の process が先に消した */ } continue; }
      if (Date.now() - start > LOCK_STALE_MS) throw Object.assign(new Error('lock timeout'), { code:'LOCK_TIMEOUT' });
      await sleep(100);
    }
  }
  try { return await fn(); }
  finally { try { fs.unlinkSync(lock); } catch (_) { /* 古いとみなされて別の process に消された */ } }
}

/* ---- 提供元の答えを、画面に出す形にそろえる ---- */
const CODE_MAP = {
  subscription_sharing_usage_limit_exceeded: ['USAGE_LIMIT', 'ChatGPT のプランの利用上限に達しました。ChatGPT の設定（Manage usage）で、利用状況と上限を確かめてください', { manageUsage:true }],
  subscription_sharing_user_not_eligible: ['NOT_ELIGIBLE', 'この ChatGPT アカウントでは、プランをほかのアプリで使えません（使えるのは Plus・Pro です）。API キーで使うこともできます'],
  subscription_sharing_usage_unavailable: ['UNAVAILABLE', 'ChatGPT のプランが一時的に使えません。少し待ってからやり直してください'],
  subscription_sharing_user_unavailable: ['UNAVAILABLE', 'ChatGPT のプランが一時的に使えません。少し待ってからやり直してください'],
  subscription_sharing_unsupported_capability: ['UNSUPPORTED', 'ChatGPT のプランでは使えない指定が含まれていました'],
  subscription_sharing_route_not_supported: ['UNSUPPORTED', 'ChatGPT のプランでは使えない呼び方でした'],
  subscription_sharing_invalid_user: ['AUTH_FAILED', 'ChatGPT のアカウントの確認に失敗しました'],
  chatpass_v2_scope_not_authorized: ['PLAN_NOT_ALLOWED', 'ChatGPT のプランの利用が許可されていません。もう一度サインインして許可してください'],
  chatpass_v2_invalid_authorization_context: ['PLAN_NOT_ALLOWED', 'ChatGPT のプランの利用が許可されていません。もう一度サインインして許可してください'],
  model_not_found: ['MODEL_NOT_FOUND', 'このモデルは、この ChatGPT アカウントでは使えません。⚙ AI設定の「一覧取得」で選び直してください'],
};
export function mapUpstreamError(status, body, requestId){
  const e = body && typeof body === 'object' ? (body.error && typeof body.error === 'object' ? body.error : body) : {};
  const code = typeof e.code === 'string' ? e.code : '';
  const detail = clip(e.message || (typeof body?.detail === 'string' ? body.detail : '') || (typeof body === 'string' ? body : ''));
  const diag = { status, upstreamCode: code || undefined, param: typeof e.param === 'string' ? e.param : undefined,
                 requestId: requestId || undefined, detail: detail || undefined };
  const hit = CODE_MAP[code];
  if (hit){
    const [c, msg, extra] = hit;
    return fail(c, msg + (c === 'UNSUPPORTED' && diag.param ? `（${diag.param}）` : ''), { ...diag, ...(extra || {}), ...(c === 'USAGE_LIMIT' ? { manageUsageUrl: MANAGE_USAGE_URL } : {}) });
  }
  // 決まった code が無い答え（{"detail":"…"} など）は、状態の番号で分ける。detail は診断の文として扱う
  if (status === 401) return fail('AUTH_FAILED', 'ChatGPT のアカウントの確認に失敗しました', diag);
  if (status === 403) return fail('FORBIDDEN', 'ChatGPT のプランでの利用が断られました（地域・権限などの制限）', diag);
  if (status === 404) return fail('MODEL_NOT_FOUND', CODE_MAP.model_not_found[1], diag);
  if (status === 429) return fail('RATE_LIMITED', '送る回数が多すぎます。少し待ってからやり直してください', diag);
  if (status === 503) return fail('UNAVAILABLE', CODE_MAP.subscription_sharing_usage_unavailable[1], diag);
  return fail('UPSTREAM_ERROR', `ChatGPT のプランでの生成に失敗しました（${status || '通信'}）`, diag);
}

async function readBody(res){
  const text = await res.text().catch(() => '');
  try { return JSON.parse(text); } catch (_) { return text; }
}

/* ---- Responses の逐次の送信（text/event-stream）を読み、最後の文章にまとめる ---- */
export async function readResponseStream(res){
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', deltas = '';
  const finish = r => { try { reader.cancel(); } catch (_) { /* もう閉じている */ } return r; };
  const handle = (evName, data) => {
    let j; try { j = JSON.parse(data); } catch (_) { return null; }   // 壊れた行は読み飛ばす
    const type = (j && j.type) || evName;
    if (type === 'response.output_text.delta' && typeof j.delta === 'string') { deltas += j.delta; return null; }
    if (type === 'response.completed'){
      // 確定した出力の文章を正とする。無ければ途中で受けた差分をつなぐ
      let txt = '';
      for (const item of (j.response && j.response.output) || [])
        if (item && item.type === 'message') for (const c of item.content || []) if (c && c.type === 'output_text' && typeof c.text === 'string') txt += c.text;
      return { ok:true, text: txt || deltas, status:'completed' };
    }
    if (type === 'response.incomplete'){
      const reason = j.response && j.response.incomplete_details && j.response.incomplete_details.reason;
      return fail('INCOMPLETE', `ChatGPT の生成が途中で止まりました${reason ? `（${clip(reason)}）` : ''}。もう一度やり直してください`, { reason: reason || undefined });
    }
    if (type === 'response.failed') return mapUpstreamError(0, { error: (j.response && j.response.error) || {} });
    if (type === 'error') return mapUpstreamError(0, j.error ? j : { error: j });
    return null;
  };
  for (;;){
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream:true });
    let i;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0){
      const block = buf.slice(0, i); buf = buf.slice(i).replace(/^\r?\n\r?\n/, '');
      let ev = '', data = [];
      for (const line of block.split(/\r?\n/)){
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) continue;
      const r = handle(ev, data.join('\n'));
      if (r) return finish(r);
    }
  }
  // 終わりの合図（completed・incomplete・failed）が来ないまま切れた。成功とはみなさない（公式の決まり）
  return fail('INTERRUPTED', 'ChatGPT からの返事が途中で切れました。もう一度やり直してください');
}

/**
 * @param {object} [o]
 * @param {string} [o.configDir] 設定フォルダ（既定 defaultConfigDir()）
 * @param {string} [o.authBase] 認証サーバー（試験用。koma serve は渡さない）
 * @param {string} [o.apiBase]  API（試験用。koma serve は渡さない）
 * @param {string} [o.issuer]   ID トークンの発行者（試験用）
 */
export function createChatGPT(o = {}){
  const store = makeStore(o.configDir || defaultConfigDir());
  const authBase = String(o.authBase || AUTH_BASE).replace(/\/+$/, '');
  const apiBase = String(o.apiBase || API_BASE).replace(/\/+$/, '');
  const issuer = o.issuer || ISSUER;
  const EP = {
    authorize: authBase + '/api/accounts/authorize',
    token: authBase + '/api/accounts/oauth/token',
    revoke: authBase + '/api/accounts/oauth/revoke',
    jwks: authBase + '/.well-known/jwks.json',
  };
  const jwks = createRemoteJWKSet(new URL(EP.jwks));
  let pending = null;       // いま待っているサインインの試み（1つだけ）
  let exchanging = 0;       // 戻りを受け取り、トークンの交換と確認をしている数。終わるまでは「待っている」と答える
  let lastLogin = null;     // 最後のサインインの結果（画面が状態を見に来たときに伝える）
  const refreshing = new Map();   // client_id → 更新中の Promise（同じ process の中の同時更新をまとめる）

  const postForm = (url, form) => fetch(url, {
    method:'POST', redirect:'error', signal: AbortSignal.timeout(30000),
    headers:{ 'content-type':'application/x-www-form-urlencoded', accept:'application/json' },
    body: new URLSearchParams(form).toString()
  });
  const usable = rec => !!(rec && (rec.access_token || rec.refresh_token));
  const hasPlan = rec => !!(rec && Array.isArray(rec.scopes) && rec.scopes.includes(PLAN_SCOPE));
  const fresh = rec => !!(rec && rec.access_token && Date.parse(rec.expires_at || 0) - Date.now() > REFRESH_MARGIN_MS);

  // 利用者がサインアウトしたか。beta.31 のサインアウトは印（signed_out）を付けなかったが、ID トークンを消している。
  // 期限切れ（更新トークンが使えない）では ID トークンを残すので、ID トークンが無ければサインアウトとみなす
  const signedOutRec = rec => !!rec && !usable(rec) && (rec.signed_out === true || !rec.id_token);
  function status(){
    const rec = store.active();
    // 戻りを受け取ってから記録を書くまで（本物の認証サーバーでは交換に時間がかかる）も「待っている」。
    // ここで pending:false を返すと、画面は「まだサインインしていない」のまま見に来るのをやめていた（#262）
    const p = (pending && Date.now() - pending.createdAt < LOGIN_TTL_MS) || exchanging > 0;
    return {
      ok:true, available:true,
      signedIn: usable(rec), plan: usable(rec) && hasPlan(rec),
      // 以前サインインしたアカウント（サインアウト後・期限切れ後も、次のサインインで同じ登録を使う）
      account: rec ? { email: rec.email || '', name: rec.name || '' } : null,
      // トークンが無い理由を分ける。signedOut＝利用者がサインアウトした／needsReauth＝期限切れなどで使えなくなった
      signedOut: signedOutRec(rec),
      needsReauth: !!rec && !usable(rec) && !signedOutRec(rec),
      welcomed: !!(rec && rec.welcomed),
      pending: !!p,
      lastLogin,
      manageUsageUrl: MANAGE_USAGE_URL,
    };
  }

  /** サインインを始める。返す URL をブラウザで開く。port は koma serve が待ち受けている番号 */
  function startLogin({ port, addAccount } = {}){
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return fail('BAD_PORT', '待ち受けの番号が分かりません');
    const host = store.host();
    const prev = addAccount ? null : store.active();
    const p = {
      state: randomToken(), nonce: randomToken(), verifier: randomToken(),
      // 戻り先は 127.0.0.1 の決まった道（localhost にしない・道を変えない。公式の決まり）
      redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
      clientId: prev ? prev.client_id : null, subject: prev ? prev.subject : null,
      logoutEpoch: Number.isSafeInteger(host.logout_epoch) ? host.logout_epoch : 0,
      createdAt: Date.now(),
    };
    const q = new URLSearchParams({
      client_id: p.clientId || NEW_CLIENT,
      ext_agent_host_id: host.ext_agent_host_id,
      response_type:'code', redirect_uri: p.redirectUri, scope: SCOPES, resource: RESOURCE,
      state: p.state, nonce: p.nonce, code_challenge_method:'S256',
      code_challenge: b64url(crypto.createHash('sha256').update(p.verifier).digest()),
    });
    if (!p.clientId) q.set('agent_name_hint', APP_NAME);   // 初回の登録だけ
    // 再認証ではアカウント選択画面を出す。ID トークンとメールアドレスを URL に載せず、画面・履歴に渡さない。
    pending = p; lastLogin = null;
    return { ok:true, url: `${EP.authorize}?${q.toString()}` };
  }

  /** 戻り先（/auth/callback）の問い。結果を lastLogin にも残す */
  async function handleCallback(params){
    exchanging++;
    let r;
    try { r = await callback(params); }
    finally { exchanging--; }
    if (r.ok !== false || r.error.code !== 'BAD_STATE') lastLogin = r.ok ? { ok:true, at: new Date().toISOString() } : { ok:false, code: r.error.code, message: r.error.message, at: new Date().toISOString() };
    return r;
  }
  async function callback(params){
    const get = k => (typeof params.get === 'function' ? params.get(k) : params[k]) || '';
    const p = pending;
    if (!p || Date.now() - p.createdAt > LOGIN_TTL_MS) return fail('NO_PENDING', 'サインインの試みが見つからないか、期限が切れました。Komacut の画面からやり直してください');
    // state を最初に確かめる。合わないときは試みを残す（よそから来た問いで、本物の試みを消させない）
    if (!get('state') || !sameText(get('state'), p.state)) return fail('BAD_STATE', 'サインインの確認に失敗しました（state が合いません）。Komacut の画面からやり直してください');
    pending = null;   // 1回だけ使う
    if (get('error')){
      if (get('error') === 'access_denied') return fail('DENIED', 'サインインが取り消されました');
      return fail('OAUTH_ERROR', `サインインに失敗しました（${clip(get('error'))}）`, { detail: clip(get('error_description')) || undefined });
    }
    let clientId = p.clientId;
    const given = get('client_id');
    if (!clientId){
      // 初回の登録：戻ってきた client_id を使う。無い・入口の名前のままなら、登録が終わっていない
      if (!given || given === NEW_CLIENT) return fail('INCOMPLETE', '登録が終わりませんでした。もう一度サインインしてください');
      clientId = given;
    } else if (given && given !== clientId){
      return fail('CLIENT_MISMATCH', '前回と違う登録が返ってきました。記録は変えていません。もう一度サインインしてください');
    }
    if (!get('code')) return fail('NO_CODE', 'サインインの結果に code がありません。もう一度サインインしてください');

    let res;
    try {
      res = await postForm(EP.token, { grant_type:'authorization_code', client_id: clientId, code: get('code'),
                                       code_verifier: p.verifier, redirect_uri: p.redirectUri, resource: RESOURCE });
    } catch (e) { return fail('UNAVAILABLE', `認証サーバーに接続できませんでした: ${clip(e.message)}`); }
    const tok = await readBody(res);
    if (!res.ok){
      const code = tok && typeof tok === 'object' ? tok.error : '';
      if (code === 'invalid_grant') return fail('REAUTH', 'サインインの結果が使えませんでした。もう一度サインインしてください');
      return fail('TOKEN_ERROR', `トークンを受け取れませんでした（${res.status}${code ? ' ' + clip(code) : ''}）`);
    }
    if (!tok || typeof tok !== 'object' || typeof tok.access_token !== 'string' || typeof tok.id_token !== 'string')
      return fail('TOKEN_ERROR', 'トークンの形が想定と違います');

    // ID トークンを確かめる：署名（OpenAI の JWKS）・発行者・宛先（client_id）・期限・nonce
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(tok.id_token, jwks, { issuer, audience: clientId, algorithms:['RS256'], clockTolerance: 60 }));
    } catch (e) { return fail('BAD_ID_TOKEN', `ID トークンを確かめられませんでした: ${clip(e.code || e.message)}`); }
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return fail('BAD_ID_TOKEN', 'ID トークンに有効期限がありません');
    if (!claims.nonce || !sameText(claims.nonce, p.nonce)) return fail('BAD_ID_TOKEN', 'ID トークンを確かめられませんでした（nonce が合いません）');
    if (typeof claims.sub !== 'string' || !claims.sub) return fail('BAD_ID_TOKEN', 'ID トークンに本人の識別子がありません');
    const scopes = String(tok.scope || '').split(/\s+/).filter(Boolean);
    const discardToken = async () => {
      if (typeof tok.refresh_token !== 'string' || !tok.refresh_token) return;
      try { await postForm(EP.revoke, { token:tok.refresh_token, token_type_hint:'refresh_token', client_id:clientId }); }
      catch (_) { /* 保存していないトークンの取り消しは最善を尽くす */ }
    };
    try {
      // サインアウトと保存を同じ順序で直列化する。通信中にサインアウトした試みは保存しない。
      const result = await withFileLock(store.hostFile, async () => {
        const host = store.host();
        if ((Number.isSafeInteger(host.logout_epoch) ? host.logout_epoch : 0) !== p.logoutEpoch)
          return fail('CANCELLED', 'サインアウトしたため、サインインを取り消しました。もう一度やり直してください');
        return withFileLock(store.accFile(clientId), async () => {
          const prev = store.account(clientId);
          // 同じ登録で別の人が戻ってきたら、記録を置き換えない
          if ((p.subject && claims.sub !== p.subject) || (prev && prev.subject && prev.subject !== claims.sub))
            return fail('ACCOUNT_MISMATCH', '前回と違う ChatGPT アカウントでサインインされました。記録は変えていません。「別のアカウントで」からサインインしてください');
          const now = Date.now();
          store.saveAccount({
            issuer, subject: claims.sub, email: typeof claims.email === 'string' ? claims.email : (prev && prev.email) || '',
            name: typeof claims.name === 'string' ? claims.name : (prev && prev.name) || '',
            client_id: clientId, ext_agent_host_id: host.ext_agent_host_id,
            id_token: tok.id_token, access_token: tok.access_token, refresh_token: typeof tok.refresh_token === 'string' ? tok.refresh_token : '',
            token_type: tok.token_type || 'Bearer',
            expires_at: new Date(now + (Number(tok.expires_in) > 0 ? Number(tok.expires_in) : 3600) * 1000).toISOString(),
            scopes, saved_at: new Date(now).toISOString(),
            welcomed: !!(prev && prev.welcomed), signed_out: false,
          });
          store.setActive(clientId);
          return { ok:true, plan: scopes.includes(PLAN_SCOPE), email: typeof claims.email === 'string' ? claims.email : '' };
        });
      });
      if (!result.ok) await discardToken();
      return result;
    } catch (e) {
      await discardToken();
      return fail('UNAVAILABLE', `サインインの記録を保存できませんでした: ${clip(e.message)}`);
    }
  }

  /** 使えるアクセストークンを返す。期限が近ければ更新する（force で必ず更新） */
  async function accessToken(clientId, { force = false, stale = '' } = {}){
    const rec0 = store.account(clientId);
    if (!force && fresh(rec0)) return { ok:true, token: rec0.access_token };
    if (refreshing.has(clientId)) return refreshing.get(clientId);
    const job = (async () => {
      try {
        return await withFileLock(store.accFile(clientId), async () => {
          const rec = store.account(clientId);   // 鍵を取ったあとに読み直す（別の koma serve が更新したかもしれない）
          if (!rec) return fail('NOT_SIGNED_IN', 'ChatGPT にサインインしていません');
          if (fresh(rec) && (!force || rec.access_token !== stale)) return { ok:true, token: rec.access_token };
          if (!rec.refresh_token) return fail('REAUTH', 'ChatGPT にもう一度サインインしてください');
          let res;
          try {
            res = await postForm(EP.token, { grant_type:'refresh_token', client_id: rec.client_id,
                                             refresh_token: rec.refresh_token, resource: RESOURCE });   // scope は送らない（今の許可を保つ）
          } catch (e) { return fail('UNAVAILABLE', `認証サーバーに接続できませんでした: ${clip(e.message)}`); }   // 一時的な失敗では消さない
          const tok = await readBody(res);
          if (!res.ok){
            const code = tok && typeof tok === 'object' ? String(tok.error || '') : '';
            if (TERMINAL_REFRESH.has(code)){
              // 更新トークンがもう使えない。トークンを消し、登録（client_id）と本人は残して、次のサインインで使う
              store.saveAccount({ ...rec, access_token:'', refresh_token:'', expires_at:'', saved_at: new Date().toISOString() });
              return fail('REAUTH', 'ChatGPT のサインインの期限が切れました。もう一度サインインしてください', { upstreamCode: code });
            }
            if (code === 'invalid_client') return fail('CLIENT_ERROR', 'ChatGPT の登録が使えません。「別のアカウントで」からサインインし直してください', { upstreamCode: code });
            return fail('UNAVAILABLE', `トークンを更新できませんでした（${res.status}）。少し待ってからやり直してください`);
          }
          if (!tok || typeof tok !== 'object' || typeof tok.access_token !== 'string') return fail('TOKEN_ERROR', 'トークンの形が想定と違います');
          const now = Date.now();
          // アクセストークン・期限・許可の範囲・入れ替わった更新トークンを、まとめて置き換える（公式の決まり）
          const next = { ...rec, access_token: tok.access_token,
            refresh_token: typeof tok.refresh_token === 'string' && tok.refresh_token ? tok.refresh_token : rec.refresh_token,
            expires_at: new Date(now + (Number(tok.expires_in) > 0 ? Number(tok.expires_in) : 3600) * 1000).toISOString(),
            scopes: tok.scope ? String(tok.scope).split(/\s+/).filter(Boolean) : rec.scopes,
            id_token: typeof tok.id_token === 'string' && tok.id_token ? tok.id_token : rec.id_token,
            saved_at: new Date(now).toISOString() };
          store.saveAccount(next);
          return { ok:true, token: next.access_token };
        });
      } catch (e) {
        return fail('UNAVAILABLE', e.code === 'LOCK_TIMEOUT' ? 'ほかの koma serve がトークンを更新中です。少し待ってからやり直してください' : `トークンを更新できませんでした: ${clip(e.message)}`);
      } finally { refreshing.delete(clientId); }
    })();
    refreshing.set(clientId, job);
    return job;
  }

  // 推論・一覧の前の確認。サインインとプランの許可が無ければ送らない
  function activePlan(){
    const rec = store.active();
    if (!usable(rec)) return rec ? fail('REAUTH', 'ChatGPT にもう一度サインインしてください') : fail('NOT_SIGNED_IN', 'ChatGPT にサインインしていません。⚙ AI設定の「Continue with ChatGPT」からサインインしてください');
    if (!hasPlan(rec)) return fail('PLAN_NOT_ALLOWED', 'ChatGPT のプランの利用が許可されていません。もう一度サインインして許可するか、API キーを使ってください');
    return { ok:true, rec };
  }

  // API を呼ぶ。401 は1回だけトークンを更新して送り直す。503 は決まった回数だけ待って送り直す
  async function callApi(make){
    const a = activePlan(); if (!a.ok) return a;
    const requestEpoch = store.host().logout_epoch;
    let t = await accessToken(a.rec.client_id); if (!t.ok) return t;
    let retried401 = false, i503 = 0;
    for (;;){
      // 更新待ち・503 の再送待ちの間にサインアウトしたら、その依頼はもう送らない。
      // 別の koma serve からのサインアウトも、保存した世代の変化で検出する。
      if (store.host().logout_epoch !== requestEpoch)
        return fail('REAUTH', 'ChatGPT にもう一度サインインしてください');
      let res;
      try { res = await make(t.token); }
      catch (e) {
        if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return fail('TIMEOUT', 'ChatGPT からの返事が時間内に来ませんでした。もう一度やり直してください');
        return fail('UNAVAILABLE', `ChatGPT に接続できませんでした: ${clip(e && e.message)}`);
      }
      if (res.ok) return { ok:true, res };
      const requestId = res.headers.get('x-request-id') || '';
      const body = await readBody(res);
      const mapped = mapUpstreamError(res.status, body, requestId);
      if (res.status === 401 && !retried401){
        retried401 = true;
        const r = await accessToken(a.rec.client_id, { force:true, stale: t.token });
        if (!r.ok) return r.error.code === 'REAUTH' ? r : mapped;   // 更新が「もう使えない」と答えたときだけ、サインインし直してもらう
        t = r; continue;
      }
      if (mapped.error.code === 'UNAVAILABLE' && i503 < RETRY_503_MS.length){ await sleep(RETRY_503_MS[i503++]); continue; }
      return mapped;
    }
  }

  /** モデルの一覧（visibility が list のものを、提供元の並びのまま） */
  async function models(){
    const r = await callApi(token => fetch(apiBase + '/models', { redirect:'error', signal: AbortSignal.timeout(30000),
      headers:{ authorization: 'Bearer ' + token, accept:'application/json' } }));
    if (!r.ok) return r;
    const j = await readBody(r.res);
    const list = (j && Array.isArray(j.models) ? j.models : [])
      .filter(m => m && m.visibility === 'list' && typeof m.slug === 'string' && m.slug)
      .map(m => ({ slug: m.slug, name: typeof m.display_name === 'string' ? m.display_name : m.slug }));
    return { ok:true, models: list };
  }

  /** 構成AIの1回の生成。instructions は指示、input は利用者の文。返すのは確定した文章だけ */
  async function respond({ model, instructions, input } = {}){
    if (typeof instructions !== 'string' || typeof input !== 'string' || !input.trim())
      return fail('BAD_REQUEST', '指示と本文が必要です');
    if (instructions.length + input.length > 2 * 1024 * 1024) return fail('TOO_LARGE', '送る文が大きすぎます');
    let m = typeof model === 'string' ? model.trim() : '';
    if (!m){
      // モデルを選んでいないときは、このアカウントの一覧の先頭を使う
      const l = await models(); if (!l.ok) return l;
      if (!l.models.length) return fail('MODEL_NOT_FOUND', 'この ChatGPT アカウントで使えるモデルが見つかりませんでした');
      m = l.models[0].slug;
    }
    const r = await callApi(token => fetch(apiBase + '/responses', {
      method:'POST', redirect:'error', signal: AbortSignal.timeout(INFER_TIMEOUT_MS),
      headers:{ authorization: 'Bearer ' + token, 'content-type':'application/json', accept:'text/event-stream' },
      // 指示は instructions に入れる（system の役割は受け付けられない）。stream:true・store:false は必須（公式の決まり）
      body: JSON.stringify({ model: m, instructions, input:[{ role:'user', content: input }], stream:true, store:false })
    }));
    if (!r.ok) return r;
    try {
      const out = await readResponseStream(r.res);
      return out.ok ? { ...out, model: m } : out;
    } catch (e) {
      if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return fail('TIMEOUT', 'ChatGPT からの返事が時間内に来ませんでした。もう一度やり直してください');
      return fail('INTERRUPTED', 'ChatGPT からの返事が途中で切れました。もう一度やり直してください');
    }
  }

  /** サインアウト：更新トークンを取り消し、手元のトークンを消す。登録（client_id）と本人は次のサインインのために残す */
  async function logout(){
    let rec = null;
    try {
      // 初回サインイン前にも host の保存先を用意する（進行中の初回サインインを取り消すため）。
      store.host();
      await withFileLock(store.hostFile, async () => {
        const host = store.host();
        host.logout_epoch = (Number.isSafeInteger(host.logout_epoch) ? host.logout_epoch : 0) + 1;
        store.saveHost(host);
        if (typeof host.active !== 'string') return;
        await withFileLock(store.accFile(host.active), async () => {
          rec = store.account(host.active);
          if (!rec) return;
          // 取り消し通信より先に手元のトークンを消す。更新・認証の保存と競合させない。
          store.saveAccount({ ...rec, access_token:'', refresh_token:'', id_token:'', expires_at:'', scopes:[], signed_out:true, saved_at: new Date().toISOString() });
        });
      });
    } catch (e) {
      return fail('UNAVAILABLE', `サインアウトの記録を保存できませんでした: ${clip(e.message)}`);
    }
    pending = null;
    if (!rec) return { ok:true, revoked:true };
    let revoked = !rec.refresh_token;   // 取り消すものが無ければ、取り消し済みと同じ
    if (rec.refresh_token){
      for (let i = 0; i < 3 && !revoked; i++){
        try {
          const res = await postForm(EP.revoke, { token: rec.refresh_token, token_type_hint:'refresh_token', client_id: rec.client_id });
          if (res.ok) { revoked = true; break; }          // 空の 200 が成功（取り消し済みのトークンでも 200）
          if (res.status < 500) break;                     // 4xx は送り直しても変わらない
        } catch (_) { /* 通信の失敗は、間を空けて送り直す */ }
        if (i < 2) await sleep(500 * (i + 1) * 2);
      }
    }
    return { ok:true, revoked };
  }

  /** 初回の説明（You're using your ChatGPT plan）を出し終えた。次のサインインでは出さない */
  async function markWelcomed(){
    const rec = store.active();
    if (!rec) return fail('NOT_SIGNED_IN', 'ChatGPT にサインインしていません');
    try {
      return await withFileLock(store.accFile(rec.client_id), async () => {
        const current = store.account(rec.client_id);
        if (!current) return fail('NOT_SIGNED_IN', 'ChatGPT にサインインしていません');
        store.saveAccount({ ...current, welcomed:true });
        return { ok:true };
      });
    } catch (e) {
      return fail('UNAVAILABLE', `サインインの記録を保存できませんでした: ${clip(e.message)}`);
    }
  }

  return { status, startLogin, handleCallback, models, respond, logout, markWelcomed, get configRoot(){ return store.root; } };
}
