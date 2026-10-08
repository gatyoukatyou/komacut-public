/** MCPサーバを本物のMCPクライアントから叩いて、端から端まで通ることを確認する */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path'; import fs from 'node:fs'; import os from 'node:os'; import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
// 固定 /tmp パスを使わず毎回 mkdtemp＋終了時削除（並列実行・残骸対策）
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-smoke-'));
const SESSION = path.join(WORK, 'session.json');
const OUT = path.join(WORK, 'out.png');
const ART = path.join(WORK, 'art.png');

const transport = new StdioClientTransport({
  command: 'node',
  args: [path.resolve(HERE, '../src/mcp.mjs')],
  env: { ...process.env, KOMA_SESSION: SESSION,
         KOMA_CHROMIUM: process.env.KOMA_CHROMIUM || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' }
});
const client = new Client({ name: 'smoke-test', version: '1.0.0' });
await client.connect(transport);
console.log('connected to MCP server');

const { tools } = await client.listTools();
console.log('tools:', tools.length, '(limit 20) →', tools.map(t => t.name).join(' '));
const sp = tools.find(t => t.name === 'setPanel');
console.log('setPanel has imagePath param:', !!sp.inputSchema.properties?.imagePath);
console.log('setPanel description:', sp.description);

const j = r => JSON.parse(r.content[0].text);

console.log('\n--- 1ページを組み立てる ---');
let r = j(await client.callTool({ name: 'templates', arguments: {} }));
console.log('templates:', r.templates.length);
for (const mode of ['ai','hand']) {
  const ui=j(await client.callTool({name:'project',arguments:{action:'ui',mode}}));
  const read=j(await client.callTool({name:'project',arguments:{action:'ui'}}));
  if(!ui.ok || ui.mode!==mode || read.mode!==mode) throw new Error('MCP creation mode mismatch');
}
console.log('creation mode MCP: PASS');

r = j(await client.callTool({ name: 'applyPlan', arguments: { template: 'v4ochi', panels: [
  { prompt: 'wide shot, tired office worker at a desk late at night', lines: [{ kind: 'narration', text: '締切前日' }] },
  { prompt: 'close up, the worker glancing at a phone',              lines: [{ kind: 'bubble',    text: 'ちょっとだけ' }] },
  { prompt: 'the worker deep in a video app, hours later',           lines: [{ kind: 'fx',        text: 'ズブズブ' }] },
  { prompt: 'morning light through the window, the worker screaming',lines: [{ kind: 'fx', text: 'ギャァァ' }, { kind: 'rect', text: '朝でした' }] }
] } }));
// Round 2: applyPlan は要約だけ返す。コマの id 等は state で取る
if (!r.ok || r.panels !== 4) throw new Error('applyPlan が通りません: ' + JSON.stringify(r));
const st0 = j(await client.callTool({ name: 'state', arguments: {} }));
console.log('applyPlan ok:', r.ok, '| panels:', r.panels,
            '| balloons:', st0.balloons.map(b => `${b.type}@${b.panelId}`).join(' '));

const p1 = st0.panels[0].id;
console.log('\n--- H-4: MCP rejects invalid balloon geometry without changing work ---');
const probe = j(await client.callTool({name:'balloon',arguments:{action:'add',panelId:p1,type:'bubble',text:'H4'}}));
if(!probe.ok) throw new Error('H4 fixture creation failed');
const beforeH4 = j(await client.callTool({name:'project',arguments:{action:'save'}})).data;
for(const patch of [{w:-100},{h:0},{size:0},{tail:361},{x:'bad'}]) {
  let rejected=false;
  try { rejected=(await client.callTool({name:'balloon',arguments:{action:'set',balloonId:probe.balloonId,text:'CHANGED',...patch}})).isError===true; }
  catch(e) { if(e.code!==-32602) throw e; rejected=true; }
  if(!rejected) throw new Error('H4 MCP accepted invalid geometry: '+JSON.stringify(patch));
}
const afterH4 = j(await client.callTool({name:'project',arguments:{action:'save'}})).data;
if(beforeH4!==afterH4) throw new Error('H4 MCP rejection changed work');
const validH4=j(await client.callTool({name:'balloon',arguments:{action:'set',balloonId:probe.balloonId,x:-5,y:0,w:20,h:30,size:400,tail:360,clip:'free'}}));
if(!validH4.ok) throw new Error('H4 MCP rejected valid geometry');
await client.callTool({name:'balloon',arguments:{action:'delete',balloonId:probe.balloonId}});
console.log('H4 MCP: PASS');
console.log('\n--- 画像をファイルパスで入れる（data URL を会話に載せない） ---');
// make a test image
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC','base64');
fs.writeFileSync(ART, png);
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: p1, imagePath: ART, bg: 'focus', bgFront: true } }));
console.log('setPanel(imagePath) ok:', r.ok, '| hasImage:', r.hasImage);

console.log('\n--- 機械可読なエラー ---');
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: 'nope' } }));
console.log('error:', JSON.stringify(r.error));

console.log('\n--- dry-run が状態を変えないこと ---');
const before = j(await client.callTool({ name: 'state', arguments: {} })).pages;
// Issue #67: 以前は dry-run を試さず pages add して件数を出すだけだった。dryRun を実際に試す。
const dry = j(await client.callTool({ name: 'pages', arguments: { action: 'add', dryRun: true } }));
if (!dry.dryRun || dry.wouldRun !== true) throw new Error('dryRun が wouldRun を返しません: ' + JSON.stringify(dry));
const afterDry = j(await client.callTool({ name: 'state', arguments: {} })).pages;
if (afterDry !== before) throw new Error(`dryRun が状態を変えました: ${before}→${afterDry}`);
console.log(`dryRun: pages ${before}→${afterDry} (不変) destructive=${dry.destructive}`);
await client.callTool({ name: 'pages', arguments: { action: 'add' } });
const mid = j(await client.callTool({ name: 'state', arguments: {} })).pages;
if (mid !== before + 1) throw new Error(`実 add が効きません: ${before}→${mid}`);
console.log('pages:', before, '→ add →', mid);
// MCP dryRun は outPath の保存先も検証する（無い場所に wouldRun しない）
const dryBad = j(await client.callTool({ name: 'export', arguments: { what: 'png', outPath: path.join(WORK, 'no-such-dir', 'x.png'), dryRun: true } }));
if (dryBad.ok !== false) throw new Error('dryRun が不正 outPath を拒否しません: ' + JSON.stringify(dryBad));
console.log('dryRun outPath 不正:', dryBad.error.code);
const dryOk = j(await client.callTool({ name: 'export', arguments: { what: 'png', outPath: path.join(WORK, 'dry.png'), dryRun: true } }));
if (!dryOk.dryRun || dryOk.wouldRun !== true) throw new Error('dryRun が wouldRun を返しません: ' + JSON.stringify(dryOk));
if (fs.existsSync(path.join(WORK, 'dry.png'))) throw new Error('dryRun がファイルを作りました');
console.log('dryRun outPath 正常: wouldRun、ファイルは作らない');

console.log('\n--- ファイルに書き出す（会話に載せない） ---');
r = j(await client.callTool({ name: 'export', arguments: { what: 'png', outPath: OUT } }));
console.log('export:', JSON.stringify(r));
console.log('file exists:', fs.existsSync(OUT), '| bytes:', fs.existsSync(OUT) ? fs.statSync(OUT).size : 0);

console.log('\n--- undo が実際に戻すこと（API経路）---');
// call() は安全でない動詞の前に自動で undo を積む。undo 自身が積むと、直後の pop で
// それを取り出してしまい何も戻らない。過去にこの状態で気づかれずにいたため確認を残す
const uPanel = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].id;
const uBefore = j(await client.callTool({ name: 'state', arguments: {} })).panels.length;
await client.callTool({ name: 'balloon', arguments: { action:'add', panelId: uPanel, type: 'bubble', text: 'undo確認' } });
const uAdded = j(await client.callTool({ name: 'state', arguments: { detail: true } })).balloons?.length ?? null;
await client.callTool({ name: 'undo', arguments: {} });
const uAfter = j(await client.callTool({ name: 'state', arguments: { detail: true } })).balloons?.length ?? null;
console.log('吹き出し数:', uAdded, '→ undo →', uAfter, uAfter !== null && uAfter < uAdded ? '(戻った)' : '(戻っていない)');

console.log('\n--- 参照素材（段階C。setPanel refAssets と仕様への出入り。MCP経路）---');
const pngDataUrl  = 'data:image/png;base64,' + png.toString('base64');
// 2枚目は中身が違う画像にする（取り違えに気づけるように）
const png2DataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==';
r = j(await client.callTool({ name: 'assets', arguments: { action: 'add', src: pngDataUrl,  prompt: 'reference girl' } }));
const refId = r.id;
r = j(await client.callTool({ name: 'assets', arguments: { action: 'add', src: png2DataUrl, prompt: 'reference boy' } }));
const refId2 = r.id;
console.log('assets add:', refId, refId2);
r = j(await client.callTool({ name: 'pages', arguments: { action: 'goto', index: 1 } }));
const refPanel = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].id;
// 2枚渡す。zod のスキーマから refAssets が抜けていると、ここで黙って落ちる
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: refPanel, refAssets: [refId, refId2] } }));
console.log('setPanel refAssets:', JSON.stringify(r));
const refShown = j(await client.callTool({ name: 'state', arguments: {} })).panels.find(p => p.id === refPanel).refAssets;
const same = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);
console.log('state refAssets:', JSON.stringify(refShown), same(refShown, [refId, refId2]) ? '(一致)' : '(不一致。MCPのスキーマ漏れを疑う)');
// 上限（3枚）を超えたら機械可読なエラーで断ること
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: refPanel, refAssets: [refId, refId2, refId, refId2] } }));
console.log('4枚:', r.ok === false ? r.error.code : '(断っていない)');
// 旧形式（単数）も受け続けること
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: refPanel, refAsset: refId2 } }));
const v1Shown = j(await client.callTool({ name: 'state', arguments: {} })).panels.find(p => p.id === refPanel).refAssets;
console.log('旧形式 refAsset:', JSON.stringify(v1Shown), same(v1Shown, [refId2]) ? '(配列に読み替わった)' : '(読み替わっていない)');
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: refPanel, refAssets: [refId, refId2] } }));
// 仕様に含まれ、戻しても保たれること（§2-4 仕様経路）
r = j(await client.callTool({ name: 'state', arguments: { format: 'spec', withImages: true } }));
const spec = r.spec;
console.log('spec refAssets:', JSON.stringify(spec.pages[0].panels[0].refAssets));
r = j(await client.callTool({ name: 'applySpec', arguments: spec }));
// Round 2: applySpec は要約だけ返す。内容は state で取る
const rtState = j(await client.callTool({ name: 'state', arguments: {} }));
console.log('applySpec roundtrip refAssets:', JSON.stringify(rtState.panels[0].refAssets), r.refsMissing ? JSON.stringify(r.refsMissing) : '(欠けなし)');
// 仕様に refAssets が無ければ既定（参照なし）へ戻ること（宣言性）
const specNoRef = JSON.parse(JSON.stringify(spec));
delete specNoRef.pages[0].panels[0].refAssets;
r = j(await client.callTool({ name: 'applySpec', arguments: specNoRef }));
const refAfter = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].refAssets;
console.log('spec無し→既定:', JSON.stringify(refAfter), same(refAfter, []) ? '(参照なしに戻った)' : '(残っていてはいけない)');

console.log('\n--- コマだけの画風（MCP経路。zod のスキーマ漏れがあるとここで落ちる）---');
// 直前の applySpec でページを作り直しているので、コマのidは取り直す
const stylePanel = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].id;
r = j(await client.callTool({ name: 'setPage', arguments: { style: 'shojo manga style' } }));
if (!r.ok) throw new Error('setPage style が通りません');
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: stylePanel, style: 'gekiga style' } }));
console.log('setPanel style:', JSON.stringify(r.style), r.style === 'gekiga style' ? '(通った)' : '(落ちた。MCPのスキーマ漏れを疑う)');
r = j(await client.callTool({ name: 'state', arguments: { format: 'spec', withImages: true } }));
console.log('spec style:', JSON.stringify({ page: r.spec.page.style, panel: r.spec.pages[0].panels[0].style }));
r = j(await client.callTool({ name: 'applySpec', arguments: r.spec }));
// Round 2: applySpec は要約だけ返す。内容は state で取る
const styleBack = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].style;
console.log('applySpec roundtrip style:', JSON.stringify(styleBack));
// applySpec がまたページを作り直しているので、ここでも id を取り直す
const stylePanel2 = j(await client.callTool({ name: 'state', arguments: {} })).panels[0].id;
r = j(await client.callTool({ name: 'setPanel', arguments: { panelId: stylePanel2, style: null } }));
console.log('null で戻す:', JSON.stringify(r.style), r.style === '' ? '(作品ぜんぶと同じに戻った)' : '(戻っていない)');

console.log('\n--- ページ見出し（MCP経路。zod のスキーマ漏れがあるとここで落ちる）---');
r = j(await client.callTool({ name: 'setPage', arguments: { title: '第1話 出会い', showTitle: true } }));
// Round 2: setPage は要約だけ返す。内容は state で取る
const titleBack = j(await client.callTool({ name: 'state', arguments: {} }));
console.log('setPage title:', JSON.stringify({ title: titleBack.title, showTitle: titleBack.showTitle }),
            titleBack.title === '第1話 出会い' && titleBack.showTitle === true ? '(通った)' : '(落ちた。MCPのスキーマ漏れを疑う)');
// withImages:true で取る。要約形の仕様は image が説明文なので applySpec に戻せない（既知の別件）
r = j(await client.callTool({ name: 'state', arguments: { format: 'spec', withImages: true } }));
const pgSpec = r.spec.pages[0];
console.log('spec title:', JSON.stringify({ title: pgSpec.title, showTitle: pgSpec.showTitle }));
r = j(await client.callTool({ name: 'applySpec', arguments: r.spec }));
const titleBack2 = j(await client.callTool({ name: 'state', arguments: {} }));
console.log('applySpec roundtrip title:', r.ok === false ? '(失敗) ' + JSON.stringify(r.error)
            : JSON.stringify({ title: titleBack2.title, showTitle: titleBack2.showTitle }));
r = j(await client.callTool({ name: 'setPage', arguments: { showTitle: false, title: '' } }));
const titleBack3 = j(await client.callTool({ name: 'state', arguments: {} }));
console.log('見出しを消す:', JSON.stringify({ title: titleBack3.title, showTitle: titleBack3.showTitle }));

console.log('\n--- クレジット: null は既定へ、空文字は帯なし（MCP経路。zodのスキーマ漏れを疑う）---');
r = j(await client.callTool({ name: 'setPage', arguments: { credit: 'x', showCredit: false } }));
// Round 2: setPage は要約だけ返す。内容は state で取る
const credBack = j(await client.callTool({ name: 'state', arguments: {} })).page;
console.log('setPage credit/showCredit:false:', JSON.stringify({ credit: credBack.credit, showCredit: credBack.showCredit }));
if (r.ok === false || credBack.credit !== 'x' || credBack.showCredit !== false) { console.error('クレジットの setPage が反映されません'); process.exit(1); }
r = j(await client.callTool({ name: 'setPage', arguments: { credit: null, showCredit: null } }));
const credBack2 = j(await client.callTool({ name: 'state', arguments: {} })).page;
console.log('setPage null:', JSON.stringify({ credit: credBack2.credit, showCredit: credBack2.showCredit }),
            r.ok !== false && credBack2.showCredit === true ? '(既定へ戻った)' : '(落ちた)');
if (r.ok === false || credBack2.showCredit !== true) { console.error('setPage の null が既定へ戻りません'); process.exit(1); }
r = j(await client.callTool({ name: 'applySpec', arguments: { page: { credit: null, showCredit: null }, pages: [{ template: 'v4' }] } }));
const credBack3 = j(await client.callTool({ name: 'state', arguments: {} })).page;
console.log('applySpec page.credit:null:', JSON.stringify({ credit: credBack3.credit, showCredit: credBack3.showCredit }),
            r.ok !== false && credBack3.showCredit === true ? '(既定へ戻った)' : '(落ちた)');
if (r.ok === false || credBack3.showCredit !== true) { console.error('applySpec の credit:null が既定へ戻りません'); process.exit(1); }

console.log('\n--- 画風の見本（MCP経路。zodのスキーマ漏れを疑う）---');
r = j(await client.callTool({ name: 'assets', arguments: { action: 'list' } }));
let firstAsset = (r.assets || [])[0];
if (!firstAsset){
  const rAdd = j(await client.callTool({ name: 'assets', arguments: { action: 'add',
    src: 'data:image/png;base64,' + png.toString('base64'), prompt: 'smoke sample' } }));
  console.log('assets add:', rAdd.ok, rAdd.id);
  if (rAdd.ok === false) { console.error('assets add が通りません'); process.exit(1); }
  firstAsset = { id: rAdd.id };
}
console.log('assets:', firstAsset.id);
{
  r = j(await client.callTool({ name: 'setPage', arguments: { styleRef: firstAsset.id } }));
  // Round 2: setPage は要約だけ返す。内容は state で取る
  const srBack = j(await client.callTool({ name: 'state', arguments: {} })).page.styleRef;
  console.log('setPage styleRef:', JSON.stringify(srBack),
              r.ok !== false && srBack === firstAsset.id ? '(通った)' : '(落ちた)');
  if (r.ok === false || srBack !== firstAsset.id) { console.error('setPage styleRef が通りません'); process.exit(1); }
}
r = j(await client.callTool({ name: 'state', arguments: {} }));
const refsPanel = r.panels[0].id;
r = j(await client.callTool({ name: 'assets', arguments: { action: 'refs', panelId: refsPanel } }));
console.log('assets refs:', JSON.stringify({ ok: r.ok, count: r.count, styleRefIncluded: r.styleRefIncluded, supportsRefs: r.supportsRefs, notices: (r.notices||[]).map(n=>n.code) }));
if (r.ok === false) { console.error('assets action:refs が通りません'); process.exit(1); }
r = j(await client.callTool({ name: 'applySpec', arguments: { page: { styleRef: null }, pages: [{ template: 'v4' }] } }));
console.log('applySpec page.styleRef:null:', r.ok !== false ? '(通った)' : '(落ちた)');
if (r.ok === false) { console.error('applySpec page.styleRef が通りません'); process.exit(1); }

console.log('\n--- 監査ログ ---');
r = j(await client.callTool({ name: 'log', arguments: { limit: 4 } }));
console.log(r.entries.map(e => `${e.actor}/${e.verb}/${e.ok}`).join('  '));

console.log('\n--- セッションが残っていること ---');
console.log('session file:', fs.existsSync(SESSION), '| bytes:', fs.existsSync(SESSION) ? fs.statSync(SESSION).size : 0);

await client.close();
fs.rmSync(WORK, { recursive: true, force: true });
console.log('\nDONE');
