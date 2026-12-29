#!/usr/bin/env node
/**
 * koma — コマ割りスタジオを CLI から操作する
 *
 * 作業状態はカレントディレクトリの .koma-session.json に保存され、
 * 次のコマンドに引き継がれる（KOMA_SESSION で変更可）。
 */
import { StudioDriver, sessionPath, STUDIO_HTML } from './driver.mjs';
import { validateSpec, specToSvg, layoutFromSpec } from '../../src/core.mjs';
import { checkOutPath, writeOut } from './outpath.mjs';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const cmd = argv[0];

function flag(name, def = undefined) {
  const i = argv.indexOf('--' + name);
  if (i < 0) return def;
  const next = argv[i + 1];
  return (next === undefined || next.startsWith('--')) ? true : next;
}
const out = o => { process.stdout.write(JSON.stringify(o, null, 2) + '\n'); };
// M-17：既にあるファイルへの書き出しは --overwrite を付けたときだけ
const OVERWRITE = flag('overwrite', false) === true;
const fail = (code, message, hint) => {
  out({ ok: false, error: { code, message, hint } });
  process.exit(1);
};
// try 内（driver 取得後）での失敗は exit せず投げる。catch で拾い、
// finally の close()（セッション保存・ブラウザ終了）を必ず通す
const failIn = (code, message, hint) => {
  out({ ok: false, error: { code, message, hint } });
  throw { __komaFail: true };
};

const HELP = `koma — コマ割りスタジオ CLI

  koma describe                        使えるコマンドと引数を表示（自己記述）
  koma state [--detail]                いまの内容を表示
  koma templates                       いまのページ形式で使えるテンプレート
  koma call <verb> [--json '{…}'] [--dry-run]
                                       任意のコマンドを実行
  koma batch <file.json> [--continue-on-error] [--dry-run]
                                       [{verb,args},…] をまとめて実行
  koma image --panel <id> --file <path> [--scale N]
                                       画像をコマに入れる（data URL を扱わずに済む）
  koma image --colorkit <guide.json> --file <path> [--panel <id>] [--blend normal|multiply] [--fit contain|cover]
                                       塗った絵を戻す（彩色の往復。export --what colorkit の ZIP の guide.json と一緒に）
  koma spec <file.json> [--svg <path>] [--out <path>] [--check]
                                       宣言的な仕様から作品を組む
                                         --check  ブラウザを起動せず検証だけ
                                         --svg    ブラウザを起動せず SVG を書き出す
                                         --out    PNG を書き出す（ブラウザが必要）
  koma export --what png|plan|planjson|zip|gif|svg|mask|frames|webm|pdf|html|mp4|motion|notes|notesmd|notespdf|colorkit --out <path>
                                        ファイルに書き出す。png/pdf/zip/html/notes/notesmd/notespdf は --pages で範囲指定
                                        --out の拡張子は形式に合うものだけ（png/plan/mask/notes は .png、notesmd は .md、notespdf は .pdf、zip/frames/colorkit は .zip、
                                                         planjson/motion は .json、ほかは形式の名前）。合わないと BAD_OUT_EXT
                                        --overwrite      既にあるファイルを上書きする（無いと OUT_EXISTS。spec の --svg/--out も同じ）
                                        --pages "1-3,5"  範囲（png・notesは1ページのみ。複数はpdfかzip）。
                                                         png・notesの既定は今のページ、ほかの既定は全部
                                        --nomble on|off  pdf用のノンブル（既定 on。yes|no も可、それ以外は断る）
                                        --nomble-pos br|bl|bc
                                        --moving [weak|normal|strong]  gif/webm を動くコマ（枠が曲がって戻る）で
                                                         ノンブルの位置（既定 br: 右下 / bl: 左下 / bc: 中央下）
                                        --motion <file>  mp4用の記録ファイル（.komarec.json。画面の「操作の録画」で作る）。
                                                         H.264 に変換できないブラウザでは VIDEO_UNAVAILABLE
                                        --panel <id>  --scale 1|2  --aspect 1:1|3:2|2:3|4:3|3:4|16:9|9:16
                                                         colorkit 用（彩色の往復。--panel を省くとページ1枚）
  koma serve [--port N] [--open]       同期サーバーを起動する
                                       人間はブラウザで開き、AIは CLI/MCP から操作する。
                                       互いの変更がその場で反映される（Phase 4）
  koma log [--limit N]                 操作ログ
  koma reset                           セッションを消す
  koma where                           使用中のファイルの場所

  共通: --session <path>   セッションファイルを指定（既定 ./.koma-session.json）

  例:
    koma call applyTemplate --json '{"templateId":"v4ochi"}'
    koma call figure --json '{"action":"packs","op":"add","packPath":"poses.json"}'   # ポーズパックを読む
    koma image --panel p1 --file art/koma1.png
    koma export --what png --out page.png
    koma spec build.json --check          # 一切ブラウザを起動しない
    koma spec build.json --svg frames.svg # 一切ブラウザを起動しない
    koma spec build.json --out page.png
`;

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') { process.stdout.write(HELP); process.exit(0); }

if (flag('session')) process.env.KOMA_SESSION = path.resolve(String(flag('session')));

if (cmd === 'where') {
  out({ ok: true, studio: STUDIO_HTML, session: sessionPath(), sessionExists: fs.existsSync(sessionPath()) });
  process.exit(0);
}
if (cmd === 'reset') {
  const f = sessionPath();
  const existed = fs.existsSync(f);
  if (existed) fs.unlinkSync(f);
  out({ ok: true, cleared: existed, session: f });
  process.exit(0);
}

if (cmd === 'serve') {
  const { createServer } = await import('./server.mjs');
  const { spawn } = await import('node:child_process');
  const portRaw = flag('port', 4711);
  const port = portRaw === true ? 4711 : +portRaw;
  // M-37: port は 0〜65535 の整数（0 は空きポート自動選択）。NaN・範囲外は起動前に断る
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    fail('BAD_PORT', `port は 0〜65535 の整数です: ${portRaw}`, 'koma serve --port 4711');
  const s = createServer({ sessionFile: sessionPath() });
  // M-37: 使用中ポートは機械可読エラーで返す（素通しの例外にしない）
  try {
    await s.listen(port);
  } catch (e) {
    if (e && (e.code === 'EADDRINUSE' || /EADDRINUSE/.test(e.message || '')))
      fail('EADDRINUSE', `port ${port} は使用中です`, '別の --port を指定してください');
    throw e;
  }
  const addr = s.server.address();
  const url = `http://127.0.0.1:${addr.port}`;
  const humanUrl = `${url}/?token=${encodeURIComponent(s.token)}${process.env.KOMA_SYNC_READ_TOKEN ? '&readToken='+encodeURIComponent(process.env.KOMA_SYNC_READ_TOKEN) : ''}`;
  out({ ok: true, url, token: s.token, session: sessionPath(),
        howto: {
          human: `ブラウザで ${humanUrl} を開く`,
          ai_cli: `KOMA_SERVER=${url} KOMA_SYNC_TOKEN=${s.token} koma call ...`,
          ai_mcp: `MCP の env に KOMA_SERVER=${url} と KOMA_SYNC_TOKEN=${s.token} を足す`
        } });
  // H-2: トークンは標準出力の JSON のみに載せる（stderr やログに残さない）。
  // 人間用の URL（?token= 付き）も JSON の howto.human に入れる。共有方法は tools/README 参照
  process.stderr.write(`\n  同期サーバーを起動しました  ${url}\n` +
    `  人間 : 上記 JSON の howto.human の URL をブラウザで開いてください\n` +
    `  AI   : 上記 JSON の howto.ai_cli / howto.ai_mcp の環境変数を設定してください\n` +
    `  （書き込みトークンは標準出力の JSON のみに表示します）\n` +
    `  Ctrl+C で終了\n\n`);
  // M-37: --open でブラウザを開く（HELP にだけあった未実装）。失敗しても落とさない
  if (flag('open', false)) {
    const opener = process.env.KOMA_OPEN_CMD ||
      (process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open');
    try {
      const child = process.platform === 'win32' && !process.env.KOMA_OPEN_CMD
        ? spawn('cmd', ['/c', 'start', '', humanUrl], { detached: true, stdio: 'ignore' })
        : spawn(opener, [humanUrl], { detached: true, stdio: 'ignore' });
      child.on('error', () => process.stderr.write('  ブラウザを開けませんでした。上記 URL を手で開いてください\n'));
      child.unref();
    } catch (_) { process.stderr.write('  ブラウザを開けませんでした。上記 URL を手で開いてください\n'); }
  }
  process.on('SIGINT', async () => { await s.close(); process.exit(0); });
  await new Promise(() => {});     // 終了するまで待つ
}

/* ---- ブラウザを起動せずに済む経路を先に処理する ---- */
if (cmd === 'spec') {
  const f = argv[1];
  if (!f) fail('MISSING_ARG', 'ファイルが指定されていません', 'koma spec build.json のように渡してください');
  if (!fs.existsSync(f)) fail('FILE_NOT_FOUND', `ファイルがありません: ${f}`, '相対パスはカレントディレクトリから解決されます');
  let spec;
  try { spec = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { fail('BAD_JSON', `JSON を解釈できません: ${e.message}`, '{"page":{},"pages":[]} の形です'); }

  const problems = validateSpec(spec);
  if (problems.length) { out({ ok: false, problems }); process.exit(1); }

  const svgOut = flag('svg');
  if (flag('check', false) === true && !svgOut && !flag('out')) {
    const L = layoutFromSpec(spec, 0);
    out({ ok: true, checked: true, browser: false, pages: spec.pages.length,
          page: { shape: spec.page?.shape || 'v', w: L.W, h: L.H },
          firstPage: { template: L.template, name: L.templateName, panels: L.shapes.length } });
    process.exit(0);
  }
  // M-37: --svg 単独（保存先なし）は黙ってブラウザ経路へ落とさない。明示エラーにする
  if (svgOut === true) fail('MISSING_ARG', '--svg には保存先が必要です', 'koma spec build.json --svg frames.svg');
  if (svgOut && svgOut !== true) {
    // M-17：書き出し先は先に全部確かめる（途中まで書いて止めない）
    const dests = [];
    for (let i = 0; i < spec.pages.length; i++) {
      const dest = spec.pages.length === 1 ? String(svgOut)
        : String(svgOut).replace(/\.svg$/i, '') + `-${String(i+1).padStart(2,'0')}.svg`;
      // 指定した名前そのものも .svg であること（複数ページでは -01.svg などを足して書く）
      const bad = (path.extname(String(svgOut)).toLowerCase() !== '.svg' && checkOutPath(String(svgOut), 'svg'))
        || checkOutPath(dest, 'svg', { overwrite: OVERWRITE });
      if (bad) { out(bad); process.exit(1); }
      dests.push(dest);
    }
    const files = [];
    for (const [i, dest] of dests.entries()) {
      const changed = writeOut(dest, specToSvg(spec, i), { overwrite: OVERWRITE });   // 確かめたあとに保存先が変わっていたら断る（#231）
      if (changed) { out({ ...changed, written: files }); process.exit(1); }
      files.push(path.resolve(dest));
    }
    out({ ok: true, browser: false, files });
    process.exit(0);
  }
  // PNG が要るときだけブラウザを使う
  const d = new StudioDriver({ session: false });
  try {
    await d.open();
    await d.setActor(process.env.KOMA_ACTOR || 'ai:cli');
    let res = await d.call('applySpec', spec);
    if (res.ok && flag('out')) {
      const dest = String(flag('out'));
      // Round 2: 複数ページを1ページ目の PNG だけにして黙って捨てない。
      // .zip なら全ページZIP、PNG系なら連番で全ページ出す。
      if (spec.pages.length > 1 && /\.zip$/i.test(dest)) {
        res = await d.exportTo('zip', dest, { overwrite: OVERWRITE });
      } else if (spec.pages.length > 1) {
        const files = [];
        for (let i = 0; i < spec.pages.length; i++) {
          await d.call('pages', { action: 'goto', index: i + 1 });
          const one = dest.replace(/(\.[A-Za-z0-9]+)?$/, m => `-${String(i + 1).padStart(2, '0')}${m || '.png'}`);
          const r = await d.exportTo('png', one, { overwrite: OVERWRITE });
          if (!r.ok) { res = r; break; }
          files.push(r.file);
        }
        if (res.ok) res = { ok: true, files, pages: spec.pages.length, browser: true };
      } else {
        res = await d.exportTo('png', dest, { overwrite: OVERWRITE });
      }
    }
    out({ ...res, browser: true });
    process.exit(res.ok === false ? 1 : 0);
  } finally { await d.close({ save: false }); }
}

const driver = new StudioDriver();
let exitCode = 0;
try {
  await driver.open();
  await driver.setActor(process.env.KOMA_ACTOR || 'ai:cli');
  const dryRun = !!flag('dry-run', false);
  let res;

  switch (cmd) {
    case 'describe':  res = await driver.call('describe'); break;
    case 'state': {
      let sargs = { detail: !!flag('detail', false) };
      const sj = flag('json');
      if (sj && sj !== true) {
        try { sargs = { ...sargs, ...JSON.parse(sj) }; }
        catch (e) { failIn('BAD_JSON', `--json を解釈できません: ${e.message}`, "シングルクォートで囲った JSON を渡してください"); }
      }
      res = await driver.call('state', sargs);
      break;
    }
    case 'templates': res = await driver.call('templates'); break;
    case 'log':       res = await driver.call('log', { limit: +(flag('limit', 20)) }); break;

    case 'call': {
      const verb = argv[1];
      if (!verb) failIn('MISSING_ARG', 'verb がありません', "koma describe でコマンド一覧を確認してください");
      let args = {};
      const j = flag('json');
      if (j && j !== true) { try { args = JSON.parse(j); } catch (e) { failIn('BAD_JSON', `--json を解釈できません: ${e.message}`, "シングルクォートで囲った JSON を渡してください"); } }
      // project のファイル経由（本文を会話に載せない。MCP の outPath/imagePath と同じ）
      if (!dryRun && verb === 'project' && args.action === 'save' && args.outPath) {
        res = await driver.saveProjectTo(String(args.outPath), { overwrite: OVERWRITE || args.overwrite === true });
        break;
      }
      if (!dryRun && verb === 'project' && args.action === 'load' && (args.imagePath || args.inPath)) {
        res = await driver.loadProjectFrom(String(args.imagePath || args.inPath));
        break;
      }
      res = await driver.call(verb, args, dryRun ? { dryRun: true } : null);
      break;
    }
    case 'batch': {
      const f = argv[1];
      if (!f) failIn('MISSING_ARG', 'ファイルが指定されていません', 'koma batch plan.json のように渡してください');
      if (!fs.existsSync(f)) failIn('FILE_NOT_FOUND', `ファイルがありません: ${f}`, '相対パスはカレントディレクトリから解決されます');
      let list; try { list = JSON.parse(fs.readFileSync(f, 'utf8')); }
      catch (e) { failIn('BAD_JSON', `JSON を解釈できません: ${e.message}`, '[{"verb":"state"}] の形式です'); }
      res = await driver.batch(list, { dryRun, continueOnError: !!flag('continue-on-error', false) });
      break;
    }
    case 'image': {
      const panel = flag('panel'), file = flag('file'), kit = flag('colorkit');
      if (!file || file === true)   failIn('MISSING_ARG', '--file がありません', '画像ファイルのパスを渡してください');
      // --colorkit <guide.json>：塗った絵を戻す（彩色の往復）。--panel を省くと札のコマ全部
      if (kit !== undefined) {
        if (kit === true) failIn('MISSING_ARG', '--colorkit に guide.json のパスがありません', 'koma image --colorkit guide.json --file painted.png');
        const v = k => { const x = flag(k); return x == null || x === true ? undefined : String(x); };
        res = await driver.colorKitFile(String(file), String(kit), { panelId: v('panel'), blend: v('blend'), fit: v('fit') });
        break;
      }
      if (!panel || panel === true) failIn('MISSING_ARG', '--panel がありません', 'koma state で panels の id を確認してください');
      const extra = {};
      if (flag('scale')) extra.scale = +flag('scale');
      res = await driver.setPanelImageFile(String(panel), String(file), extra);
      break;
    }
    case 'export': {
      const what = String(flag('what', 'png'));
      const dest = flag('out');
      if (!dest || dest === true) failIn('MISSING_ARG', '--out がありません', 'koma export --what png --out page.png');
      const pagesFlag = flag('pages');
      const pages = pagesFlag === true ? true : (pagesFlag != null ? String(pagesFlag) : undefined);
      const nombleFlag = flag('nomble');
      const nomblePosFlag = flag('nomble-pos');
      let nomble = undefined;
      if (nombleFlag !== undefined || nomblePosFlag !== undefined) {
        nomble = {};
        if (nombleFlag !== undefined) {
          // 知らない値（打ち間違い）を黙って「番号なし」にしない（#139 の 5）
          const s = nombleFlag === true ? 'on' : String(nombleFlag).trim().toLowerCase();
          if (['on', 'true', '1', 'yes'].includes(s)) nomble.on = true;
          else if (['off', 'false', '0', 'no'].includes(s)) nomble.on = false;
          else failIn('BAD_NOMBLE', `--nomble の値が分かりません: ${nombleFlag}`, '--nomble on か --nomble off を指定してください');
        }
        if (nomblePosFlag !== undefined && nomblePosFlag !== true) {
          nomble.pos = String(nomblePosFlag).trim().toLowerCase();
        }
      }
      // --moving [weak|normal|strong]：gif・webm を動くコマ（枠が曲がって戻る）で書き出す（値なしは normal）
      const movingFlag = flag('moving');
      const moving = movingFlag === undefined ? undefined : (movingFlag === true ? true : String(movingFlag).trim().toLowerCase());
      // --motion <file>：mp4 の元にする記録ファイル（.komarec.json）。中身はブラウザ側で検査する
      const motionFlag = flag('motion');
      let motion = undefined;
      if (motionFlag !== undefined) {
        if (motionFlag === true) failIn('MISSING_ARG', '--motion に記録ファイルのパスがありません', 'koma export --what mp4 --motion rec.komarec.json --out a.mp4');
        const mf = path.resolve(String(motionFlag));
        if (!fs.existsSync(mf)) failIn('FILE_NOT_FOUND', `記録ファイルがありません: ${mf}`, 'パスを確認してください');
        motion = fs.readFileSync(mf, 'utf8');
      }
      // colorkit（彩色の往復）：--panel <id>（省くとページ1枚）・--scale 1|2・--aspect 16:9 など
      const panelId = flag('panel'), scaleFlag = flag('scale'), aspectFlag = flag('aspect');
      res = await driver.exportTo(what, String(dest), { pages, nomble, moving, motion, overwrite: OVERWRITE,
        panelId: panelId == null || panelId === true ? undefined : String(panelId),
        scale: scaleFlag == null || scaleFlag === true ? undefined : Number(scaleFlag),
        aspect: aspectFlag == null || aspectFlag === true ? undefined : String(aspectFlag) });
      break;
    }
    default:
      failIn('UNKNOWN_COMMAND', `不明なコマンド: ${cmd}`, 'koma help で一覧を表示します');
  }

  if(driver.dirty){
    try { await driver.saveSession(); }
    catch(e){ res={...res,saveError:{code:'SAVE_FAILED',message:e.message}};exitCode=1; }
  }
  if (driver.errors.length) res = { ...res, pageErrors: driver.errors };
  out(res);
  if (res && res.ok === false) exitCode = 1;
} catch (e) {
  if (e && e.__komaFail) exitCode = 1;   // 出力済み。finally で close() する
  else {
    out({ ok: false, error: { code: 'DRIVER_ERROR', message: e.message, hint: 'koma where で studio.html の場所を確認してください' } });
    exitCode = 1;
  }
} finally {
  await driver.close({ save: false });
}
process.exit(exitCode);
