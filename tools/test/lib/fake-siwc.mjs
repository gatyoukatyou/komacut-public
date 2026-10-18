/**
 * 試験用の偽の OpenAI（Sign in with ChatGPT の認証サーバーと、プラン利用の Responses API）。Komacut #262。
 * 本物の手順（公開文書）の形をまねる。PKCE・戻り先・resource・更新トークンの入れ替わり・逐次の送信を確かめる。
 *
 * 振る舞いは opts を書き換えて変える（例：fake.opts.scope から chatgpt.tokens.use.direct を外す）。
 * Responses の振る舞いは model の名前で選ぶ（ok / limit / limit-stream / incomplete / cut / unavail / notelig）。
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

export const FAKE_ISSUER = 'https://fake-issuer.test';
const FULL_SCOPE = 'chatgpt.tokens.use.direct email offline_access openid profile resource.invoke';

export async function startFakeSiwc(){
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');            // 署名の偽造を試す鍵（JWKS に載せない）
  const jwk = { ...(await exportJWK(publicKey)), kid:'k1', alg:'RS256', use:'sig' };
  const opts = {
    scope: FULL_SCOPE, sub: 'user-sub-1', email: 'user@example.com', name: 'Test User',
    nonceOverride: null, audOverride: null, badSignature: false, omitIdTokenExpiry: false,
    omitClientId: false, clientIdOverride: null, deny: false,
    refreshError: null,           // 'invalid_grant' など。更新を断る
    revokeStatus: 200,
    expiresIn: 3600,
    unavailCount: 0,              // model 'unavail' のとき、何回 503 を返すか
    reply: null,                  // 返す文章（null なら「こんにちは、<本文の先頭>」）
    tokenDelayMs: 0,              // 認可コードの交換を遅らせる（本物の認証サーバーの遅さの再現）
  };
  const log = { token: [], refresh: 0, revoke: [], responses: [], models: 0, authorize: [] };
  const codes = new Map();        // code → 認可の中身
  const clients = new Set();      // 発行した client_id
  const access = new Set();       // 有効なアクセストークン
  const refresh = new Map();      // 更新トークン → client_id（使ったら消す）
  let n = 0;

  const idToken = async (aud, nonce, sub) => {
    const jwt = new SignJWT({ nonce: opts.nonceOverride ?? nonce, email: opts.email, name: opts.name })
      .setProtectedHeader({ alg:'RS256', kid:'k1' }).setIssuer(FAKE_ISSUER).setSubject(sub).setAudience(opts.audOverride ?? aud).setIssuedAt();
    if (!opts.omitIdTokenExpiry) jwt.setExpirationTime('1h');
    return jwt.sign(opts.badSignature ? other.privateKey : privateKey);
  };
  const issue = async (clientId, nonce, sub) => {
    n++;
    const at = `at-${n}-${crypto.randomBytes(6).toString('hex')}`, rt = `rt-${n}-${crypto.randomBytes(6).toString('hex')}`;
    access.add(at); refresh.set(rt, clientId);
    const body = { access_token: at, refresh_token: rt, token_type:'Bearer', expires_in: opts.expiresIn, scope: opts.scope,
                   earliest_refresh_at: Math.floor(Date.now()/1000) + 60 };
    if (nonce !== undefined) body.id_token = await idToken(clientId, nonce, sub);
    return body;
  };
  const send = (res, code, body, headers = {}) => {
    const s = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(code, { 'content-type': typeof body === 'string' ? 'text/plain' : 'application/json', ...headers });
    res.end(s);
  };
  const readForm = async req => { let s = ''; for await (const c of req) s += c; return new URLSearchParams(s); };
  const readJSON = async req => { let s = ''; for await (const c of req) s += c; try { return JSON.parse(s); } catch (_) { return null; } };
  const sse = (res, events, { end = true } = {}) => {
    res.writeHead(200, { 'content-type':'text/event-stream', 'x-request-id':'req_fake' });
    for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    if (end) res.end(); else setTimeout(() => res.destroy(), 50);   // 届いてから切る（途中で切れた、の再現）
  };

  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    try {
      if (u.pathname === '/.well-known/jwks.json') return send(res, 200, { keys:[jwk] });

      // 認可：同意したことにして、戻り先へ code を付けて送り返す（ブラウザの試験で使う）
      if (u.pathname === '/api/accounts/authorize'){
        const q = u.searchParams; log.authorize.push(Object.fromEntries(q));
        const redirect = new URL(q.get('redirect_uri'));
        if (opts.deny){ redirect.searchParams.set('error', 'access_denied'); redirect.searchParams.set('state', q.get('state')); }
        else {
          let clientId = q.get('client_id');
          if (clientId === 'dynamic_agent_client'){ clientId = `oaiapp_${crypto.randomBytes(5).toString('hex')}`; clients.add(clientId); }
          const code = `code-${crypto.randomBytes(6).toString('hex')}`;
          codes.set(code, { clientId, challenge: q.get('code_challenge'), redirect: q.get('redirect_uri'), nonce: q.get('nonce'),
                            resource: q.get('resource'), sub: opts.sub });
          redirect.searchParams.set('code', code);
          redirect.searchParams.set('state', q.get('state'));
          redirect.searchParams.set('scope', opts.scope);
          if (q.get('client_id') === 'dynamic_agent_client' && !opts.omitClientId) redirect.searchParams.set('client_id', opts.clientIdOverride || clientId);
          else if (opts.clientIdOverride) redirect.searchParams.set('client_id', opts.clientIdOverride);
        }
        res.writeHead(302, { location: redirect.href }); return res.end();
      }

      if (u.pathname === '/api/accounts/oauth/token' && req.method === 'POST'){
        const f = await readForm(req); const g = k => f.get(k);
        log.token.push(Object.fromEntries(f));
        if (g('client_secret')) return send(res, 400, { error:'invalid_request' });
        if (g('grant_type') === 'authorization_code'){
          if (opts.tokenDelayMs) await new Promise(r => setTimeout(r, opts.tokenDelayMs));
          const c = codes.get(g('code')); codes.delete(g('code'));
          if (!c) return send(res, 400, { error:'invalid_grant' });
          const challenge = crypto.createHash('sha256').update(g('code_verifier') || '').digest('base64url');
          if (challenge !== c.challenge || g('redirect_uri') !== c.redirect || g('client_id') !== c.clientId
              || g('resource') !== 'https://api.openai.com/v1' || c.resource !== 'https://api.openai.com/v1')
            return send(res, 400, { error:'invalid_grant' });
          return send(res, 200, await issue(c.clientId, c.nonce, c.sub));
        }
        if (g('grant_type') === 'refresh_token'){
          log.refresh++;
          if (opts.refreshError) return send(res, 400, { error: opts.refreshError });
          const owner = refresh.get(g('refresh_token'));
          if (!owner) return send(res, 400, { error:'refresh_token_reused' });
          if (owner !== g('client_id') || g('resource') !== 'https://api.openai.com/v1' || g('scope')) return send(res, 400, { error:'invalid_request' });
          refresh.delete(g('refresh_token'));                 // 使った更新トークンは無効（入れ替わり）
          await new Promise(r => setTimeout(r, 50));          // 同時更新の競合を起こしやすくする
          return send(res, 200, await issue(owner));
        }
        return send(res, 400, { error:'unsupported_grant_type' });
      }

      if (u.pathname === '/api/accounts/oauth/revoke' && req.method === 'POST'){
        const f = await readForm(req); log.revoke.push(Object.fromEntries(f));
        if (opts.revokeStatus === 200) refresh.delete(f.get('token'));
        res.writeHead(opts.revokeStatus); return res.end();
      }

      // ---- API ----
      const bearer = String(req.headers.authorization || '').replace(/^Bearer /, '');
      if (u.pathname === '/v1/models' && req.method === 'GET'){
        log.models++;
        if (!access.has(bearer)) return send(res, 401, { error:{ code:'subscription_sharing_invalid_user', message:'bad token' } });
        return send(res, 200, { models:[
          { slug:'gpt-fake-1', display_name:'Fake 1', visibility:'list' },
          { slug:'gpt-fake-hidden', display_name:'Hidden', visibility:'hide' },
          { slug:'gpt-fake-2', display_name:'Fake 2', visibility:'list' } ] });
      }
      if (u.pathname === '/v1/responses' && req.method === 'POST'){
        const b = await readJSON(req);
        log.responses.push({ body: b, bearer });
        if (!access.has(bearer)) return send(res, 401, { error:{ code:'subscription_sharing_invalid_user', message:'expired' } }, { 'x-request-id':'req_401' });
        if (!b || b.stream !== true || b.store !== false) return send(res, 400, { error:{ code:'subscription_sharing_unsupported_capability', param:'stream', message:'stream/store' } });
        if ((b.input || []).some(m => m.role === 'system')) return send(res, 400, { error:{ message:'system role rejected' } });
        const model = b.model;
        if (model === 'limit') return send(res, 429, { error:{ code:'subscription_sharing_usage_limit_exceeded', message:'limit' } }, { 'x-request-id':'req_429' });
        if (model === 'notelig') return send(res, 403, { error:{ code:'subscription_sharing_user_not_eligible', message:'not eligible' } });
        if (model === 'unavail' && opts.unavailCount > 0){ opts.unavailCount--; return send(res, 503, { detail:'try later' }); }
        const text = opts.reply != null ? opts.reply : `こんにちは、${b.input[0].content.slice(0, 20)}`;
        const delta = [...text].map(ch => ({ type:'response.output_text.delta', delta: ch }));
        if (model === 'limit-stream') return sse(res, [delta[0], { type:'response.failed', response:{ error:{ code:'subscription_sharing_usage_limit_exceeded', message:'limit' } } }]);
        if (model === 'incomplete') return sse(res, [...delta, { type:'response.incomplete', response:{ incomplete_details:{ reason:'max_output_tokens' } } }]);
        if (model === 'cut') return sse(res, delta.slice(0, 2), { end:false });
        return sse(res, [{ type:'response.created', response:{} }, ...delta,
          { type:'response.completed', response:{ output:[{ type:'message', content:[{ type:'output_text', text }] }] } }]);
      }
      send(res, 404, { error:'not found' });
    } catch (e) { send(res, 500, { error: String(e.message) }); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  return {
    base, apiBase: base + '/v1', issuer: FAKE_ISSUER, opts, log,
    /** いま有効なアクセストークンをすべて無効にする（提供元が取り消した、の再現） */
    revokeAllAccess(){ access.clear(); },
    validRefresh(){ return [...refresh.keys()]; },
    close: () => new Promise(r => srv.close(r)),
  };
}
