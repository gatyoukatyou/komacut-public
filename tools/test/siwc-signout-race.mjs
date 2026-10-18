/** #262 SIWC-01: サインアウト後にトークンを復活させず、待機中の依頼も送信しない。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChatGPT } from '../src/chatgpt.mjs';
import { startFakeSiwc } from './lib/fake-siwc.mjs';

const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
const fake = await startFakeSiwc();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-siwc-signout-race-'));
const realFetch = globalThis.fetch;
const options = configDir => ({ configDir, authBase:fake.base, apiBase:fake.apiBase, issuer:fake.issuer });

async function authorize(gpt){
  const started = gpt.startLogin({ port:12345 });
  assert.equal(started.ok, true);
  const response = await realFetch(started.url, { redirect:'manual' });
  assert.equal(response.status, 302);
  return new URL(response.headers.get('location')).searchParams;
}
function account(configDir){
  const folder = path.join(configDir, 'chatgpt', 'accounts');
  const file = fs.readdirSync(folder).find(name => name.endsWith('.json'));
  return { file:path.join(folder, file), record:JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')) };
}
function assertSignedOut(configDir){
  const rec = account(configDir).record;
  for (const key of ['access_token', 'refresh_token', 'id_token']) assert.equal(rec[key], '', key);
  assert.equal(rec.signed_out, true);
}
async function blockToken(grantType, action){
  const entered = deferred(), release = deferred();
  let issuedRefresh = '';
  globalThis.fetch = async (url, init) => {
    const response = await realFetch(url, init);
    if (String(url).endsWith('/api/accounts/oauth/token') && new URLSearchParams(init?.body).get('grant_type') === grantType){
      issuedRefresh = (await response.clone().json()).refresh_token || '';
      entered.resolve();
      await release.promise;
    }
    return response;
  };
  try { return await action(entered.promise, release.resolve, () => issuedRefresh); }
  finally { globalThis.fetch = realFetch; release.resolve(); }
}

try {
  const configDir = path.join(root, 'existing');
  const first = createChatGPT(options(configDir));
  const second = createChatGPT(options(configDir));
  assert.equal((await first.handleCallback(await authorize(first))).ok, true);
  const initial = account(configDir);
  fs.writeFileSync(initial.file, JSON.stringify({ ...initial.record, expires_at:new Date(0).toISOString() }));

  await blockToken('refresh_token', async (entered, release, issued) => {
    const requestsBefore = fake.log.models;
    const models = first.models();
    await entered;
    const logout = second.logout();
    release();
    const [modelResult, logoutResult] = await Promise.all([models, logout]);
    assert.equal(logoutResult.ok, true);
    assert.equal(modelResult.error?.code, 'REAUTH');
    assert.equal(fake.log.models, requestsBefore, '更新待ちの間にサインアウトした依頼は提供元へ送らない');
    assertSignedOut(configDir);
    assert.equal(second.status().signedIn, false);
    assert.ok(issued());
    assert.equal(fake.log.revoke.at(-1).token, issued(), '更新後の最新トークンを取り消す');
  });
  console.log('PASS 更新とサインアウトが重なっても保存済みトークンは復活しない');

  await blockToken('authorization_code', async (entered, release, issued) => {
    const params = await authorize(first);
    const callback = first.handleCallback(params);
    await entered;
    const logout = await second.logout();
    assert.equal(logout.ok, true);
    release();
    const result = await callback;
    assert.equal(result.error?.code, 'CANCELLED');
    assertSignedOut(configDir);
    assert.equal(fake.log.revoke.at(-1).token, issued(), '取り消した認証で発行済みのトークンも取り消す');
  });
  console.log('PASS 認証の戻りとサインアウトが重なっても再ログインしない');

  const freshDir = path.join(root, 'first-login');
  const fresh = createChatGPT(options(freshDir));
  await blockToken('authorization_code', async (entered, release) => {
    const params = await authorize(fresh);
    const callback = fresh.handleCallback(params);
    await entered;
    assert.equal((await fresh.logout()).ok, true);
    release();
    assert.equal((await callback).error?.code, 'CANCELLED');
    assert.equal(fresh.status().signedIn, false);
    assert.equal(fs.readdirSync(path.join(freshDir, 'chatgpt', 'accounts')).length, 0);
  });
  console.log('PASS 初回認証中のサインアウトも取り消す');

  for (const signInAgain of [false, true]){
    assert.equal((await first.handleCallback(await authorize(first))).ok, true);
    fake.opts.unavailCount = 1;
    const responsesBefore = fake.log.responses.length;
    const response = first.respond({ model:'unavail', instructions:'test', input:'sign-out retry test' });
    const until = Date.now() + 3000;
    while (fake.log.responses.length === responsesBefore && Date.now() < until)
      await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(fake.log.responses.length, responsesBefore + 1, '最初の要求が一時エラーになる');
    assert.equal((await second.logout()).ok, true);
    if (signInAgain) assert.equal((await second.handleCallback(await authorize(second))).ok, true);
    assert.equal((await response).error?.code, 'REAUTH');
    assert.equal(fake.log.responses.length, responsesBefore + 1, 'サインアウト後は503の自動再送をしない');
    if (signInAgain){
      assert.equal((await first.models()).ok, true, '再サインイン後の新しい依頼は送れる');
    } else assertSignedOut(configDir);
    console.log(`PASS 一時エラーの再送待ちにサインアウトすると、再送を取り消す（再サインイン${signInAgain ? 'あり' : 'なし'}）`);
  }
} finally {
  globalThis.fetch = realFetch;
  await fake.close();
  fs.rmSync(root, { recursive:true, force:true });
}
