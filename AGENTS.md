# AGENTS.md

Komacut の開発に参加する人と、その人が使う AI エージェント向けの約束です。組み立て方・試験の回し方・守る決まりを書きます。

[English summary](#english-summary)

## まず読むもの：設計の考え方

**[`docs/ai-native-principles.md`](docs/ai-native-principles.md) を読んでから設計・実装してください。** 要旨は次のとおりです。

- AI と人が、同じ機能を同じように操作できる作りにする。画面にしか無い機能を作らない。
- ロジックは画面から分け、画面を使わない操作の口（操作層 `KomaAPI`・CLI・MCP）と、JSON での状態の取得を用意する。
- エラーは機械で読める形（コードと文）で返す。操作は何度行っても同じ結果になるようにする。
- 確かめてから書き込む。元に戻す（undo）の履歴は、確かめたあとに1段だけ積む。失敗したときは履歴を積まず、途中まで変えたうえで `ok:false` を返すことはしない。

新しい機能を足すときは、**画面と同時に、操作層（`KomaAPI`）にも口を用意**してください。

### 操作層の命令（動詞）

- 命令の数は 20 を上限の目安にしています。ふだんは命令を増やさず、今ある命令に `action` を足して広げてください（例：`assets` の `generate`・`cutout`）。一覧と数の正本は `tools/test/lib/verbs.mjs` です。試験に命令の数を数字で書かないでください。
- 1つの命令は1種類の対象を扱い、その対象の取得・追加・変更・削除に限ります（例：吹き出しの足す・変える・消すは `balloon` の `action`）。
- 命令を足す・消す・名前を変えるときは、次の3か所をそろえます。一致は `tools/test/verbs-sync.mjs` が確かめます。
  1. `src/studio.template.html` の `KomaAPI`（`const V`）：定義の正本
  2. `tools/src/mcp.mjs` の引数の形 `S` と説明 `DOCS`：MCP への登録
  3. `tools/src/driver.mjs` の `MUTATING`：CLI・MCP が作業ファイルに保存するかの判定（漏れると変更が保存されません）
- 中身を消す・置き換えることがある命令には `destructive:true` を付けます。条件で変わるなら `destructiveIf` に条件をデータで書きます。`describe` と dryRun の判定は、どちらもこの定義から作られます。
- `action` のように決まった値から選ぶ引数は、`args` に `oneOf([...], '（注記）')` で一覧を1か所だけ書きます。値を足したら `tools/src/mcp.mjs` の `S` の `z.enum` もそろえます。一致は `tools/test/action-choices.mjs` が確かめます。

## リポジトリの構成

| ファイル | 役割 |
| :--- | :--- |
| `src/core.mjs` | **中核（正本）。** DOM に依存しない。ブラウザと Node の両方から使う |
| `src/studio.template.html` | 画面と操作層 |
| `studio.html` | **生成物。** `node tools/build.mjs` で作る。直接編集しない |
| `tools/` | CLI（`koma`）・MCP サーバー・同期サーバー（`koma serve`）・組み立て・試験。使い方は [`tools/README.md`](tools/README.md) |
| `tools/test/` | 試験。見本の画像は `tools/test/fixtures/` |
| `docs/ai-native-principles.md` | 設計の考え方（正本） |
| `docs/image-limits.md` | 画像の取り込みの上限と、その根拠 |
| `docs/workflow/recipes/` | AI エージェントで1話を組み立てるときの手順書と、見本のポーズパック |
| `CHANGELOG.md` | 利用者向けの変更の記録 |

## 組み立て方

```bash
cd tools && npm ci       # 依存を入れる（新しい作業コピーでは先に）
cd .. && node tools/build.mjs   # src/ から studio.html を作る
```

- **`studio.html` を直接編集しないでください。** `src/core.mjs` か `src/studio.template.html` を直し、`node tools/build.mjs` で作り直して、両方をコミットします。CI は組み立て直した `studio.html` がコミットと同じかを確かめます。
- 組み立ては、同じソースからは同じ中身になります。日時やコミットの番号を埋め込まないでください。
- **外部のライブラリを増やさないでください。** ZIP も GIF も自前で実装しています。1つの HTML ファイルで完結することが、このアプリの価値です。

## 試験の回し方

試験は `tools/test/` にあり、ヘッドレスの Chromium で実際に画面を動かして確かめます。

**リポジトリの一番上のフォルダ（`studio.html` がある所）で始めます。** 準備は次のとおりです（Chromium を入れるのと `pip install` は、初めてのときだけ）。

```bash
cd tools                         # ここから先は tools/ の中で動かす
npm ci                           # 依存を入れる
npx playwright install chromium  # 試験に使う Chromium を入れる
export KOMA_CHROMIUM="$(node -e "console.log(require('playwright').chromium.executablePath())")"   # 入れた Chromium の場所
export LANG=ja_JP.UTF-8
pip install Pillow pypdf         # 画像と PDF を別の実装で確かめる試験に使う
node test/smoke.mjs              # 1本だけ回す
```

- `KOMA_CHROMIUM` は、試験に使う Chromium の実行ファイルの場所です。渡さないと、特定のコンテナ向けの既定のパスを探して、多くの試験が落ちます。手元では必ず渡してください。ほかの Chromium を使うときは、その実行ファイルのパスを渡します。
- **全部まとめて回すとき**は、[`tools/README.md`](tools/README.md) の「全部まとめて回す」の手順を使います。この手順も `cd tools` から始まるので、**リポジトリの一番上のフォルダに戻ってから**（上の準備に続けるなら、先に `cd ..`）貼ってください。手順の中で、`KOMA_CHROMIUM` を渡していればその場所を使い、渡していなければ Playwright が入れた Chromium を探します。1本でも落ちると、終了コードが失敗になります（CI と同じ）。
- Pillow が無いと、画像を確かめる試験は `SKIP` になります。`SKIP` の数は最後に出るので、黙って減っていないかを見てください。
- 機械の速さや OS・書体の版で結果が変わる厳しい確かめ（`tools/test/lib/env.mjs`：描画時間の目安と、特定の Mac 環境の見本・縦書きとの比べ合わせ）は、既定では `NOTE` や `SKIP` になり失敗しません。これらも含めて合否を確かめるときは `KOMACUT_STRICT=1` を渡します。
- 日本語の書体が無い環境では、描画を確かめる試験が落ちることがあります。CI（`.github/workflows/test.yml`）は Noto CJK を入れて、書体の名前を対応づけています。
- 回し終えたら `git status --porcelain` が空であることを確かめてください。試験は作業コピーのファイルを書き換えません。画面写真などの証跡は一時フォルダに書きます。
- CI は、main への push と pull request のたびに全試験を回します。CI は保険です。**pull request を出す前に、手元でも全試験を回してください。**「小さい直しだから」は理由になりません。

## 守る決まり

### コード

- **ロジックは `src/core.mjs` に置いてください。** DOM や Canvas に触れないものは全部そちらです。ブラウザ無しで動く範囲が広いほど、AI から使うときの手間が減ります。
- **例外を黙って捨てないでください。** 空の `catch` は書きません。起きるはずのない例外は、画面では `softWarn(場所, e)` に流します（`console.warn` に出し、`KOMA_WARNINGS` に残す）。ツールでは `warnStderr` で標準エラーに出します。環境によって起きて当然の例外だけ、`catch` に理由を書いて捨てます。
- テンプレートで決めた多角形は、写してから使ってください。そのまま渡すと、変形の操作で定義が壊れます。
- コマの番号は読む順から計算します（`sortPanelsForReading`）。配列の位置を外への識別子に使わず、`id`（`p1`・`o3`・`pg2` など。並べ替えても変わらない）を使ってください。
- 原稿の拡大・回転・移動は表示だけの変形（`VIEW`）で、書き出す絵は変わりません。画面の座標から原稿の座標への変換は `ptFromEvent` が行います。
- 画面の好みを保存する関数を、部品を組み立てる前に呼ばないでください。空の欄の値を好みとして保存してしまいます。

### 試験

- 画面を開く試験では、`tools/test/lib/page-errors.mjs` の `collectPageErrors` で例外と警告を集め、0件であることを確かめてください。
- 操作の節は、左右のドックに並ぶパレット（`section.palette`）に入っています。畳んだパレットの中身は高さが 0 になるので、試験で高さを測るときは、先に `openPalette(id)` か `openSection(名前)` で開いてください。
- 待つときは、決まった時間の `waitForTimeout` ではなく、状態を待ってください（`waitForFunction`、描画の区切りなら `tools/test/lib/wait.mjs` の `nextFrames`）。
- **自前で実装したものは、別の実装で確かめてください。** 例：自作の GIF の書き出しは、Python の Pillow で開いて、コマ数・繰り返し・間隔・中身を確かめています。自分のコードで自分のコードを確かめても意味がありません。
- **都合のいい入力だけで確かめないでください。** 境目に近い値を必ず入れてください。たとえば背景の切り抜きで、通ることが分かっている色だけを試すと、境目の近くの色で被写体が消える不具合を見落とします。
- 直す前の版で落ちることも確かめてください（試験が空振りしていないこと）。

### 版と変更の記録

- アプリの版は `src/core.mjs` の `APP_VERSION` が正本です。画面のヘッダーと `describe` の `appVersion` はそこから取ります。
- 利用者に届ける版を上げるときは、同じ pull request で [`CHANGELOG.md`](CHANGELOG.md) に、その版の項を日本語と英語で書きます。

### 文書

- 確かめていない機能の主張を、文書に書かないでください。
- 利用者の意向に合わせるためだけの提案をしないでください。反対の意見があるときは、根拠と一緒に述べてください。

### 報告

- 不具合と要望は Issue で受け付けます。
- 脆弱性は Issue に書かず、[`SECURITY.md`](SECURITY.md) の方法で知らせてください。

---

## English summary

Guidelines for contributors to Komacut and the AI agents they use. The Japanese text above is the full version.

- **Read [`docs/ai-native-principles.md`](docs/ai-native-principles.md) first.** Humans and AI must be able to use the same features. Do not build features that exist only in the UI: add an entry point to the operation layer (`KomaAPI`) together with the UI. Return machine-readable errors, validate before writing, push one undo step only after validation, and never return `ok:false` after a partial change.
- **Operation layer verbs:** Aim for at most 20 verbs; extend existing verbs with an `action` instead of adding new ones. When you add, remove, or rename a verb, keep `KomaAPI` in `src/studio.template.html`, `S`/`DOCS` in `tools/src/mcp.mjs`, and `MUTATING` in `tools/src/driver.mjs` in sync (`tools/test/verbs-sync.mjs` checks this).
- **Build:** Do not edit `studio.html` directly. Edit `src/core.mjs` or `src/studio.template.html`, run `node tools/build.mjs`, and commit both. Builds are deterministic. Do not add external libraries.
- **Tests:** Start from the repository root (where `studio.html` is). Run `cd tools && npm ci`, install Chromium with Playwright, set `KOMA_CHROMIUM` to its executable, set `LANG=ja_JP.UTF-8`, and install Pillow and pypdf. To run everything, use "全部まとめて回す" in [`tools/README.md`](tools/README.md); it also starts with `cd tools`, so run it from the repository root (`cd ..` first if you are already in `tools/`). It uses `KOMA_CHROMIUM` if set, otherwise the Chromium installed by Playwright, and exits with a failure if any test fails, like CI. Strict checks sensitive to machine speed or OS/font rendering (`tools/test/lib/env.mjs`) emit `NOTE` or `SKIP` by default and are enforced only when `KOMACUT_STRICT=1` is set. Tests must not change files in the working copy. CI runs all tests on every push to `main` and every pull request, but run them locally before opening a pull request.
- **Rules:** Keep logic in `src/core.mjs`. Do not swallow exceptions silently (use `softWarn` in the app and `warnStderr` in tools). In browser tests, collect errors with `collectPageErrors` and wait for states instead of fixed timeouts. Verify your own implementations with an independent implementation, test values near boundaries, and confirm that a new test fails without the fix.
- **Versions:** `APP_VERSION` in `src/core.mjs` is the source of truth. When you bump a version delivered to users, add an entry to [`CHANGELOG.md`](CHANGELOG.md) in Japanese and English in the same pull request.
- **Reports:** Use Issues for bugs and requests. Report security vulnerabilities as described in [`SECURITY.md`](SECURITY.md), not in public issues.
