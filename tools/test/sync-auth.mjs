/** H-2: 同期サーバーの書き込み認証。PUT /api/doc はトークン必須・壊doc拒否。
 * 読み取り系（GET doc/rev/events・画面）は開放のまま。
 * 使い方: node tools/test/sync-auth.mjs（ブラウザ不要・高速）
 */
import { createServer } from '../src/server.mjs';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const srv = createServer({});
const addr = await srv.listen(0);
const URL = `http://127.0.0.1:${addr.port}`;
try {
  check(typeof srv.token === 'string' && /^[0-9a-f]{32}$/.test(srv.token), 'トークンが発行される', String(srv.token).slice(0, 12) + '…');
  const put = (body, token, header) => fetch(URL + '/api/doc' + (token ? `?token=${token}` : ''), {
    method: 'PUT', headers: { 'content-type': 'application/json', ...(header ? { 'x-sync-token': header } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }).then(async r => ({ status: r.status, json: await r.json() }));

  const doc0 = JSON.stringify({ v: 3, page: 'v', pages: [] });
  let r = await put({ rev: 0, doc: doc0, by: 'anon' });
  check(r.status === 401 && r.json.error.code === 'UNAUTHORIZED', 'トークン無しは 401', JSON.stringify(r.json).slice(0, 120));
  r = await put({ rev: 0, doc: doc0, by: 'anon' }, 'wrong');
  check(r.status === 401, '誤トークンは 401', String(r.status));
  r = await put('{broken json', srv.token);
  check(r.status === 400, '壊れた外枠は 400（BAD_JSON）', JSON.stringify(r.json.error?.code));
  r = await put({ rev: 0, doc: '{not json', by: 'anon' }, srv.token);
  check(r.status === 400 && r.json.error.code === 'BAD_DOC', '壊れた doc は版を進めず 400', JSON.stringify(r.json).slice(0, 120));
  const rev0 = (await (await fetch(URL + '/api/rev')).json()).rev;
  check(rev0 === 0, '拒否で版が進まない', String(rev0));
  r = await put({ rev: 0, doc: doc0, by: 'writer' }, null, srv.token);
  check(r.status === 200 && r.json.ok && r.json.rev === 1, 'ヘッダ経由で書き込める', JSON.stringify(r.json));
  r = await put({ rev: 1, doc: doc0, by: 'writer2' }, srv.token);
  check(r.status === 200 && r.json.rev === 2, 'クエリ経由で書き込める', JSON.stringify(r.json));
  const g = await (await fetch(URL + '/api/doc')).json();
  check(g.ok && g.rev === 2, '読み取りは開放のまま', JSON.stringify({ ok: g.ok, rev: g.rev }));
  const rev = await (await fetch(URL + '/api/rev')).json();
  check(rev.ok, '版番号の読み取りも開放', JSON.stringify(rev.ok));

  console.log('\n--- M-11: Host / Origin 検査 ---');
  const rawGet = (headers) => new Promise((resolve, reject) => {
    import('node:http').then(({ default: http }) => {
      const req = http.request(URL + '/api/rev', { headers }, (res) => {
        let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s }));
      });
      req.on('error', reject); req.end();
    });
  });
  let rh = await rawGet({ Host: 'evil.com' });
  check(rh.status === 403 && rh.body.includes('BAD_HOST'), '外部 Host は 403', rh.status + ' ' + rh.body.slice(0, 80));
  rh = await rawGet({ Host: '127.0.0.1:1' });
  check(rh.status === 200, '同一ホストは通る', String(rh.status));
  rh = await rawGet({ Host: 'localhost:9999' });
  check(rh.status === 200, 'localhost 別ポートも通る', String(rh.status));
  rh = await rawGet({ Host: '[::1]:8080' });
  check(rh.status === 200, 'IPv6 ループバックも通る', String(rh.status));
  const og = (o) => fetch(URL + '/api/rev', o === null ? {} : { headers: { Origin: o } })
    .then(async r => ({ status: r.status, body: await r.text() }));
  rh = await og('https://evil.com');
  check(rh.status === 403 && rh.body.includes('BAD_ORIGIN'), '外部 Origin は 403', rh.status + ' ' + rh.body.slice(0, 80));
  rh = await og('http://127.0.0.1:9999');
  check(rh.status === 200, '同一ホストの任意ポート Origin は許可', String(rh.status));
  rh = await og(null);
  check(rh.status === 200, 'Origin 無しは通す（通常利用を壊さない）', String(rh.status));
  rh = await og('garbage');
  check(rh.status === 403, '書式不明 Origin は拒否', String(rh.status));
} finally { await srv.close(); }

// KOMA_SYNC_TOKEN で固定できること
process.env.KOMA_SYNC_TOKEN = 'pinned-token-for-test';
try {
  const srv2 = createServer({});
  check(srv2.token === 'pinned-token-for-test', 'KOMA_SYNC_TOKEN で固定', srv2.token);
  await srv2.close();
} finally { delete process.env.KOMA_SYNC_TOKEN; }

console.log('\n--- H-2 第2段：読み取り認証は任意 ---');
process.env.KOMA_SYNC_READ_TOKEN = 'read-only-token';
try {
  const srv3 = createServer({});
  const addr3 = await srv3.listen(0);
  const URL3 = `http://127.0.0.1:${addr3.port}`;
  try {
    const g0 = await fetch(URL3 + '/api/rev');
    check(g0.status === 401, '読取トークン設定時は無 token の読み取りも 401', String(g0.status));
    const g1 = await fetch(URL3 + '/api/rev?token=read-only-token');
    check(g1.status === 200, '?token= で読める', String(g1.status));
    const g2 = await fetch(URL3 + '/api/doc', { headers: { 'x-sync-token': 'read-only-token' } });
    check(g2.status === 200, 'ヘッダでも読める', String(g2.status));
    // 書き込みトークンは読み取りに使えない（分離）
    const g3 = await fetch(URL3 + '/api/rev?token=' + srv3.token);
    check(g3.status === 401, '書き込みトークンでは読めない', String(g3.status));
  } finally { await srv3.close(); }
} finally { delete process.env.KOMA_SYNC_READ_TOKEN; }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
