/** koma serve の AI 中継（/api/ai）が、画像の返事をバイト列のまま返す（Komacut #228）。
 * 直す前は、提供元の返事を文字列として読み直していた（up.text()）。画像のように UTF-8 として正しくない
 * バイトを含む本文は、置き換え文字に化けて大きさも変わっていた（監査での確認：PNG 77→99 bytes など）。
 * A. PNG・JPEG・WebP・GIF（監査での確認と同じ 8×8 の画像）：中継の前後でバイト列と長さが一致する
 * B. 大きな本文（512KB・チャンクに分かれる）も一致する
 * C. #219 の防御は保つ：Content-Type は提供元のまま（許した6種）、CSP sandbox・nosniff が付く、
 *    content-length は本文のバイト数と同じ
 * 使い方: node tools/test/relay-bytes-228.mjs（ブラウザ不要・高速）
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { createServer } from '../src/server.mjs';

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

// 監査での確認（2026-10-06）で使った、Pillow で作った 8×8 の画像
const IMAGES = {
  png: ['image/png', 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUqDjBgA0wYRUdtBIAHOcBeDC+JtEAAAAASUVORK5CYII='],
  jpeg: ['image/jpeg', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDIooor68+VP//Z'],
  webp: ['image/webp', 'UklGRjwAAABXRUJQVlA4IDAAAADwAQCdASoIAAgAAUAmJaACdLoB+AAETAAA/uxw3/0mzxNnibPkkf/OwbEu14AAAAA='],
  gif: ['image/gif', 'R0lGODdhCAAIAIEAACh4yAAAAAAAAAAAACwAAAAACAAIAAAIDwABCBxIsKDBgwgTKkwYEAA7'],
};
const BODIES = Object.fromEntries(Object.entries(IMAGES).map(([k, [ct, b64]]) => [k, { ct, buf: Buffer.from(b64, 'base64') }]));
BODIES.big = { ct: 'image/png', buf: crypto.randomBytes(512 * 1024) };

// 模擬の提供元（実際の AI 提供元には接続しない）。決まったバイト列をそのまま返す
const mock = http.createServer((req, res) => {
  const b = BODIES[new URL(req.url, 'http://x').pathname.slice(1)];
  if (!b) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': b.ct, 'content-length': b.buf.length });
  res.end(b.buf);
});
await new Promise(r => mock.listen(0, '127.0.0.1', r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;
const srv = createServer({ extraHosts: ['127.0.0.1'] });   // 試験の模擬の提供元（http・127.0.0.1）を許す
const APP = `http://127.0.0.1:${(await srv.listen(0)).port}`;

try {
  for (const [name, { ct, buf }] of Object.entries(BODIES)) {
    // 前提：文字列として読み直すと変わるバイト列であること（でないと、直す前でも通ってしまう）
    const asText = Buffer.from(buf.toString('utf8'), 'utf8');
    check(!asText.equals(buf), `前提：${name} は UTF-8 として正しくないバイトを含む`, `${buf.length} bytes`);
    const r = await fetch(`${APP}/api/ai`, { method: 'POST', headers: { origin: APP, 'content-type': 'application/json' },
      body: JSON.stringify({ url: `${MOCK}/${name}`, method: 'GET' }) });
    const back = Buffer.from(await r.arrayBuffer());
    const label = name === 'big' ? 'B. 512KB の本文' : `A. ${name.toUpperCase()}`;
    check(r.status === 200 && back.equals(buf), `${label}：中継の前後でバイト列が一致する`,
      `status=${r.status} ${buf.length}→${back.length} bytes`);
    const h = k => r.headers.get(k);
    check(h('content-type') === ct && h('content-security-policy') === 'sandbox' && h('x-content-type-options') === 'nosniff'
      && Number(h('content-length')) === buf.length,
      `C. ${name}：Content-Type はそのまま・CSP sandbox・nosniff・content-length はバイト数`,
      JSON.stringify({ ct: h('content-type'), csp: h('content-security-policy'), nosniff: h('x-content-type-options'), len: h('content-length') }));
  }
} finally { await srv.close(); await new Promise(r => mock.close(r)); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
