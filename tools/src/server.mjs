/**
 * 同期サーバー — AI と人が同じ1つの文書を編集するための土台。
 *
 * studio.html を配信し、作品データを1つ預かる。
 * 誰かが書き換えると版番号が上がり、開いている全員に SSE で知らせる。
 *
 * 競合は「黙って上書きしない」方針。書き込みは自分が見た版番号を添えて送り、
 * 一致しなければ 409 を返して、呼び出し側に読み直させる。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import crypto from 'node:crypto';
import { aiRelayHosts, FIG3D_PACK } from '../../src/core.mjs';
import { createChatGPT, CALLBACK_PATH } from './chatgpt.mjs';

// AI 中継が転送してよいホスト。ここに無いものへは飛ばさない（踏み台化の防止）。
// 画面の提供元の表と同じ core の表から作る（#139 の 4。以前はここに手で書き写していた）
export const AI_HOSTS = aiRelayHosts();
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');

/** 中継の返事に付けてよい Content-Type。AI の提供元が返すのは JSON・逐次の送信（event-stream）・画像だけ。
    それ以外（text/html・image/svg+xml など、ページとして開けるもの）は application/octet-stream に置き換える */
export const RELAY_TYPES = new Set(['application/json', 'text/event-stream', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export function relayContentType(ct){
  const mime = String(ct || '').split(';')[0].trim().toLowerCase();
  if (!ct) return 'application/json';            // 提供元が付けなかったときは、これまでどおり JSON とみなす
  return RELAY_TYPES.has(mime) ? String(ct) : 'application/octet-stream';
}

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
// サインインの戻り先で見せるページ。スクリプトは置かない（CSP で禁止）。言語は分からないので日英を並べる
function callbackPage(r){
  const ok = r.ok;
  const head = ok ? '✅ ChatGPT にサインインしました / Signed in with ChatGPT' : '⚠ サインインできませんでした / Sign-in failed';
  const body = ok
    ? (r.plan ? 'このタブを閉じて、Komacut に戻ってください。<br>Close this tab and return to Komacut.'
              : 'サインインはできましたが、ChatGPT のプランの利用は許可されませんでした。Komacut に戻ってください。<br>Signed in, but ChatGPT plan usage was not allowed. Return to Komacut.')
    : escapeHtml(r.error.message) + '<br>Return to Komacut and try again.';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komacut</title>`
    + `<style>body{font:16px/1.7 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 16px;color:#222;background:#fafafa}h1{font-size:20px}</style></head>`
    + `<body><h1>${head}</h1><p>${body}</p></body></html>`;
}
// ChatGPT のプランの答えの code を、HTTP の状態の番号にする（画面は本文の ok を見る。番号は道具やログのため）
const CHATGPT_HTTP = { BAD_REQUEST:400, BAD_JSON:400, BAD_PORT:400, TOO_LARGE:413, NOT_SIGNED_IN:403, REAUTH:403, PLAN_NOT_ALLOWED:403,
  NOT_ELIGIBLE:403, FORBIDDEN:403, USAGE_LIMIT:429, RATE_LIMITED:429, UNAVAILABLE:503, TIMEOUT:504 };

export function createServer({ studio, sessionFile, extraHosts, chatgpt } = {}) {
  const STUDIO = studio || path.join(ROOT, 'studio.html');
  // 検証用の追加ホスト（createServer の引数でのみ渡せる。koma serve は渡さない）。
  // 偽サーバーで中継経路を通すためのもの。ここに足したホストは https 以外も許す。
  const TEST_HOSTS = new Set(extraHosts || []);
  // ChatGPT のプラン（#262）。試験だけが設定フォルダと偽の接続先を渡す（koma serve は渡さない）。使われるまで作らない
  let GPT = null;
  const gpt = () => (GPT ||= createChatGPT(chatgpt || {}));

  let doc = null;      // 作品データ（project save が返す JSON 文字列）
  let rev = 0;         // 版番号。書き換えるたびに増える
  let updatedBy = null;
  let updatedAt = null;
  const clients = new Set();

  // H-2: 書き込み（PUT /api/doc）にだけトークンを要求する。読み取り系は開放のまま。
  // トークンは起動ごとに発行（KOMA_SYNC_TOKEN で固定可）。ブラウザ画面は URL の ?token=
  // から送り、CLI/MCP は KOMA_SYNC_TOKEN を使う。残留リスクの判断記録は PR 本文参照。
  const SYNC_TOKEN = process.env.KOMA_SYNC_TOKEN || crypto.randomBytes(16).toString('hex');
  const matchToken = (req, want) => {
    if (!want) return false;
    try {
      const q = new URL(req.url, 'http://localhost').searchParams.get('token');
      if (q && q === want) return true;
    } catch (_) { /* 壊れた URL は、トークンが無いものとして扱う */ }
    const h = req.headers['x-sync-token'];
    return typeof h === 'string' && h === want;
  };
  const syncAuthed = req => matchToken(req, SYNC_TOKEN);
  // H-2 第2段：読み取り認証は任意。KOMA_SYNC_READ_TOKEN を設定したときだけ要求する。
  // 既定は開放のまま（変えると既存利用が壊れるため）
  const READ_TOKEN = process.env.KOMA_SYNC_READ_TOKEN || '';
  const readAuthed = req => {
    if (!READ_TOKEN) return true;
    return matchToken(req, READ_TOKEN);
  };
  const readUnauthorized = (res) => json(res, 401, { ok:false, error:{ code:'UNAUTHORIZED',
    message:'読み取りにはトークンが必要です',
    hint:'URL の ?token= か x-sync-token ヘッダで KOMA_SYNC_READ_TOKEN を付けてください' } });

  if (sessionFile && fs.existsSync(sessionFile)) {
    try { doc = fs.readFileSync(sessionFile, 'utf8'); rev = 1; }
    catch (e) { process.stderr.write(`[Komacut] 作業ファイルを読めないため、空の作品から始めます（${sessionFile}）: ${e.message}\n`); }
  }

  const broadcast = () => {
    const line = `data: ${JSON.stringify({ rev, updatedBy, updatedAt })}\n\n`;
    for (const res of clients) { try { res.write(line); } catch (_) { clients.delete(res); } }
  };

  const json = (res, code, body) => {
    const s = JSON.stringify(body);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8',
                          'content-length': Buffer.byteLength(s) });
    res.end(s);
  };

  // M-11: DNS rebinding 対策。/api/* はループバック宛の Host のみ受け付ける。
  // Origin が付いていて外部なら既存の検査（/api/ai）または下の外部Origin拒否で断る。
  // Host が無い（HTTP/1.0 等）ときは検証不能なので通す。同一ホストの任意ポートは許可
  // （人間の実利用：127.0.0.1/localhost のどれで開いても壊れない）。
  const hostNameOf = h => {
    if (typeof h !== 'string' || !h) return '';
    let s = h.trim().toLowerCase();
    if (s.startsWith('[')) { const i = s.indexOf(']'); s = i < 0 ? '' : s.slice(1, i); return s; }
    return s.split(':')[0];
  };
  const isLoopbackHost = h => h === '127.0.0.1' || h === 'localhost' || h === '::1';
  const badHost = req => {
    const h = hostNameOf(req.headers.host);
    return h !== '' && !isLoopbackHost(h);
  };
  const originOf = req => (typeof req.headers.origin === 'string' ? req.headers.origin : '');
  const badOrigin = req => {
    const o = originOf(req);
    if (!o) return false;
    const m = /^https?:\/\/([^/:]+)(:\d+)?$/i.exec(o);
    // 書式不明の Origin は通さない（送ってきた以上は検証する）
    if (!m) return true;
    return !isLoopbackHost(m[1].toLowerCase());
  };
  // /api/* の共通門番。真を返したら応答済み
  const apiGuard = (req, res) => {
    if (badHost(req)) {
      json(res, 403, { ok:false, error:{ code:'BAD_HOST',
        message:`このサーバーはループバックからのみ使えます（受信した Host: ${req.headers.host}）`,
        hint:'127.0.0.1 / localhost で開いてください' } });
      return true;
    }
    if (badOrigin(req)) {
      json(res, 403, { ok:false, error:{ code:'BAD_ORIGIN',
        message:`外部の Origin からは使えません（受信した Origin: ${originOf(req)}）`,
        hint:'koma serve で開いた画面から呼んでください' } });
      return true;
    }
    return false;
  };

  const server = http.createServer(async (req, res) => {
    try {
    const u = new URL(req.url, 'http://localhost');

    // ---- AI 中継（CORS で直接叩けない提供元のため） ----
    // ブラウザから提供元を直接呼ぶと、提供元が CORS を許可していない場合に失敗する。
    // ローカル版ではここが代わりに呼ぶ。Node にはブラウザのような同一生成元制限がない。
    //
    // 開いた中継は危険なので、次の3つで塞いでいる:
    //   1. 転送先ホストは AI_HOSTS の許可リストのみ（内部アドレスへは飛ばせない）
    //   2. https のみ
    //   3. Origin がこのサーバー自身のときだけ受け付ける
    //      （利用者が見ている別のサイトが、この中継を踏み台にできないようにする）
    if (u.pathname === '/api/ai') {
      // 中継の返事は、どれもページとして開かせない（監査での確認）。
      // 提供元の返事が HTML や SVG だと、このサーバーと同じ配信元の文書になり、保存された API キーを読めてしまう
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (req.method !== 'POST')
        return json(res, 405, { ok:false, error:{ code:'METHOD_NOT_ALLOWED',
          message:'POST のみ受け付けます', hint:'POST /api/ai に {url, method, headers, body} を送ってください' } });

      if (apiGuard(req, res)) return;

      let raw = '';
      req.setEncoding('utf8');   // チャンク境界でマルチバイト文字が化けないようにする
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8 * 1024 * 1024)
          return json(res, 413, { ok:false, error:{ code:'TOO_LARGE',
            message:'本文が大きすぎます（8MBまで）', hint:'画像を小さくしてください' } });
      }
      let spec; try { spec = JSON.parse(raw || '{}'); }
      catch (e) { return json(res, 400, { ok:false, error:{ code:'BAD_JSON',
        message:'本文が JSON ではありません', hint:'{url, method, headers, body} を送ってください' } }); }

      if(!spec || typeof spec!=='object' || Array.isArray(spec) ||
         typeof spec.url!=='string' ||
         (spec.headers!=null && (typeof spec.headers!=='object'||Array.isArray(spec.headers))) ||
         (spec.method!=null && !['GET','POST'].includes(spec.method)) ||
         (spec.body!=null && typeof spec.body!=='string'))
        return json(res,400,{ok:false,error:{code:'BAD_REQUEST',message:'Invalid relay request'}});
      let target; try { target = new URL(spec.url); }
      catch (e) { return json(res, 400, { ok:false, error:{ code:'BAD_URL',
        message:`転送先URLが不正です: ${spec.url}`, hint:'https://… の完全なURLを指定してください' } }); }
      if (target.protocol !== 'https:' && !TEST_HOSTS.has(target.hostname))
        return json(res, 400, { ok:false, error:{ code:'NOT_HTTPS',
          message:`https 以外へは転送しません（${target.protocol}）`, hint:'https のエンドポイントを指定してください' } });
      if (!AI_HOSTS.has(target.hostname) && !TEST_HOSTS.has(target.hostname))
        return json(res, 403, { ok:false, error:{ code:'HOST_NOT_ALLOWED',
          message:`${target.hostname} へは転送しません`,
          hint:`許可しているのは: ${[...AI_HOSTS].join(', ')}。増やす場合は tools/src/server.mjs の AI_HOSTS を編集してください` } });

      // 転送するヘッダも絞る。利用者のCookieなどは送らない
      const HEADER_OK = new Set(['content-type','authorization','x-api-key','anthropic-version',
                                 'anthropic-dangerous-direct-browser-access','http-referer','x-title']);
      const headers = {};
      for (const [k, v] of Object.entries(spec.headers || {}))
        if (HEADER_OK.has(String(k).toLowerCase())) headers[k] = v;

      try {
        const up = await fetch(target.href, {
          method: spec.method || 'POST', headers, redirect:'error',
          body: spec.body == null ? undefined : spec.body,
          signal: AbortSignal.timeout(180000)
        });
        // 本文はバイト列のまま返す（#228）。文字列として読み直すと、画像のバイトが置き換え文字に化ける
        const body = Buffer.from(await up.arrayBuffer());
        res.writeHead(up.status, { 'content-type': relayContentType(up.headers.get('content-type')),
                                   'content-length': body.length });
        return res.end(body);
      } catch (e) {
        return json(res, 502, { ok:false, error:{ code:'UPSTREAM_FAILED',
          message:`${target.hostname} に接続できませんでした: ${e.message}`,
          hint:'APIキーとエンドポイントを確認してください。提供元が落ちている可能性もあります' } });
      }
    }

    // ---- ChatGPT のプラン：サインインの戻り先（#262） ----
    // OpenAI の認証画面から、ブラウザがここへ戻ってくる（http://127.0.0.1:<port>/auth/callback の決まった道）。
    // state を確かめてからトークンと交換する。返すページにスクリプトは置かず、どこにも埋め込ませない
    if (u.pathname === CALLBACK_PATH && req.method === 'GET') {
      if (apiGuard(req, res)) return;
      const r = await gpt().handleCallback(u.searchParams);
      res.writeHead(r.ok ? 200 : 400, { 'content-type':'text/html; charset=utf-8',
        'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        'x-frame-options':'DENY', 'x-content-type-options':'nosniff', 'referrer-policy':'no-referrer', 'cache-control':'no-store' });
      return res.end(callbackPage(r));
    }

    // ---- ChatGPT のプラン：画面と操作層からの入口（#262） ----
    // トークンはこのサーバーだけが持ち、画面には渡さない。そのぶん、ここを呼べる相手を絞る：
    //   1. ループバックの Host・Origin（共通の門番）
    //   2. Origin があるなら、この画面と同じ配信元（ほかのポートの localhost のページから利用者のプランを使わせない）
    //   3. 同期のトークン（画面は URL の ?token=、CLI・MCP は KOMA_SYNC_TOKEN）
    if (u.pathname.startsWith('/api/chatgpt/')) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      if (apiGuard(req, res)) return;
      const origin = originOf(req);
      if (origin && origin.toLowerCase() !== `http://${String(req.headers.host || '').toLowerCase()}`)
        return json(res, 403, { ok:false, error:{ code:'BAD_ORIGIN',
          message:`ChatGPT のプランは、この koma serve の画面からだけ使えます（受信した Origin: ${origin}）` } });
      if (!syncAuthed(req))
        return json(res, 401, { ok:false, error:{ code:'UNAUTHORIZED',
          message:'ChatGPT のプランを使うには、koma serve が表示した URL（?token= 付き）で開いてください',
          hint:'CLI・MCP は KOMA_SYNC_TOKEN を x-sync-token ヘッダで付けてください' } });
      const op = u.pathname.slice('/api/chatgpt/'.length);
      const reply = r => json(res, r.ok ? 200 : (CHATGPT_HTTP[r.error.code] || 502), r);
      if (req.method === 'GET' && op === 'status') return reply(gpt().status());
      if (req.method === 'GET' && op === 'models') return reply(await gpt().models());
      if (req.method !== 'POST' || !['login', 'responses', 'logout', 'welcomed'].includes(op))
        return json(res, 404, { ok:false, error:{ code:'NOT_FOUND', message:`${req.method} ${u.pathname} はありません`,
          hint:'GET /api/chatgpt/status・models、POST /api/chatgpt/login・responses・logout・welcomed' } });
      let raw = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4 * 1024 * 1024) {
          // 本文を読み切らずに答えるので、この接続は使い回させない（続きのデータが次の要求に混ざる）
          res.setHeader('Connection', 'close');
          return reply({ ok:false, error:{ code:'TOO_LARGE', message:'本文が大きすぎます（4MBまで）' } });
        }
      }
      let body; try { body = JSON.parse(raw || '{}'); } catch (_) { body = null; }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ ok:false, error:{ code:'BAD_JSON', message:'本文が JSON のオブジェクトではありません' } });
      if (op === 'login') {
        // 戻り先は 127.0.0.1 の決まり。このサーバーが 127.0.0.1 で待っていなければ戻ってこられない
        const la = String(req.socket.localAddress || '');
        if (la !== '127.0.0.1' && la !== '::ffff:127.0.0.1')
          return reply({ ok:false, error:{ code:'BAD_PORT', message:'ChatGPT へのサインインは、koma serve を 127.0.0.1 で動かしたときだけ使えます' } });
        return reply(gpt().startLogin({ port: req.socket.localPort, addAccount: body.addAccount === true }));
      }
      if (op === 'responses') return reply(await gpt().respond(body));
      if (op === 'logout') return reply(await gpt().logout());
      return reply(await gpt().markWelcomed());
    }

    // ---- 画面 ----
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/studio.html')) {
      let html;
      try { html = fs.readFileSync(STUDIO, 'utf8'); }
      catch (e) { return json(res, 500, { ok:false, error:{ code:'STUDIO_NOT_FOUND',
        message:`studio.html が読めません: ${STUDIO}`, hint:'node tools/build.mjs で作り直してください' } }); }
      // #236: ほかのサイトの iframe に画面を埋め込ませない（透明に重ねて AI のボタンを押させる、を防ぐ）。
      // 画面は自分を埋め込まないので、同じ配信元も含めて断る。X-Frame-Options は古いブラウザ向け
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8',
                           'content-security-policy': "frame-ancestors 'none'",
                           'x-frame-options': 'DENY' });
      return res.end(html);
    }

    // ほかの道具のポーズの一覧（Karada Pose・Booca）。画面が、はじめて使うときに読む（公開の素材だけで、作品の中身は入っていない）
    if (req.method === 'GET' && ['/karada-poses.js', '/booca-poses.js'].includes(u.pathname)) {
      const name = u.pathname.slice(1); let js;
      try { js = fs.readFileSync(path.join(path.dirname(STUDIO), name)); }
      catch (_) { return json(res, 404, { ok:false, error:{ code:'POSE_LIBRARY_NOT_FOUND', message:`${name} がありません`, hint:'studio.html と同じフォルダに置いてください' } }); }
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'x-content-type-options': 'nosniff' });
      return res.end(js);
    }

    // 服を着た人形の形（figures/<名前>.js）。名前は core の一覧にあるものだけ
    if (req.method === 'GET' && /^\/figures\/[a-z]+\.js$/.test(u.pathname)) {
      const id = u.pathname.slice(9, -3); let js = null;
      if (Object.hasOwn(FIG3D_PACK, id)) try { js = fs.readFileSync(path.join(path.dirname(STUDIO), 'figures', id + '.js')); } catch (_) { /* ファイルが無いときは、下で 404 と置き場所を返す */ }
      if (!js) return json(res, 404, { ok:false, error:{ code:'FIGURE_FILE_NOT_FOUND', message:`figures/${id}.js がありません`, hint:'studio.html と同じフォルダに figures フォルダごと置いてください' } });
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'x-content-type-options': 'nosniff' });
      return res.end(js);
    }

    // ---- 現在の文書 ----
    if (req.method === 'GET' && u.pathname === '/api/doc') {
      if (apiGuard(req, res)) return;
      if (!readAuthed(req)) return readUnauthorized(res);
      return json(res, 200, { ok:true, rev, doc, updatedBy, updatedAt });
    }

    // ---- 版番号だけ（軽い確認用） ----
    if (req.method === 'GET' && u.pathname === '/api/rev') {
      if (apiGuard(req, res)) return;
      if (!readAuthed(req)) return readUnauthorized(res);
      return json(res, 200, { ok:true, rev, updatedBy, updatedAt });
    }

    // ---- 変更の通知（SSE） ----
    if (req.method === 'GET' && u.pathname === '/api/events') {
      if (apiGuard(req, res)) return;
      if (!readAuthed(req)) return readUnauthorized(res);
      res.writeHead(200, { 'content-type':'text/event-stream', 'cache-control':'no-cache', connection:'keep-alive' });
      res.write(`data: ${JSON.stringify({ rev, updatedBy, updatedAt })}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    // ---- 書き込み（自分が見た版番号を添える） ----
    if (req.method === 'PUT' && u.pathname === '/api/doc') {
      if (apiGuard(req, res)) return;
      if (!syncAuthed(req))
        return json(res, 401, { ok:false, error:{ code:'UNAUTHORIZED',
          message:'同期の書き込みにはトークンが必要です',
          hint:'サーバー起動時に表示された token を ?token= か x-sync-token ヘッダで付けてください' } });
      let raw = '';
      req.setEncoding('utf8');
      for await (const c of req) {
        raw += c;
        if (raw.length > 200 * 1024 * 1024)
          return json(res, 413, { ok:false, error:{ code:'TOO_LARGE', message:'データが大きすぎます',
            hint:'画像を減らすか、画像を外部ファイルにしてください' } });
      }
      let body;
      try { body = JSON.parse(raw); }
      catch (e) { return json(res, 400, { ok:false, error:{ code:'BAD_JSON', message:e.message, hint:'{rev, doc, by} を送ってください' } }); }

      if (!body || typeof body!=='object' || Array.isArray(body) || typeof body.doc !== 'string')
        return json(res, 400, { ok:false, error:{ code:'MISSING_ARG', message:'doc がありません', hint:'project save が返した文字列を doc に入れてください' } });

      // H-2: 壊れた文書を rev++ 付きで永続化しない。JSON として読めない doc は版を進める前に断る
      try { const parsed=JSON.parse(body.doc); if(!parsed || typeof parsed!=='object'||Array.isArray(parsed)) throw new Error('doc must be an object'); }
      catch (e) { return json(res, 400, { ok:false, error:{ code:'BAD_DOC',
        message:'doc が JSON ではありません', hint:'project save が返した文字列をそのまま入れてください' } }); }

      // 版番号が合わない＝自分が見ていない変更が入っている。黙って上書きしない
      if (rev !== 0 && body.rev !== rev)
        return json(res, 409, { ok:false, error:{ code:'CONFLICT',
          message:`他の誰かが先に変更しました（あなたの版 ${body.rev} / 現在 ${rev}）`,
          hint:'/api/doc を読み直して、変更をやり直してください' },
          rev, doc, updatedBy, updatedAt });

      if(sessionFile){
        const temp=sessionFile+'.tmp-'+process.pid;
        try{fs.writeFileSync(temp,body.doc,{mode:0o600});fs.renameSync(temp,sessionFile);}
        catch(_){return json(res,500,{ok:false,error:{code:'SAVE_FAILED',message:'作品を保存できません。保存先の権限・空き容量を確認してください'}});}
        finally{try{fs.unlinkSync(temp);}catch(_){ /* 名前を変えたあとは一時ファイルが無いので、消せなくて当然 */ }}
      }
      doc = body.doc; rev += 1;
      updatedBy = body.by || 'unknown';
      updatedAt = new Date().toISOString();
      broadcast();
      return json(res, 200, { ok:true, rev, updatedBy, updatedAt });
    }

    json(res, 404, { ok:false, error:{ code:'NOT_FOUND', message:`${req.method} ${u.pathname} はありません`,
      hint:'GET / , GET /api/doc , PUT /api/doc , GET /api/events , /api/chatgpt/*' } });
    }catch(_){ if(!res.headersSent && !res.destroyed) json(res,400,{ok:false,error:{code:'BAD_REQUEST',message:'リクエストを読み込めません'}}); else res.destroy(); }
  });

  return {
    server,
    // M-37: listen 失敗（EADDRINUSE 等）は reject する（素通しの例外死にしない）
    listen: (port, host='127.0.0.1') => new Promise((res, rej) => {
      const onErr = (e) => rej(e);
      server.once('error', onErr);
      server.listen(port, host, () => { server.off('error', onErr); res(server.address()); });
    }),
    close:  () => new Promise(r => { for (const c of clients) { try { c.end(); } catch(_){ /* 既に切れた接続は閉じなくてよい */ } } server.close(r); }),
    get rev(){ return rev; },
    get token(){ return SYNC_TOKEN; }
  };
}
