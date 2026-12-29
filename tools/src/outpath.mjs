/**
 * 書き出し先（outPath）の検査（旧監査 M-17）。
 * CLI・MCP の書き出しは、利用者や AI が指定したパスにファイルを書く。MCP の指示は、読み込んだ文書に
 * 紛れた文言で書き換えられることがあるので、次の3つを守る。
 *   1. 書き出す形式に合う拡張子だけに書く（PNG なら .png、作品ファイルなら .json）。
 *      ~/Library/LaunchAgents/x.plist のような、別の役目を持つファイルを新しく作らせない
 *   2. 既にあるファイルは、overwrite を付けたときだけ上書きする（OUT_EXISTS）
 *   3. リンク（シンボリックリンク）には書かない。リンクの先の、拡張子の違うファイルに書いてしまうため。
 *      確かめたあと（生成を待つ間など）に保存先をリンクへ入れ替えられても、書くときにリンクを辿らない（#231）
 *
 * 守る範囲（#231）：保存先のファイル名そのもの（最後の要素）の入れ替え。リンクにも、ハードリンクにも、
 * 相手のファイルには書かない。守らない範囲：親フォルダそのものの入れ替え（Node には、開いたフォルダを
 * 基準に書く仕組み（openat）が無い）。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// 形式ごとに許す拡張子。ここに無い形式はファイルに書き出さない（形式を足すときは、ここにも足す）
export const OUT_EXT = Object.freeze({
  png: ['.png'], plan: ['.png'], mask: ['.png'],
  pdf: ['.pdf'],
  zip: ['.zip'], frames: ['.zip'], assetsZip: ['.zip'], colorkit: ['.zip'],
  html: ['.html'],
  gif: ['.gif'], webm: ['.webm'], mp4: ['.mp4'],
  svg: ['.svg'],
  planjson: ['.json'], motion: ['.json'], project: ['.json'],
  notes: ['.png'], notesmd: ['.md'], notespdf: ['.pdf'],
});

const bad = (code, message, hint) => ({ ok: false, error: { code, message, hint } });

/** 書いてよければ null、だめなら {ok:false,error}。kind は OUT_EXT のキー（export の what など） */
export function checkOutPath(outPath, kind, { overwrite = false } = {}) {
  if (typeof outPath !== 'string' || !outPath.trim())
    return bad('BAD_OUT_PATH', '書き出し先がありません', 'outPath（CLI は --out）にファイルのパスを指定してください');
  const exts = OUT_EXT[kind];
  if (!exts) return bad('BAD_OUT_EXT', `この形式はファイルに書き出せません: ${kind}`, '書き出せる形式を describe で確認してください');
  const abs = path.resolve(outPath);
  const ext = path.extname(abs).toLowerCase();
  if (!exts.includes(ext))
    return bad('BAD_OUT_EXT', `書き出し先の拡張子が形式に合いません（${kind} は ${exts.join('・')}。指定：${ext || '拡張子なし'}）`,
      `ファイル名の末尾を ${exts[0]} にしてください`);
  const dir = path.dirname(abs);
  let ds = null;
  try { ds = fs.statSync(dir); } catch (_) { /* 無い場所は下で断る */ }
  if (!ds || !ds.isDirectory())
    return bad('FILE_NOT_FOUND', `保存先がありません: ${dir}`, 'outPath のディレクトリを確認してください');
  let st = null;
  try { st = fs.lstatSync(abs); } catch (_) { /* 無ければ新しく作る */ }
  if (st) {
    if (st.isSymbolicLink()) return bad('BAD_OUT_PATH', `リンクには書き出しません: ${abs}`, '実際のファイルのパスを指定してください');
    if (!st.isFile()) return bad('BAD_OUT_PATH', `ファイルではない場所には書き出せません: ${abs}`, 'ファイルのパスを指定してください');
    if (!overwrite)
      return bad('OUT_EXISTS', `書き出し先のファイルが既にあります: ${abs}`, '別の名前にするか、上書きするなら overwrite:true（CLI は --overwrite）を付けてください');
  }
  return null;
}

/** 検査を通ったパスに書く。書けたら null。確かめたあとに保存先が変わっていたら、書かずに {ok:false,error}（#231）。
 *  - 上書きしないとき：wx（新しく作るときだけ開く）で書く。確かめたあとに現れたファイルにもリンクにも書かない
 *  - 上書きするとき：同じフォルダの一時ファイルに書いてから、名前を付け替えて置き換える。名前の付け替え（rename）は
 *    保存先の名前そのものを入れ替え、リンクを辿らない。なので、書いている間にリンクへ入れ替えられても、
 *    リンクの先には書かない（リンクが新しいファイルに置き換わるだけ）。ハードリンクの相手のファイルも変わらない */
export function writeOut(outPath, data, { overwrite = false } = {}) {
  const abs = path.resolve(outPath);
  if (!overwrite) {
    try { fs.writeFileSync(abs, data, { flag: 'wx' }); return null; }
    catch (e) {
      if (e.code === 'EEXIST') return bad('OUT_EXISTS', `書き出し先に、確かめたあとでファイルかリンクが作られました: ${abs}`, '別の名前にして、書き出し直してください');
      throw e;
    }
  }
  let st = null;
  try { st = fs.lstatSync(abs); } catch (e) { if (e.code !== 'ENOENT') throw e; /* 消えていれば新しく作る */ }
  if (st && !st.isFile())
    return bad('BAD_OUT_PATH', `書き出し先が、確かめたあとでリンクかファイルではないものに変わりました: ${abs}`, '実際のファイルのパスを指定して、書き出し直してください');
  // 一時ファイルも wx で作るので、名前に先回りされても、そこには書かない。元のファイルの権限（0600 など）を引き継ぐ
  const tmp = path.join(path.dirname(abs), `.koma-out-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: st ? st.mode & 0o777 : 0o666 });
    fs.renameSync(tmp, abs);
  } catch (e) {
    if (e.code === 'EISDIR' || e.code === 'ENOTDIR')
      return bad('BAD_OUT_PATH', `書き出し先が、確かめたあとでファイルではないものに変わりました: ${abs}`, 'ファイルのパスを指定して、書き出し直してください');
    throw e;
  } finally {
    try { fs.unlinkSync(tmp); }
    catch (e) { if (e.code !== 'ENOENT') process.stderr.write(`[Komacut] 書き出しの一時ファイルの片付け: ${e.message}\n`); /* 置き換えたあとは一時ファイルが無いので、消せなくて当然 */ }
  }
  return null;
}
