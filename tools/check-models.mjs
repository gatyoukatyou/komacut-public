#!/usr/bin/env node
/** 公開前の確認：AI の既定モデル（src/core.mjs の AI_DEFAULTS）が、今も提供元の一覧にあるかを確かめる。
 * （#139 の決定②。公開前の確認項目は #88）
 *
 * - 一覧を取る API しか呼ばない（生成はしないので料金はかからない）
 * - 鍵は環境変数から読むだけ。表示も保存もしない（提供元のエラー文に鍵が混ざっても伏せる）
 * - 鍵の無い提供元は飛ばす
 * - 固定の名前が一覧に無ければ失敗（終了コード 1）。別名（alias）は一覧に出ない提供元があるので注意として出す
 *
 * 使い方：鍵は repo の外のファイル（~/.config/komacut/ai-keys.env）に「名前=値」の形で1行ずつ置き、コマンド履歴に残さない。
 *   ai-keys.env の中身（使う分だけ）: ANTHROPIC_API_KEY=…  OPENAI_API_KEY=…  GEMINI_API_KEY=…  XAI_API_KEY=…
 *   読み込む前に「名前=値」でない行が無いかを値を出さずに確かめ、あれば読み込まずに止める。. （source）では読み込まない
 *   （名前= の無い行は値がコマンドとして実行され、エラーの文に鍵が出る）。手順は tools/README.md の「AI設定」
 * 使い終わったら、鍵のファイルは消すか、読めるのを自分だけにしておく（chmod 600）。
 */
import { pathToFileURL } from 'node:url';
import { AI_DEFAULTS, listModels } from '../src/core.mjs';

export const KEY_ENV = { anthropic:'ANTHROPIC_API_KEY', openai:'OPENAI_API_KEY', google:'GEMINI_API_KEY', xai:'XAI_API_KEY' };

export async function checkModels({ env = process.env, fetchImpl, log = console.log } = {}){
  const keys = Object.values(KEY_ENV).map(n => env[n]).filter(Boolean);
  const hide = s => keys.reduce((out, k) => out.split(k).join('***'), String(s));
  const out = { pass:0, fail:0, warn:0, skip:0 };
  for (const which of ['text', 'image']){
    for (const [prov, d] of Object.entries(AI_DEFAULTS[which])){
      const label = `${which}/${prov}: ${d.model}${d.alias ? '（別名）' : ''}`;
      const key = env[KEY_ENV[prov]];
      if (!key){ log(`SKIP ${label} — ${KEY_ENV[prov]} がありません`); out.skip++; continue; }
      const r = await listModels({ kind:d.kind, base:d.base, key }, fetchImpl);
      if (!r.ok){ log(hide(`FAIL ${label} — 一覧を取れません: ${r.error.message}`)); out.fail++; continue; }
      if (r.models.includes(d.model)){ log(`PASS ${label}`); out.pass++; continue; }
      if (d.alias){
        log(`WARN ${label} — 一覧に出ていません（別名は一覧に出ない提供元があります。画面の「接続テスト」で確かめてください）`);
        out.warn++; continue;
      }
      log(hide(`FAIL ${label} — 一覧にありません。候補: ${r.models.slice(0, 8).join(', ')}`)); out.fail++;
    }
  }
  log(`\nPASS=${out.pass} FAIL=${out.fail} WARN=${out.warn} SKIP=${out.skip}`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href){
  const r = await checkModels();
  process.exit(r.fail ? 1 : 0);
}
