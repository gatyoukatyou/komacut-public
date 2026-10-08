/** /api/ai 中継の文字化け回帰試験（setEncoding）。大きめの日本語本文を
 * ローカルの echo サーバへ中継し、一字一句一致することを見る。
 * 使い方: node tools/test/relay-charset.mjs（ブラウザ不要・高速）
 */
import http from 'node:http';
import { createServer } from '../src/server.mjs';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

// 素通し echo（受けたバイト列をそのまま返す）
const echo = http.createServer((req, res) => {
  const bufs = [];
  req.on('data', c => bufs.push(c));
  req.on('end', () => {
    const b = Buffer.concat(bufs);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(b);
  });
});
await new Promise(r => echo.listen(0, '127.0.0.1', r));
const echoUrl = `http://127.0.0.1:${echo.address().port}/echo`;

const srv = createServer({ extraHosts: ['127.0.0.1'] });
const addr = await srv.listen(0);
const URL = `http://127.0.0.1:${addr.port}`;
try {
  // 64KB 超でチャンク分割される大きさの日本語。本文・KAthの両方に混ぜる
  const body = JSON.stringify({ text: 'あいうえお漢字絵文字🎨'.repeat(20000), kana: 'カキクケコ'.repeat(5000) });
  check(body.length > 65536, '前提：チャンク分割される大きさ', `${body.length} chars`);
  const r = await fetch(URL + '/api/ai', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: echoUrl, method: 'POST', headers: { 'content-type': 'application/json' }, body }) });
  const back = await r.text();
  check(r.status === 200 && back === body, '日本語が化けずに中継される', `status=${r.status} len=${back.length}/${body.length}`);
  // 壊れた例：比較用に1文字でも違えば失敗する
  check(back.includes('🎨'), '絵文字も保たれる');
} finally {
  await srv.close();
  await new Promise(r => echo.close(r));
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
