import fs from 'node:fs';
import path from 'node:path';

/** 機械の速さや OS・書体の版の違いで揺れる厳しい確かめを、環境変数 KOMACUT_STRICT=1 のときだけ合否にする。
 * ・時間の目安（描画時間など）：ふだんは落とさず値を NOTE の行に残し、CI（GITHUB_STEP_SUMMARY）の画面にも書き出す
 * ・特定の Mac 環境の見本や書体に依存する比べ合わせ：ふだんは SKIP（と NOTE）にし、KOMACUT_STRICT=1 のときだけ合否にする
 */
export const STRICT = process.env.KOMACUT_STRICT === '1';
export const ON_CI = !!process.env.CI;   // GitHub Actions などは CI=true を渡す
export const ON_MAC = process.platform === 'darwin';

/** 時間の目安の確かめ。KOMACUT_STRICT=1 のときだけ check で合否にし、ふだんは NOTE を出して GITHUB_STEP_SUMMARY にも書く */
export function timingCheck(check, ok, name, detail = '') {
  if (STRICT) return check(ok, name, detail);
  const tag = ok ? '目安内' : '目安超え';
  const flat = detail ? ' ' + String(detail).replace(/[\r\n]+/g, ' ') : '';
  const note = `NOTE ${name}（${tag}）：KOMACUT_STRICT=1 のときだけ合否にする${flat}`;
  console.log(note);
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const file = process.argv[1] ? path.basename(process.argv[1]) : 'test';
    fs.appendFileSync(summary, `- \`${file}\`: ${note}\n`);
  }
}
