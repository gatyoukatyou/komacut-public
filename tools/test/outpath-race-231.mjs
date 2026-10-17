/** 書き出し先を、確かめたあとにリンクへ入れ替えられても、リンクの先に書かない（Komacut #231）。
 * 直す前は、書き出し先の検査（checkOutPath）と書き込みの間に、生成を待つ時間があった。その間に別の処理が
 * 保存先をリンクに入れ替えると、上書きを許した書き出し（overwrite:true）はリンクの先（拡張子の違うファイル）に書いた
 * （10/9 の監査。偽の .plist に PNG・ZIP・作品 JSON が書かれた）。
 * A. 監査での再現（生成を模擬）：exportTo・saveAssetsZip・saveProjectTo の生成を待つ間に、保存先をリンクへ入れ替える
 *    → BAD_OUT_PATH で断り、リンクの先は変わらない。上書きしないときも、入れ替え・後から現れたファイルを OUT_EXISTS で断る
 * B. 置き換える直前（名前の付け替えの直前）にリンクやハードリンクへ入れ替えても、相手のファイルは変わらない
 * C. 普通の上書きは今までどおり：中身が変わる・元の権限（0600）を引き継ぐ・一時ファイルを残さない
 * D. CLI の spec --svg の書き出し口（確かめてから writeOut で書く）でも、入れ替えを断る
 * E. 監査での再現（本物の生成）：実際のブラウザで生成している間に入れ替える。3つの入口とも、リンクの先は変わらない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/outpath-race-231.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StudioDriver } from '../src/driver.mjs';
import { checkOutPath, writeOut } from '../src/outpath.mjs';

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-231-'));
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return `(${e.code})`; } };
const isLink = f => { try { return fs.lstatSync(f).isSymbolicLink(); } catch (_) { return false; } };
const code = r => (r && r.error && r.error.code) || (r && r.ok ? 'ok' : String(r && r.ok));
const leftovers = dir => fs.readdirSync(dir).filter(n => n.startsWith('.koma-out-'));
// 3つの入口。kind は checkOutPath の形式、ext は書き出し先の拡張子
const ENTRIES = [['export', '.png'], ['assets', '.zip'], ['project', '.json']];
const invoke = (d, entry, out, overwrite) => entry === 'export' ? d.exportTo('png', out, { overwrite })
  : entry === 'assets' ? d.saveAssetsZip(out, { overwrite }) : d.saveProjectTo(out, { overwrite });
// 生成の返事の代わり（監査での再現と同じく、本物の生成は E で使う）
const FAKE = { ok: true, data: '{"pages":[]}', bytes: 12, mime: 'image/png',
  dataUrl: 'data:image/png;base64,' + Buffer.from('SAFE-FIXTURE').toString('base64') };
// 生成を待つ間に duringCall を実行するドライバ（ブラウザは開かない）
const mocked = duringCall => { const d = new StudioDriver({ session: false }); d.call = async () => { duringCall(); return FAKE; }; return d; };
// 試験の中で例外になっても、ほかの項目を続ける（直す前は、後から現れたファイルで例外になっていた）
const settle = async p => { try { return await p; } catch (e) { return { ok: false, error: { code: 'THREW:' + (e.code || e.message) } }; } };

try {
  console.log('--- A. 監査での再現（生成を模擬）：生成を待つ間に保存先をリンクへ入れ替える ---');
  for (const [entry, ext] of ENTRIES) {
    const dir = fs.mkdtempSync(path.join(TMP, entry + '-'));
    const out = path.join(dir, entry + ext), target = path.join(dir, entry + '.plist');
    fs.writeFileSync(out, 'ORIGINAL'); fs.writeFileSync(target, 'UNRELATED');
    const r1 = await settle(invoke(mocked(() => { fs.unlinkSync(out); fs.symlinkSync(target, out); }), entry, out, true));
    check(code(r1) === 'BAD_OUT_PATH' && read(target) === 'UNRELATED' && isLink(out),
      `A. ${entry}（overwrite:true）：リンクへの入れ替えを断り、リンクの先は変わらない`, JSON.stringify({ code: code(r1), target: read(target) }));
    fs.unlinkSync(out); fs.writeFileSync(target, 'UNRELATED');   // 項目ごとに、前の項目の結果を持ち越さない
    const r2 = await settle(invoke(mocked(() => fs.symlinkSync(target, out)), entry, out, false));
    check(code(r2) === 'OUT_EXISTS' && read(target) === 'UNRELATED',
      `A. ${entry}（上書きしない）：待つ間に作られたリンクを断り、リンクの先は変わらない`, JSON.stringify({ code: code(r2), target: read(target) }));
    fs.unlinkSync(out);
    const r3 = await settle(invoke(mocked(() => fs.writeFileSync(out, 'LATE')), entry, out, false));
    check(code(r3) === 'OUT_EXISTS' && read(out) === 'LATE',
      `A. ${entry}（上書きしない）：待つ間に作られたファイルを断り、中身は変わらない`, JSON.stringify({ code: code(r3), out: read(out) }));
    check(leftovers(dir).length === 0, `A. ${entry}：一時ファイルを残さない`, JSON.stringify(leftovers(dir)));
  }

  console.log('--- B. 置き換える直前に入れ替えても、相手のファイルは変わらない ---');
  {
    const realRename = fs.renameSync;
    for (const kind of ['symlink', 'hardlink']) {
      const dir = fs.mkdtempSync(path.join(TMP, 'b-' + kind + '-'));
      const out = path.join(dir, 'page.png'), target = path.join(dir, 'other.plist');
      fs.writeFileSync(out, 'ORIGINAL'); fs.writeFileSync(target, 'UNRELATED');
      let swapped = false;
      // ハードリンクは、検査も lstat も「普通のファイル」に見える。待つ間に入れ替えて、置き換えで相手が変わらないかを見る
      const swap = () => { fs.unlinkSync(out); kind === 'symlink' ? fs.symlinkSync(target, out) : fs.linkSync(target, out); swapped = true; };
      let r;
      if (kind === 'symlink') {
        // 書き込みの直前の確かめ（lstat）のあと、名前を付け替える直前に入れ替える（いちばん狭いすき間）
        fs.renameSync = (a, b) => { if (b === out && !swapped) swap(); return realRename(a, b); };
        try { r = await settle(invoke(mocked(() => {}), 'export', out, true)); } finally { fs.renameSync = realRename; }
      } else {
        r = await settle(invoke(mocked(swap), 'export', out, true));
      }
      check(swapped, `前提：${kind} への入れ替えをした`);
      check(read(target) === 'UNRELATED' && !isLink(out) && read(out) === 'SAFE-FIXTURE',
        `B. ${kind}：相手のファイルは変わらず、保存先は新しいファイルに置き換わる`, JSON.stringify({ code: code(r), target: read(target), out: read(out) }));
    }
  }

  console.log('--- C. 普通の上書きは今までどおり ---');
  {
    const dir = fs.mkdtempSync(path.join(TMP, 'c-'));
    const out = path.join(dir, 'work.json');
    fs.writeFileSync(out, 'OLD', { mode: 0o600 }); fs.chmodSync(out, 0o600);
    const r = await settle(invoke(mocked(() => {}), 'project', out, true));
    const mode = (fs.statSync(out).mode & 0o777).toString(8);
    check(code(r) === 'ok' && read(out) === '{"pages":[]}', 'C. overwrite:true で中身が変わる', code(r));
    check(mode === '600', 'C. 元のファイルの権限（0600）を引き継ぐ', mode);
    check(leftovers(dir).length === 0, 'C. 一時ファイルを残さない', JSON.stringify(leftovers(dir)));
    const fresh = path.join(dir, 'new.json');
    const r2 = await settle(invoke(mocked(() => {}), 'project', fresh, false));
    check(code(r2) === 'ok' && read(fresh) === '{"pages":[]}', 'C. 無いファイルには、今までどおり新しく書く', code(r2));
  }

  console.log('--- D. CLI の spec --svg の書き出し口（確かめてから writeOut で書く） ---');
  {
    const dir = fs.mkdtempSync(path.join(TMP, 'd-'));
    const out = path.join(dir, 'frames.svg'), target = path.join(dir, 'frames.plist');
    fs.writeFileSync(out, 'OLD'); fs.writeFileSync(target, 'UNRELATED');
    const before = checkOutPath(out, 'svg', { overwrite: true });
    fs.unlinkSync(out); fs.symlinkSync(target, out);
    let r; try { r = writeOut(out, '<svg/>', { overwrite: true }); } catch (e) { r = { ok: false, error: { code: 'THREW:' + e.code } }; }
    check(before === null && code(r) === 'BAD_OUT_PATH' && read(target) === 'UNRELATED',
      'D. 確かめたあとのリンクへの入れ替えを断り、リンクの先は変わらない', JSON.stringify({ code: code(r), target: read(target) }));
  }

  console.log('--- E. 監査での再現（本物の生成）：生成している間に入れ替える ---');
  {
    for (const k of Object.keys(process.env))
      if (k.startsWith('KOMA_AI_') || ['KOMA_SYNC_TOKEN', 'KOMA_SYNC_READ_TOKEN', 'KOMA_SERVER'].includes(k)) delete process.env[k];
    const dir = fs.mkdtempSync(path.join(TMP, 'e-'));
    const d = new StudioDriver({ session: false, server: false });
    try {
      await d.open();
      await d.page.route(/^https?:/, r => r.abort());
      const original = d.call.bind(d);
      check((await original('applySpec', { pages: [{ template: 'one' }] })).ok, '前提：作品を作る');
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUqDjBgA0wYRUdtBIAHOcBeDC+JtEAAAAASUVORK5CYII=';
      check((await original('assets', { action: 'add', src: png })).ok, '前提：素材を1つ入れる');
      for (const [entry, ext] of ENTRIES) {
        const out = path.join(dir, entry + ext), target = path.join(dir, entry + '.plist');
        fs.writeFileSync(out, 'ORIGINAL'); fs.writeFileSync(target, 'UNRELATED');
        // 生成を始めた直後（返事を待っている間）に入れ替える
        d.call = async (verb, args, opts) => { const inFlight = original(verb, args, opts); fs.unlinkSync(out); fs.symlinkSync(target, out); return await inFlight; };
        const r = await settle(invoke(d, entry, out, true));
        d.call = original;
        check(code(r) === 'BAD_OUT_PATH' && read(target) === 'UNRELATED',
          `E. ${entry}：本物の生成の間の入れ替えを断り、リンクの先は変わらない`, JSON.stringify({ code: code(r), targetBytes: fs.statSync(target).size }));
      }
    } finally { await d.close({ save: false }); }
  }
} finally { fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
