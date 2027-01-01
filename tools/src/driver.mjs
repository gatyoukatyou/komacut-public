/**
 * StudioDriver — studio.html をヘッドレスブラウザで開き、KomaAPI を代理で叩く。
 *
 * studio.html は単体で完結する静的ファイルなので、それ自体はプロセスを持たない。
 * ここが「非GUI操作経路」の実体で、CLI と MCP の両方がこれを共有する。
 * docs/ai-native-principles.md を参照。
 */
import { chromium } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import url from 'node:url';
import { checkInputSize, IMAGE_LIMITS, INPUT_LIMITS, POSE_PACK_LIMITS, POSE_FILE_BYTES, readPoseFile } from '../../src/core.mjs';
import { checkOutPath, writeOut } from './outpath.mjs';

/** 起きるはずのない失敗を黙って捨てない（#139 の7）。MCP では標準出力が通信路なので、標準エラーに出す */
export const warnStderr = (where, e) => { process.stderr.write(`[Komacut] ${where}: ${(e && e.message) || e}\n`); };

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
export const STUDIO_HTML = process.env.KOMA_STUDIO || path.resolve(HERE, '../../studio.html');

export function sessionPath() {
  return process.env.KOMA_SESSION || path.resolve(process.cwd(), '.koma-session.json');
}

/** 同期サーバーが動いていればその URL、いなければ null */
export async function findServer(base) {
  const url = base || process.env.KOMA_SERVER;
  if (!url) return null;
  let target;
  try { target=new URL(url); } catch(_) { throw new Error('KOMA_SERVER のURLが不正です'); }
  if(!['http:','https:'].includes(target.protocol) || !['127.0.0.1','localhost','[::1]'].includes(target.hostname) || target.username || target.password)
    throw new Error('KOMA_SERVER はローカル同期サーバーのURLを指定してください');
  const token=process.env.KOMA_SYNC_READ_TOKEN || process.env.KOMA_SYNC_TOKEN || '';
  let response;
  try { response=await fetch(new URL('/api/rev',target), {headers:token?{'x-sync-token':token}:{},redirect:'error',signal:AbortSignal.timeout(1500)}); }
  catch(_) { throw new Error('同期サーバーに接続できません。KOMA_SERVER とサーバーの起動状態を確認してください'); }
  if(!response.ok) throw new Error(`同期サーバーの確認に失敗しました (${response.status})。読み取りトークンを確認してください`);
  const result=await response.json();
  if(!result.ok || !Number.isInteger(result.rev)) throw new Error('同期サーバーの応答が不正です');
  return target.origin;
}

export class StudioDriver {
  constructor(opts = {}) {
    this.opts = opts;
    this.browser = null;
    this.page = null;
    this.dirty = false;
    // Issue #67 §1-4: MCP の並行ツール呼び出しで undo 履歴が壊れないよう直列化する。
    // page.evaluate 自体は並行に投げるとブラウザ側の async 検証が interleaved になり、
    // 2つの setPanel が同じ undo 段を積んで「undo 1回で両方戻る」壊れ方をする。
    // setPanelImageFile / exportTo / saveSession は内側で call() を使うので、
    // 外側では列を作らず call/batch の1層だけに寄せる（入れ子で詰まらない）。
    this._q = Promise.resolve();
  }

  _serial(fn) {
    const run = this._q.then(fn);
    this._q = run.catch(() => { /* 失敗は run を待つ呼び出し元が受け取る。列は次へ進める */ });
    return run;
  }

  async open() {
    if (!fs.existsSync(STUDIO_HTML))
      throw new Error(`studio.html が見つかりません: ${STUDIO_HTML}\nKOMA_STUDIO 環境変数でパスを指定できます。`);

    this.serverURL = await findServer(this.opts.server);
    const launch = { };
    if (process.env.KOMA_CHROMIUM) launch.executablePath = process.env.KOMA_CHROMIUM;
    try {
      this.browser = await chromium.launch(launch);
    } catch (e) {
      throw new Error(
        `Chromium を起動できませんでした。\n` +
        `  npx playwright install chromium\n` +
        `を実行するか、KOMA_CHROMIUM に実行ファイルのパスを指定してください。\n元のエラー: ${e.message}`);
    }
    try {
    const ctx = await this.browser.newContext({ acceptDownloads: true, viewport: { width: 1400, height: 1000 } });
    this.page = await ctx.newPage();
    this.errors = [];
    this.page.on('pageerror', e => this.errors.push(String(e.message)));

    // サーバーが動いていればそこから開く。人間のブラウザと同じ文書を共有できる
    const actor = this.opts.actor || process.env.KOMA_ACTOR || 'ai:cli';
    // H-2: 同期の書き込みにトークンが要る。KOMA_SYNC_TOKEN があれば URL に付ける
    const syncToken = process.env.KOMA_SYNC_TOKEN || '';
    const readToken=process.env.KOMA_SYNC_READ_TOKEN || '';
    if(this.serverURL && !syncToken) throw new Error('同期編集には KOMA_SYNC_TOKEN が必要です');
    await this.page.goto(this.serverURL
      ? `${this.serverURL}/?as=${encodeURIComponent(actor)}${syncToken ? `&token=${encodeURIComponent(syncToken)}` : ''}${readToken?`&readToken=${encodeURIComponent(readToken)}`:''}`
      : 'file://' + STUDIO_HTML);
    await this.page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 20000 });
    // ローカル実行では前回の保存を持ち込まない。作業状態はセッション or サーバーが持つ
    await this.page.evaluate(() => { try { localStorage.clear(); } catch (_) { /* 保存領域が使えない設定なら、持ち込むものも無い */ } });
    if (this.serverURL) {
      // M-38: 固定600msでなく起動復元＋同期開始を待つ
      await this.page.evaluate(() => window.KOMA_READY);
      {
        // NOTE: SYNC はトップレベルの const のため window.SYNC では見えない。typeof 判定を使う
        await this.page.waitForFunction(() => typeof SYNC !== 'undefined' && SYNC.on === true && !SYNC.applying && !SYNC.pullFailed, null, { timeout: 15000, polling: 500 });
      }
    }
    await this.setActor(actor);
    // Issue #67 Round 2 §1: KOMA_AI_* があれば画像AI設定を注入する（CLI/MCP共通）。
    // ヘッドレスは localStorage.clear() で前回設定を持ち込まないため、環境変数が唯一の注入路。
    // GUI の⚙ダイアログと同じ保存先（localStorage['koma-ai']）・同じ形式。
    const ai=await this.injectAiConfig();
    if(ai.ok===false) throw new Error('AI設定が不正です。KOMA_AI_* の提供元・モデル・接続先を確認してください');

    if (this.opts.session !== false){ const loaded=await this.loadSession(); if(!loaded.ok) throw new Error('作業ファイルを復元できません。元ファイルは変更していません'); }
    return this;
    } catch(error){ await this.close({save:false}); throw error; }
  }

  /** KOMA_AI_PROVIDER/MODEL/API_KEY/BASE と KOMA_AI_TEXT_* を aiStatus set で注入する */
  async injectAiConfig() {
    const img = { action: 'set', which: 'image' };
    const p = process.env.KOMA_AI_PROVIDER, m = process.env.KOMA_AI_MODEL,
          k = process.env.KOMA_AI_API_KEY, b = process.env.KOMA_AI_BASE;
    if (p !== undefined) img.provider = p;
    if (m !== undefined) img.model = m;
    if (k !== undefined) img.apiKey = k;
    if (b !== undefined) img.base = b;
    const txt = { action: 'set', which: 'text' };
    const tp = process.env.KOMA_AI_TEXT_PROVIDER, tm = process.env.KOMA_AI_TEXT_MODEL,
          tk = process.env.KOMA_AI_TEXT_API_KEY, tb = process.env.KOMA_AI_TEXT_BASE;
    if (tp !== undefined) txt.provider = tp;
    if (tm !== undefined) txt.model = tm;
    if (tk !== undefined) txt.apiKey = tk;
    if (tb !== undefined) txt.base = tb;
    let res = { ok: true, injected: false };
    if (Object.keys(img).length > 2) res = await this.call('aiStatus', img);
    if (Object.keys(txt).length > 2) {
      const r2 = await this.call('aiStatus', txt);
      res = { ok: res.ok !== false && r2.ok !== false, injected: res.injected || r2.ok !== false, res, textRes: r2 };
    }
    return res;
  }

  async setActor(actor) {
    await this.page.evaluate(a => KomaAPI.setActor(a), actor);
  }

  async call(verb, args, opts) {
    // ポーズパックのファイル（figure packs の packPath）。読んで中身を渡す（MCP・CLI 共通）
    if (verb === 'figure' && args && args.packPath !== undefined) {
      const { packPath, ...rest } = args, r = posePackFile(packPath);
      if (!r.ok) return r;
      args = { ...rest, pack: r.pack };
    }
    // ポーズのファイル（figure add・set の posePath）。Karada Pose の保存ファイルと Pose JSON
    if (verb === 'figure' && args && args.posePath !== undefined) {
      const { posePath, ...rest } = args;
      if (['pose', 'preset', 'packPose', 'karadaPose', 'boocaPose'].some(k => rest[k] !== undefined)) return err('BAD_FIGURE', 'posePath は pose・preset・packPose・karadaPose・boocaPose と一緒に渡せません', '');
      const r = poseFile(posePath);
      if (!r.ok) return r;
      args = { ...rest, pose: r.pose };
    }
    // 大きすぎる入力は、ブラウザへ渡す前に断る（MCP・CLI 共通の入口。#26 H-9）
    const size = checkInputSize(args);
    if (!size.ok) return size;
    return this._serial(async () => {
      const res = await this.page.evaluate(
        ([v, a, o]) => KomaAPI.call(v, a, o), [verb, args || {}, opts || null]);
      // M-38: 失敗した操作では dirty を立てない（拒否された内容を保存しない）
      if (!(opts && opts.dryRun) && isMutating(verb, args) && res && res.ok !== false) this.dirty = true;
      return res;
    });
  }

  async batch(list, opts) {
    const size = checkInputSize(list);
    if (!size.ok) return size;
    return this._serial(async () => {
      const res = await this.page.evaluate(
        ([l, o]) => KomaAPI.batch(l, o), [list, opts || null]);
      if (!(opts && opts.dryRun)) this.dirty = true;
      return res;
    });
  }

  /** ローカルの画像ファイルをコマに入れる（data URL を会話に載せずに済む） */
  async setPanelImageFile(panelId, filePath, extra = {}) {
    const r = imageFileDataUrl(filePath);
    if (!r.ok) return r;
    return this.call('setPanel', { panelId, imageDataUrl: r.dataUrl, ...extra });
  }

  /** 塗った絵のファイルを戻す（彩色の往復。setPanel の colorKit）。guide は札のオブジェクトか guide.json のパス */
  async colorKitFile(imagePath, guide, { panelId, blend, fit } = {}) {
    const r = imageFileDataUrl(imagePath);
    if (!r.ok) return r;
    if (typeof guide === 'string' && !guide.trim().startsWith('{')) {
      // 札は操作層に文字列で渡すので、文字列1つの上限（INPUT_LIMITS.strChars）を超えるファイルは読まずに断る
      const g = readFileBounded(guide, INPUT_LIMITS.strChars, b => err('GUIDE_TOO_LARGE',
        `guide.json が大きすぎます（${Math.ceil(b / 1024)}KiB。上限 ${Math.floor(INPUT_LIMITS.strChars / 1024)}KiB）`, '彩色用に書き出した ZIP の guide.json を、そのまま渡してください'));
      if (!g.ok) return g;
      guide = g.buf.toString('utf8');
    }
    return this.call('setPanel', { ...(panelId !== undefined ? { panelId } : {}), colorKit: { guide, imageDataUrl: r.dataUrl,
      ...(blend !== undefined ? { blend } : {}), ...(fit !== undefined ? { fit } : {}) } });
  }

  /** 書き出してファイルに保存する（全 what 対応。inline の data URL を落とす） */
  async exportTo(what, outPath, pages, nomble) {
    const extra = {};
    let overwrite = false;
    // 3つ目に {pages, nomble, moving, motion, panelId, scale, aspect, overwrite} をまとめて渡せる（キーがあればこの形。値が undefined のものは渡さない）
    if (pages && typeof pages === 'object' && !Array.isArray(pages) && ['pages', 'nomble', 'moving', 'motion', 'panelId', 'scale', 'aspect', 'overwrite'].some(k => k in pages)) {
      if (pages.pages !== undefined) extra.pages = pages.pages;
      if (pages.nomble !== undefined) extra.nomble = pages.nomble;
      if (pages.moving !== undefined) extra.moving = pages.moving;
      if (pages.motion !== undefined) extra.motion = pages.motion;
      if (pages.panelId !== undefined) extra.panelId = pages.panelId;   // colorkit（彩色の往復）
      if (pages.scale !== undefined) extra.scale = pages.scale;
      if (pages.aspect !== undefined) extra.aspect = pages.aspect;
      overwrite = pages.overwrite === true;
    } else {
      if (pages !== undefined) extra.pages = pages;
      if (nomble !== undefined) extra.nomble = nomble;
    }
    // 書き出す前に、書き出し先を確かめる（M-17：拡張子・既にあるファイル・リンク）
    const bad = checkOutPath(outPath, what, { overwrite });
    if (bad) return bad;
    const res = await this.call('export', { what, inline: true, ...extra });
    if (!res.ok) return res;
    if (!res.dataUrl) return err('NO_DATA', `${what} のデータが得られませんでした`, 'what を確認してください');
    const comma = res.dataUrl.indexOf(',');
    // 生成を待つ間に保存先が変わっていたら、書かずに断る（#231）
    const changed = writeOut(outPath, Buffer.from(res.dataUrl.slice(comma + 1), 'base64'), { overwrite });
    if (changed) return changed;
    return { ok: true, what, bytes: res.bytes, mime: res.mime, file: path.resolve(outPath),
             ...(res.count !== undefined ? { count: res.count } : {}), ...(res.guide ? { guide: res.guide } : {}) };
  }

  /** 素材ストック全体をZIPで保存する（会話に載せない。assets zip の outPath 相当） */
  async saveAssetsZip(outPath, { overwrite = false } = {}) {
    const bad = checkOutPath(outPath, 'assetsZip', { overwrite });   // M-17
    if (bad) return bad;
    const res = await this.call('assets', { action: 'zip', inline: true });
    if (!res.ok) return res;
    if (!res.dataUrl) return err('NO_DATA', '素材ZIPのデータが得られませんでした', 'assets action:list で素材を確認してください');
    const comma = res.dataUrl.indexOf(',');
    const changed = writeOut(outPath, Buffer.from(res.dataUrl.slice(comma + 1), 'base64'), { overwrite });   // #231
    if (changed) return changed;
    return { ok: true, count: res.count, bytes: res.bytes, mime: res.mime, file: path.resolve(outPath) };
  }

  /** 作業JSONをファイルに保存する（画像入り本文を会話に載せない。project save の outPath 相当） */
  async saveProjectTo(outPath, { overwrite = false } = {}) {
    const bad = checkOutPath(outPath, 'project', { overwrite });   // M-17
    if (bad) return bad;
    const res = await this.call('project', { action: 'save' });
    if (!res.ok) return res;
    const changed = writeOut(outPath, res.data, { overwrite });   // #231
    if (changed) return changed;
    return { ok: true, file: path.resolve(outPath), bytes: res.data.length };
  }

  /** 作業JSONファイルを読み込む（画像入り本文を会話に載せない。project load の imagePath 相当） */
  async loadProjectFrom(filePath) {
    const abs = path.resolve(filePath);
    if (!fs.existsSync(abs)) return err('FILE_NOT_FOUND', `ファイルがありません: ${abs}`, '相対パスは実行時のカレントディレクトリから解決されます');
    // 丸ごと読む前に大きさで断る（作業ファイルの本文の上限 INPUT_LIMITS.dataChars と同じ）
    const size = fs.statSync(abs).size;
    if (size > INPUT_LIMITS.dataChars)
      return err('INPUT_TOO_LARGE', `作業ファイルが大きすぎます（${(size/1024/1024).toFixed(1)}MB。上限 ${(INPUT_LIMITS.dataChars/1024/1024).toFixed(0)}MB）`, '素材や画像を減らしてから保存し直してください');
    let data;
    try { data = fs.readFileSync(abs, 'utf8'); }
    catch (e) { return err('READ_FAILED', `ファイルを読めません: ${abs}`, String((e && e.message) || e)); }
    return this.call('project', { action: 'load', data });
  }

  async loadSession() {
    if (this.serverURL) return { ok: true, loaded: true, via: 'server' };   // サーバーが持っている
    const f = sessionPath();
    if (!fs.existsSync(f)) return { ok: true, loaded: false };
    const data = fs.readFileSync(f, 'utf8');
    const res = await this.call('project', { action: 'load', data });
    this.dirty = false;
    // Issue #67 §1-1: 起動直後の project load は pushUndo() で空の初期状態を積む。
    // そのままでは CLI/MCP の undo が作品を空に戻して保存してしまう。
    // 読み込んだ作品自体は残し、履歴だけ捨てる（state の undo.can===false にする）。
    try {
      await this.page.evaluate(() => {
        if (typeof undoStack !== 'undefined') undoStack.length = 0;
        if (typeof redoStack !== 'undefined') redoStack.length = 0;
        if (typeof syncUndoRedo === 'function') syncUndoRedo();
      });
    } catch (e) { warnStderr('読み込み直後の履歴の片付け', e); }
    return { ok: res.ok, loaded: res.ok, file: f };
  }

  async saveSession() {
    if (this.serverURL) {                       // 同期はページ側が受け持つ
      // M-38: 変更が無ければ待たない。ある場合は固定900msでなく到達を待つ
      if (!this.dirty) return { ok: true, via: 'server', skipped: true };
      try {
        await this.page.evaluate(()=>syncPush());
        await this.page.waitForFunction(() => {
          try { return typeof SYNC !== 'undefined' && !SYNC.conflict && !SYNC.pullFailed && SYNC.lastSent === snapshot(); } catch (_) { return false; }
        }, null, { timeout: 10000, polling: 500 });
      } catch (_) { throw new Error('同期サーバーへの保存を確認できません。接続・認証・競合を確認してください'); }
      this.dirty = false;
      return { ok: true, via: 'server' };
    }
    const res = await this.call('project', { action: 'save' });
    if (!res.ok) return res;
    const dest=sessionPath(), temp=dest+'.tmp-'+process.pid;
    try { fs.writeFileSync(temp,res.data,{mode:0o600}); fs.renameSync(temp,dest); }
    finally { try{fs.unlinkSync(temp);}catch(_){ /* 名前を変えたあとは一時ファイルが無いので、消せなくて当然 */ } }
    this.dirty = false;
    return { ok: true, file: sessionPath(), bytes: res.data.length };
  }

  async close({ save = true } = {}) {
    try { if (save && this.opts.session !== false) await this.saveSession(); } catch (e) { warnStderr('終了時の作業の保存', e); }
    if (this.browser) await this.browser.close();
    this.browser = null; this.page = null;
  }
}

const err = (code, message, hint) => ({ ok: false, error: { code, message, hint } });

/** 状態を変えるコマンド（保存が必要かの判定用）。
 *  コマンドを足す・消す・改名したら、src/studio.template.html の KomaAPI・mcp.mjs の S/DOCS と揃える
 *  （tools/test/verbs-sync.mjs が一致を確かめる） */
export const MUTATING = new Set([
  'setPage', 'applyTemplate', 'pages', 'setPanel', 'reshapePanel',
  'balloon', 'figure', 'applyPlan', 'applySpec', 'assets', 'undo', 'project'
]);

/** assets のうち読み取り専用（dirty にしない）action。省略時は list */
const READONLY_ASSETS = new Set(['list', 'export', 'refs', 'zip']);

/** 保存が必要な呼び出しか（動詞＋引数の粒度で判定） */
/** 画像ファイルを data URL にする。丸ごと読む前に大きさで断る（SEC-03。中身の形式・幅と高さ・画素数は、画面の側の共通の検査が見る） */
/** ポーズパックの JSON ファイルを読む。大きさは読む前に見る。文字列のまま渡すと文字列1つの上限に当たるので、オブジェクトにして渡す */
function posePackFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return err('BAD_POSE_PACK', 'packPath はファイルのパスです', '');
  const f = readFileBounded(filePath, POSE_PACK_LIMITS.bytes, b => err('POSE_PACK_TOO_LARGE',
    `ポーズパックが大きすぎます（${Math.ceil(b / 1024)}KiB。上限 ${POSE_PACK_LIMITS.bytes / 1024}KiB）`, 'パックを分けてください'));
  if (!f.ok) return f;
  try { return { ok: true, pack: JSON.parse(f.buf.toString('utf8')) }; }
  catch (_) { return err('BAD_POSE_PACK', 'JSON として読めません', 'ポーズパックの JSON ファイルを渡してください'); }
}

/** ポーズのファイル（1ファイルに1ポーズ）を読む。形の検査と変換は core の readPoseFile */
function poseFile(filePath) {
  if (typeof filePath !== 'string' || !filePath) return err('BAD_POSE_FILE', 'posePath はファイルのパスです', '');
  const f = readFileBounded(filePath, POSE_FILE_BYTES, b => err('POSE_FILE_TOO_LARGE',
    `ポーズのファイルが大きすぎます（${Math.ceil(b / 1024)}KiB。上限 ${POSE_FILE_BYTES / 1024}KiB）`, '1ファイルに1ポーズの JSON を渡してください'));
  if (!f.ok) return f;
  const r = readPoseFile(f.buf.toString('utf8'));
  return r.ok ? r : err(r.code, r.message, r.hint);
}

function imageFileDataUrl(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) return err('FILE_NOT_FOUND', `ファイルがありません: ${abs}`, '相対パスは実行時のカレントディレクトリから解決されます');
  const ext = path.extname(abs).slice(1).toLowerCase();
  const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', apng: 'image/apng' }[ext];
  if (!mime) return err('BAD_FORMAT', `対応していない形式です: .${ext}`, 'png / jpg / gif / webp / apng が使えます');
  const f = readFileBounded(abs, IMAGE_LIMITS.maxBytes, b => err('IMAGE_TOO_LARGE',
    `画像のファイルが大きすぎます（${(b/1024/1024).toFixed(1)}MB。上限 ${(IMAGE_LIMITS.maxBytes/1024/1024).toFixed(1)}MB）`, '画像を縮小するか圧縮してから入れてください'));
  if (!f.ok) return f;
  return { ok: true, dataUrl: `data:${mime};base64,` + f.buf.toString('base64') };
}

/** パスで渡されたファイルを、上限までしか読まない（画像・ポーズパック・彩色の札で共通）。
 * 読む前に、ふつうのファイルか（フォルダ・FIFO などは NOT_A_FILE）と大きさ（tooLarge(バイト数) の返すエラー）を見る。
 * 開いたあとも、ふつうのファイルかを見直し、読んだ量が上限を超えたらそこで止める（見てから読むまでに差し替えられても、上限より多くは読まない）。
 * 断ったときは何も読んでいないので、作品は変わらない */
function readFileBounded(filePath, maxBytes, tooLarge) {
  if (typeof filePath !== 'string' || !filePath) return err('FILE_NOT_FOUND', 'ファイルのパスがありません', 'ファイルのパスを渡してください');
  const abs = path.resolve(filePath);
  const notFile = () => err('NOT_A_FILE', `ふつうのファイルではありません: ${abs}`, 'フォルダや特殊なファイルは読めません。ファイルのパスを渡してください');
  let st;
  try { st = fs.statSync(abs); } catch (_) { return err('FILE_NOT_FOUND', `ファイルがありません: ${abs}`, '相対パスは実行時のカレントディレクトリから解決されます'); }
  if (!st.isFile()) return notFile();
  if (st.size > maxBytes) return tooLarge(st.size);
  let fd;
  try {
    fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));   // FIFO に差し替えられても待ち続けない
    if (!fs.fstatSync(fd).isFile()) return notFile();
    const chunk = Buffer.alloc(64 * 1024), parts = [];
    let n = 0, k;
    while ((k = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      n += k;
      if (n > maxBytes) return tooLarge(n);
      parts.push(Buffer.from(chunk.subarray(0, k)));
    }
    return { ok: true, abs, buf: Buffer.concat(parts, n) };
  } catch (e) {
    return err('READ_FAILED', `ファイルを読めません: ${abs}`, String((e && e.message) || e));
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function isMutating(verb, args) {
  if (!MUTATING.has(verb)) return false;
  if (verb === 'project' && args?.action === 'ui') return false;
  // Round 3-A: assets は list/export/refs を読むだけ。generate/add/delete 等は dirty
  if (verb === 'assets' && READONLY_ASSETS.has(args?.action || 'list')) return false;
  if (verb === 'figure' && ['poses', 'poseFile'].includes(args?.action)) return false;   // ポーズをさがす・ポーズを JSON で返すのは読むだけ
  if (verb === 'figure' && args?.action === 'packs' && (args.op || 'list') === 'list') return false;   // ポーズパックの一覧は読むだけ
  return true;
}

/** KomaAPI が公開しているコマンド一覧を取り出す（自己記述をそのまま使う） */
export async function describeVerbs(driver) {
  const d = await driver.call('describe');
  return d.commands;
}
