# AGENTS.md

このリポジトリで作業する AI エージェント向けの指示です。

## 最優先：共通設計原則

**[`docs/ai-native-principles.md`](docs/ai-native-principles.md) を必ず読んでから設計・実装してください。**
この文書が正本です。要旨は次のとおり。

> すべての開発物は AI と人が同一機能を操作できる構造にする（AI-Native）。
> GUI にしか存在しない機能を作らない。ロジックは UI から分離し、CLI / API 等の
> 非GUI操作経路と JSON での状態取得を必ず用意する。エラーは機械可読にし、
> 操作は冪等にする。検証は書き込み前に済ませ、undo は検証後に1段だけ積む。
> 失敗時は履歴を積まず、部分適用後の `ok:false` は禁止する。
> MCP 化は手段の一つであり必須ではない。
> 設計提案時はこの原則の充足状況と、満たせない場合の制約を明示すること。

新しい機能を足すときは、**GUI と同時に操作層（`KomaAPI`）にも口を用意**してください。
GUI からしか呼べない機能を作らないこと。

**操作口の総数は20を上限の目安とします。新設は、統合によって枠を空けた場合に限ります。**
ふだんは動詞を増やさず、既存の動詞に `action` を足す形で拡張してください（例：`assets` の `generate` / `cutout`）。
いまの動詞は18個です（18個目は人形（マネキン）の `figure`。#76）。
一覧と数の期待値は `tools/test/lib/verbs.mjs` が正本です。試験に動詞の数を数字で書かないこと。

動詞の分け方の基準：**1つの命令は1種類の対象を扱う。操作はその対象の取得・追加・変更・削除に限る。**
性質の違う操作を1つの命令に詰め込まない（例：吹き出しの足す・変える・消すは `balloon` の `action`）。

動詞を足す・消す・改名するときは、次の3箇所を揃えます（MCP の登録は `describe` から自動では作られません）。
一致は `tools/test/verbs-sync.mjs` が確かめます。

1. `src/studio.template.html` の `KomaAPI`（`const V`）… 定義の正本
2. `tools/src/mcp.mjs` の引数スキーマ `S` と説明 `DOCS` … MCP への登録
3. `tools/src/driver.mjs` の `MUTATING` … CLI/MCP が作業ファイルに保存するかの判定（漏れると変更が保存されない）

破壊的になりうる動詞は `destructive:true` を付け、条件で変わるなら `destructiveIf` に条件をデータで書きます
（配列の要素どうしは「または」、要素の中は「かつ」。値は候補の配列、`'*'` は「渡したら」。判定は `defaults` を補ってから）。
`describe` と dryRun の判定は、どちらもこの定義から導かれます。

`action` のように決まった値から選ぶ引数は、`args` に `oneOf([...], '（注記）')` で一覧を1か所だけ書きます。
`describe` の引数説明と、一覧にない値を渡したときの `BAD_ACTION` の案内は、ここから作られます。
値を足したら `tools/src/mcp.mjs` の `S` の `z.enum` も揃えます。一致は `tools/test/action-choices.mjs` が確かめます。

## このリポジトリの構成

| ファイル | 役割 |
| :--- | :--- |
| `src/core.mjs` | **中核（正本）。** DOM非依存。ブラウザと Node の両方から使う |
| `src/studio.template.html` | 画面と操作層 |
| `studio.html` | **生成物。** `node tools/build.mjs` で作る。直接編集しないこと |
| `docs/ai-native-principles.md` | 共通設計原則（正本） |
| `docs/versioning.md` | アプリ版の運用（版上げ手順・変更記録） |
| `tools/` | **ローカル版。** CLI（`koma`）、MCP サーバー、同期サーバー。`tools/README.md` 参照 |


## `studio.html` を触るときの注意

- **`studio.html` を直接編集しないこと。** 生成物です。`src/core.mjs` か
  `src/studio.template.html` を直し、`node tools/build.mjs` で作り直します
- **ロジックは `src/core.mjs` に置くこと。** DOM や Canvas に触れないものは全部そちらです。
  ブラウザ無しで動く範囲が広いほど、AI から使うときのコストが下がります
- **外部ライブラリを増やさないこと。** ZIP も GIF も自前実装しています。単一ファイルで完結することが価値です
- **テンプレート定義のポリゴンは複製してから使うこと。** 参照のまま渡すと変形操作で定義自体が壊れます
- **コマ番号は読み順から計算されます**（`sortPanelsForReading`）。配列の索引を外部識別子に使わず、`id` を使ってください
- 実体の識別子（`p1` `o3` `pg2`）は並べ替えでも変わりません。索引は変わります
- **操作の節は、左右のドックに並ぶパレット（`section.palette`）に入っています。** 畳んだパレットの中身は
  高さ0になるので、試験で高さを測るときは先に `openPalette(id)` か `openSection(名前)` で開いてください
  （旧タブ名を受け取る `showTab()` も互換で残っています）。節は `h3.dataset.sec` で名前引きできます
- **原稿の拡大・回転・移動は表示だけの変形**（`VIEW`）で、書き出す絵は変わりません。
  画面座標から原稿座標への変換は `ptFromEvent` が担います。回すと `getBoundingClientRect` は
  外接矩形を返すので、幅で割ってはいけません
- **画面の好みを保存する関数を、部品を組み立てる前に呼ばないこと。** 空の欄の値を
  好みとして保存してしまいます（関数宣言は巻き上げられるので `typeof f === 'function'` では防げません）
- **アプリ版は `src/core.mjs` の `APP_VERSION` が正本。** ヘッダー表示と `describe` の
  `appVersion` はそこから取る。更新時は `docs/versioning.md` に従い、版上げと変更記録を同じPRに入れる

## 検証のしかた

ヘッドレス Chromium で実際に動かして確認してください。Chromium の場所は `KOMA_CHROMIUM` で指定します。

```bash
cd tools && npm ci          # 新しい作業コピー・コンテナでは先に依存を入れる
export KOMA_CHROMIUM=…      # クラウドのコンテナ：/opt/pw-browsers/chromium-1194/chrome-linux/chrome
                            # 手元の Mac など：Playwright が入れた Chromium（npx playwright install chromium）の実行ファイル
```

`KOMA_CHROMIUM` が無いと、試験はクラウドのコンテナの既定のパスを探します。手元ではそのパスが無いので、多くの試験が落ちます。

試験は `tools/test/` にあります（`tools/README.md` の「動作確認」を参照）。

**例外を黙って捨てないこと。** 空の `catch` は書きません。起きるはずのない例外は、画面では `softWarn(場所, e)` に流します（`console.warn` に出し、`KOMA_WARNINGS` に残す）。ツールでは `warnStderr` で標準エラーに出します。環境によっては起きて当然の例外（保存領域が使えない・指が既に離れた など）だけ、`catch` に理由を書いて捨てます。
試験で画面を開くときは、`tools/test/lib/page-errors.mjs` の `collectPageErrors(page, errs)` で例外と警告を同じ入れ物に集め、0件を確かめてください。待つときは固定の `waitForTimeout` ではなく、状態を待ちます（`waitForFunction`、描画の区切りなら `lib/wait.mjs` の `nextFrames`）。

**CI（`.github/workflows/test.yml`）の設定はありますが、非公開の間は手動実行だけです。**
予算の都合で push / pull_request では走りません。GitHub の Actions 画面から「Run workflow」で
実行すると、全試験が走ります（`LANG=ja_JP.UTF-8`・Chromium・Pillow を用意して `tools/test/*.mjs` を集計。
`make-evidence.mjs` は画像生成なので除外）。公開リポジトリにしたら自動実行に戻します。

**ただし、push する前に、必ず手元でも全試験を回してください**（回しかたは `tools/README.md` の
「全部まとめて回す」）。いまは手元の結果がすべてです。自動実行に戻したあとも、CI は保険であり、手元で気づくべき退行を後追いにする理由にはなりません。
「小さい修正だから」は理由になりません。
新しい作業コピーやコンテナでは、**先に `cd tools && npm ci`** が要ります。

**自前実装したものは、別の実装で検証すること。** 例：自作の GIF エンコーダは
Python の Pillow で開いて、フレーム数・ループ・遅延・内容の変化を確認しています。
自分のコードで自分のコードを確認しても意味がありません。

**自分に都合のいい入力だけで確かめないこと。** 背景の切り抜きで、通ることを
確認できる色（純マゼンタから距離129のピンク）だけを試験に選び、距離55の色で
被写体が消える不具合を見落としました。境界に近い値を必ず入れてください。

## やらないこと

- 事実確認をしていない機能の主張をドキュメントに書かない（過去に「CanvaのSVGフレーム対応」という
  存在しない機能を書いて手戻りが発生しています）
- ユーザーの意向に迎合した提案をしない。反対意見があるときは根拠とともに述べる
