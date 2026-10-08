/**
 * 書き出し先（outPath）の検査（旧監査 M-17）。
 * CLI・MCP の書き出しは、利用者や AI が指定したパスにファイルを書く。MCP の指示は、読み込んだ文書に
 * 紛れた文言で書き換えられることがあるので、次の3つを守る。
 *   1. 書き出す形式に合う拡張子だけに書く（PNG なら .png、作品ファイルなら .json）。
 *      ~/Library/LaunchAgents/x.plist のような、別の役目を持つファイルを新しく作らせない
 *   2. 既にあるファイルは、overwrite を付けたときだけ上書きする（OUT_EXISTS）
 *   3. リンク（シンボリックリンク）には書かない。リンクの先の、拡張子の違うファイルに書いてしまうため
 */
import fs from 'node:fs';
import path from 'node:path';

// 形式ごとに許す拡張子。ここに無い形式はファイルに書き出さない（形式を足すときは、ここにも足す）
export const OUT_EXT = Object.freeze({
  png: ['.png'], plan: ['.png'], mask: ['.png'],
  pdf: ['.pdf'],
  zip: ['.zip'], frames: ['.zip'], assetsZip: ['.zip'],
  html: ['.html'],
  gif: ['.gif'], webm: ['.webm'], mp4: ['.mp4'],
  svg: ['.svg'],
  planjson: ['.json'], motion: ['.json'], project: ['.json'],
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

/** 検査を通ったパスに書く。上書きしないときは、検査のあとに作られたファイルも上書きしない（wx） */
export function writeOut(outPath, data, { overwrite = false } = {}) {
  const abs = path.resolve(outPath);
  fs.writeFileSync(abs, data, { flag: overwrite ? 'w' : 'wx' });
  return abs;
}
