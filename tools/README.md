# koma-studio-tools

コマ割りスタジオ（`../studio.html`）を **CLI** と **MCP** から操作するためのツールです。
[`../docs/ai-native-principles.md`](../docs/ai-native-principles.md) の Phase 1 と Phase 3 にあたります。

---

## 2つの提供形態

| | 中身 | 対象 |
| :--- | :--- | :--- |
| **ブラウザ版** | `studio.html` 1ファイルだけ | 人間が使う。インストール不要。ブラウザで開くだけ |
| **ローカル版** | `studio.html` ＋ この `tools/` | AIが使う。CLI と MCP が加わる |

**同じ `studio.html` を共有します。** フォークではありません。
ブラウザ版でもページ内の `KomaAPI` は動くので、開発者コンソールから同じことができます。

---

## 仕組み

中核（`src/core.mjs`）は DOM にも Canvas にも触れないので、**Node からそのまま import できます。**
ブラウザが要るのは、実際にピクセルを描く工程だけです。

```
                    ┌─ ブラウザ不要（0.5秒） ──→ 検証・レイアウト・SVG
AI ──→ MCP / CLI ──┤
                    └─ ブラウザ必要（14秒） ──→ headless Chromium ──→ PNG / GIF / ZIP
                                                        ↑
人間 ────────────────── ブラウザで直接 ──────────────────┘
```

AI と人間が**同じ core** を使うので、片方の変更がもう片方から見えます。

**ブラウザ自動化は最終手段**です。仕様の検証と SVG 生成はブラウザを起動しません
（実測 0.49 秒 対 13.9 秒、**28倍**の差）。

---

## セットアップ

```bash
cd tools
npm install
npx playwright install chromium     # 初回のみ
```

環境変数（いずれも任意）

| 変数 | 用途 |
| :--- | :--- |
| `KOMA_SESSION` | 作業状態の保存先（既定 `./.koma-session.json`） |
| `KOMA_STUDIO` | `studio.html` の場所を明示する |
| `KOMA_CHROMIUM` | Chromium の実行ファイルを明示する |
| `KOMA_ACTOR` | 監査ログに残す実行主体（既定 `ai:cli` / `ai:mcp`） |
| `KOMA_SERVER` | 同期サーバーの URL（`koma serve` で表示されるもの） |
| `KOMA_SYNC_TOKEN` | 同期の書き込みトークン（サーバー起動時に発行・表示。`KOMA_SERVER` と併用） |
| `KOMA_SYNC_READ_TOKEN` | 同期の読み取りトークン（設定時のみ読み取りにも要求。既定は開放） |
| `KOMA_AI_PROVIDER` / `KOMA_AI_MODEL` / `KOMA_AI_API_KEY` / `KOMA_AI_BASE` | 画像AI設定の注入（ヘッドレス側の `localStorage` に入る） |
| `KOMA_AI_TEXT_PROVIDER` / `KOMA_AI_TEXT_MODEL` / `KOMA_AI_TEXT_API_KEY` / `KOMA_AI_TEXT_BASE` | 構成AI設定の注入（同上） |

---

## CLI

作業状態は `.koma-session.json` に保存され、**次のコマンドに引き継がれます**。

### 宣言的な仕様から作る（推奨）

命令を並べるより、**1枚の仕様**を書くほうが確実です。冪等なので何度流しても同じ結果になります。

```bash
node src/cli.mjs spec build.json --check              # ブラウザ起動なし・0.5秒で検証
node src/cli.mjs spec build.json --svg frames.svg     # ブラウザ起動なし
node src/cli.mjs spec build.json --out page.png       # PNG が要るときだけブラウザ
```

```json
{ "page":  { "shape":"v", "rtl":true, "gutter":20, "margin":44 },
  "pages": [
    { "template":"v4ochi", "panels":[
      { "prompt":"night office", "bg":"focus", "bgFront":true,
        "balloons":[{ "type":"narration", "text":"締切前日" }] },
      { "prompt":"phone",   "balloons":[{ "type":"bubble", "text":"ちょっとだけ" }] },
      { "prompt":"scroll",  "balloons":[{ "type":"fx", "text":"ズブズブ", "fxStyle":"speed" }] },
      { "prompt":"morning", "balloons":[{ "type":"fx", "text":"ギャァァ", "fxStyle":"roar" },
                                        { "type":"rect", "text":"朝でした" }] } ] } ] }
```

いまの内容を仕様として取り出すこともできます（往復可能）。

```bash
node src/cli.mjs state --json '{"format":"spec"}'
```

### 個別のコマンド

```bash
node src/cli.mjs describe                 # 使えるコマンドと引数（自己記述）
node src/cli.mjs state                    # いまの内容（要約）
node src/cli.mjs state --detail           # 全文
node src/cli.mjs templates                # 使えるテンプレート

node src/cli.mjs call applyTemplate --json '{"templateId":"v4ochi"}'
node src/cli.mjs call pages --json '{"action":"add"}' --dry-run

node src/cli.mjs image --panel p1 --file art/koma1.png
node src/cli.mjs export --what png --out page.png
node src/cli.mjs batch plan.json --continue-on-error

node src/cli.mjs log                      # 誰が・いつ・何をしたか
node src/cli.mjs reset                    # セッションを消す
```

`plan.json` の例：

```json
[
  { "verb": "applyTemplate", "args": { "templateId": "v4ochi" } },
  { "verb": "applyPlan", "args": { "template": "v4ochi", "panels": [
      { "prompt": "wide shot, tired office worker at night",
        "lines": [{ "kind": "narration", "text": "締切前日" }] },
      { "prompt": "close up, glancing at a phone",
        "lines": [{ "kind": "bubble", "text": "ちょっとだけ" }] },
      { "prompt": "deep in a video app, hours later",
        "lines": [{ "kind": "fx", "text": "ズブズブ" }] },
      { "prompt": "morning light, screaming",
        "lines": [{ "kind": "fx", "text": "ギャァァ" },
                  { "kind": "rect", "text": "朝でした" }] }
  ] } }
]
```

---

## MCP サーバー

`KomaAPI` の20コマンドをそのまま MCP ツールとして公開します。
操作名・説明は `describe` に追随します。引数の追加・変更時は `tools/src/mcp.mjs` のスキーマも更新してください。

`describe` は `appVersion`・`license`（`Apache-2.0`）と `runtime`（`local`＝単体HTML、`served`＝同期サーバー接続中、`web`＝静的配布サイト）を返します。MCPは別途起動するローカルのstdioプロセスで、単体HTMLにMCPサーバーは含まれません。同期編集は下記の `KOMA_SERVER` 設定を使います。静的サイトのURLをMCPの接続先には使えません。

### Claude Code / Claude Desktop への登録

```json
{
  "mcpServers": {
    "koma-studio": {
      "command": "node",
      "args": ["/絶対パス/canva-4koma-frame/tools/src/mcp.mjs"],
      "env": { "KOMA_SESSION": "/絶対パス/作業場所/.koma-session.json" }
    }
  }
}
```

### 公開されるツール（18個）

`describe` `state` `templates` `setPage` `applyTemplate` `pages` `setPanel`
`reshapePanel` `balloon` `figure` **`applySpec`** `applyPlan`
`export` `undo` `project` `aiStatus` `assets` `log`

吹き出しは `balloon` の `action`（`add` / `set` / `delete`。必須）で、モデル一覧は `aiStatus` の
`action:"models"` で扱います。旧名（`addBalloon` / `setBalloon` / `deleteBalloon` / `aiModels`）は
`RENAMED_COMMAND` を返し、`error.renamedTo` に新しい名前と渡し方が入ります。

人形（3Dデッサン人形）は `figure` の `action`（`add` / `set` / `delete`。必須）で扱います。
ポーズは絵ではなく骨ごとの回転（Pose JSON）で持つので、あとから何度でも直せます。棚のポーズは `preset`、
カメラの向き（縦軸の回転）は `pose.camera.yaw` です。いまの値は `state` の `detail:true` で、各コマの
`layers`（`kind:"figure"`）に出ます。2Dの人形の項目（`joints`・`bodyYaw` など）は `FIGURE_2D` で断られ、
`hint` に3Dの書き方が入ります。

**`applySpec` を第一に使ってください。** 宣言的で冪等なので、往復が最も少なくなります。

### トークンを節約する使い方

| したいこと | 使う引数 | 理由 |
| :--- | :--- | :--- |
| 画像をコマに入れる | `setPanel` の **`imagePath`** | data URL を会話に載せずに済む |
| 書き出す | `export` の **`outPath`** | 画像本体ではなくファイルパスだけが返る |
| 全体を把握する | `state`（`detail` なし） | 要約だけ返る。詳細は必要なときだけ |
| 作品を作る | **`applySpec`** | 1回の呼び出しで全ページが決まる。冪等 |
| 1ページだけ作る | `applyPlan` | `applySpec` の簡易版 |

### 書き出しの種類

`export` の `what` は `png` `plan` `planjson` `zip` `gif` `svg` `mask` `frames` `webm` `pdf`。
保存するファイル名はどれも `komacut-` で始まります（例：`komacut-p1.png`・`komacut-3p-1080x1920.zip`）。
`frames` はコマ枠PNG群のZIP、`zip` は全ページ入りです。`gif`・`webm` は、動く素材の入ったコマと、コマ撮りの人形（`figure` の `motion`）を動かします。`plan`（コマ割りのみのPNG）と `planjson` のコマの番号は読み順です。コマに名前（`setPanel` の `name`。例：導入・オチ）を付けると、PNG には番号の代わりに名前が出て、JSON には `name` が入ります。`outPath` を指定すると
ファイルに保存し、パスだけが返ります（`inline:true` で data URL も返せますが巨大です）。

`outPath`（CLI は `--out`・`--svg`）には、次の決まりがあります（旧監査 M-17）。MCP の指示は、読み込んだ文書に紛れた文言で書き換えられることがあるためです。

- 拡張子は、書き出す形式に合うものだけです。`png`・`plan`・`mask` は `.png`、`zip`・`frames`・素材の ZIP は `.zip`、`planjson`・`motion`・作品ファイル（`project save`）は `.json`、ほかは形式の名前（`.pdf`・`.gif`・`.webm`・`.mp4`・`.html`・`.svg`）。合わなければ `BAD_OUT_EXT` で断り、何も書きません。
- 既にあるファイルは、`overwrite:true`（CLI は `--overwrite`）を付けたときだけ上書きします。付けないと `OUT_EXISTS` で、中身は変わりません。
- リンク（シンボリックリンク）には書きません（`BAD_OUT_PATH`）。`overwrite:true` でも同じです。
- 確かめたあと（生成を待つ間など）に保存先をリンクへ入れ替えられても、リンクの先には書きません。上書きは、同じフォルダの一時ファイルに書いてから名前を付け替えて置き換えます（元のファイルの権限は引き継ぎます）。入れ替えに気づいたときは `BAD_OUT_PATH`（上書きしないときは `OUT_EXISTS`）で断ります。守るのは保存先のファイル名そのものの入れ替えで、親フォルダそのものの入れ替えは守りません。
- `dryRun:true` でも、この3つと保存先の有無を確かめます。

### AI設定（GUIなしで変える）

`aiStatus` の `action:"set"` で、GUIの⚙ダイアログと同じ設定を変えられます
（`which:"text"|"image"`＋`provider`/`model`/`apiKey`/`base`＋`noText`/`avoidIP`/`keepTpl`）。
キーの中身は返りません（末尾4文字の mask のみ）。ヘッドレス起動時は
`KOMA_AI_*`（画像AI）・`KOMA_AI_TEXT_*`（構成AI）の環境変数から注入もできます。

HTML を直接開いた版（`file://`。CLI・MCP のヘッドレスも同じ）では、API キーと接続先（`base`）をブラウザに保存せず、その画面を開いている間だけ持ちます。
保存領域にキーや接続先が入っていても、どの提供元でも使わず、読み込みのときに消します（キーがあったときは、一度だけお知らせを出します）。
`file://` の保存領域は、同じブラウザで開いたほかのローカルの HTML から読めて、書き換えられるためです。
効くのは、その回に画面か `aiStatus set`（`apiKey`・`base`）、`KOMA_AI_*` で入れたキーと接続先だけです。提供元・モデル・ほかの設定は今までどおり保存します。
`aiStatus set` の `saveKey` は beta.25 との互換のために残してあり、`file://` では `saveKey:true` が `BAD_STATE`、`saveKey:false` は何もしません。
キーの置き場所は返り値の `keyStore`（`memory`・`browser`・`none`）で分かり、`file://` では `memory` です。
koma serve では今までどおりキーも接続先も保存し、`saveKey` は `BAD_STATE` です。キーを保存して使いたいときは koma serve で開いてください。

既定のモデルは `src/core.mjs` の `AI_DEFAULTS` が正本です。常に最新を指す別名があるところ（xAI・Google の文章）は別名、
無いところは固定の名前です。固定の名前は提供元の都合で消えるので、公開前に次で確かめます（一覧 API だけを呼ぶので料金はかかりません）。
鍵は repo の外のファイル（`~/.config/komacut/ai-keys.env`。`chmod 600`）に `名前=値` の形で1行ずつ置き（例 `GEMINI_API_KEY=…`。名前は `ANTHROPIC_API_KEY`・`OPENAI_API_KEY`・`GEMINI_API_KEY`・`XAI_API_KEY`）、コマンド履歴に残さないでください。

**読み込む前に、値を表示せずに `名前=値` の形かを確かめ、違う行が1行でもあれば読み込まずに止めます。**
`.`（source）で読み込むと、`名前=` の無い行は値がコマンドとして実行され、エラーの文に鍵の値がそのまま出ます（2026-12-06 に実際に起きた）。
読み込むときも `.` は使わず、`名前=値` の行だけを評価せずに環境変数にします。全体を `( … )` で囲むと、鍵は終わったあとの端末に残りません。

```bash
( f=~/.config/komacut/ai-keys.env
  n=$(grep -v '^[A-Z_][A-Z0-9_]*=' "$f" | grep -c -v '^[[:space:]]*$')   # 名前=値 でない行の数（値は表示しない）
  if [ "$n" = 0 ]; then
    while IFS= read -r l; do case "$l" in [A-Z_]*=*) export "$l";; esac; done < "$f"
    node tools/check-models.mjs                                         # 固定の名前が一覧に無ければ終了コード 1
  else
    echo "名前=値 でない行が $n 行あります。読み込みません（ファイルを直してください）"
  fi )
```

使っている途中にモデルが「見つからない」と返ったときは、画面がその場で一覧を取り、候補を案内します（⚙ AI設定のモデル欄の▼にも入ります）。

### ChatGPT のプランで構成AIを使う（koma serve のみ）

koma serve で開いた画面では、構成AIを自分の ChatGPT のプラン（Plus・Pro）の利用枠で動かせます。API キーは要りません。
OpenAI の「Sign in with ChatGPT」のプラン利用（オープンソース・手元で動くアプリ向け）を使います。

1. `koma serve` が表示した URL（`?token=` 付き）で開く
2. ⚙ AI設定の①で、提供元に「ChatGPT のプラン」を選ぶ
3. 「Continue with ChatGPT」を押し、開いたタブで ChatGPT にサインインして許可する
4. 元の画面に「サインイン中」と「Using ChatGPT plan」が出たら使える。モデルは「一覧取得」で選ぶ（空なら一覧の先頭）

| | |
| :--- | :--- |
| 使えるもの | 構成AI（テーマから全部組み立てる・`applyPlan` の `action:"plan"`・接続テスト）だけ。**画像AIには使えません**（プラン利用は画像生成に未対応。画像AIは今までどおり API キー） |
| 使える開き方 | koma serve だけ。HTML を直接開いた版と公開サイト版には出ません（サインインの戻り先を `127.0.0.1` で待ち受けられず、トークンをブラウザに置けないため） |
| トークンの置き場所 | koma serve が設定フォルダの `chatgpt/` に置きます（既定は `~/.config/komacut/chatgpt/`。`$XDG_CONFIG_HOME` があればその下、Windows は `%APPDATA%\komacut\chatgpt\`）。フォルダは 0700、ファイルは 0600。**画面とブラウザには渡しません** |
| 消し方 | 画面の「サインアウト」で、ChatGPT 側の取り消しを送ってから手元のトークンを消します。取り消しを確かめられなかったときは、ChatGPT の設定でこのアプリの接続を外してください。フォルダごと消してもかまいません |
| 利用状況・上限 | ChatGPT の設定（[Manage usage](https://chatgpt.com/settings/usage)）で確かめ、変えられます。上限に達すると、画面が案内を出します |

操作層からは `aiStatus` の `action:"signin"`（人がブラウザで開く URL を返す）・`action:"signout"`、状態は `aiStatus`（get）の `chatgpt`（`signedIn`・`plan`・`email` など。トークンは返さない）で扱えます。
koma serve の入口は `/api/chatgpt/*`（状態・モデル・サインイン・生成・サインアウト）と `/auth/callback`（サインインの戻り先）です。
`/api/chatgpt/*` は、同期のトークン（`?token=` か `x-sync-token`）と、この画面と同じ配信元を必須にしています（ほかの localhost のページから利用者のプランを使わせないため）。

公式の手順（[developers.openai.com/siwc](https://developers.openai.com/siwc/token-sharing-open-source)）に従って `tools/src/chatgpt.mjs` に書きました。公式 DevKit（非商用のライセンス）のコードは使っていません。
Komacut を有料で配る・サーバーに置いて配るときは、OpenAI への申請が要ります（公式の条件）。

### 入力の大きさの上限

MCP と CLI の入力は、ブラウザへ渡す前に大きさを確かめます（`src/core.mjs` の `INPUT_LIMITS`）。
1回の引数の合計・文字列1つ（画像の data URL と作業ファイルの本文は長めの上限）・配列の長さ・入れ子の深さのどれかを超えると、
`INPUT_TOO_LARGE` で断ります。大きな画像や作業ファイルは、`imagePath`・`outPath` でファイル経由にしてください。

パスで渡すファイル（塗った絵などの画像・ポーズパックの `packPath`・ポーズのファイルの `posePath`・彩色の札 `guide.json`）は、読む前に、ふつうのファイルかと大きさを見て、上限までしか読みません。
フォルダや FIFO などは `NOT_A_FILE`、大きすぎれば `IMAGE_TOO_LARGE`・`POSE_PACK_TOO_LARGE`・`POSE_FILE_TOO_LARGE`・`GUIDE_TOO_LARGE`（札は文字列1つの上限の 100,000 バイトまで）で断り、作品は変えません。

### 作業ファイルの受け渡し（会話に載せない）

`project` の `save` に `outPath`、`load` に `imagePath` を付けると、
画像入りのJSON本文を会話に載せずファイル経由で保存・再開できます。

### 作品の保存（開き方で変わる）

| 開き方 | 作品の保存 |
| :--- | :--- |
| 公開サイト版（https）・koma serve | ブラウザの保存場所に自動保存し、次に開くと続きから。`project` の `saveBrowser`・`loadBrowser` も使える |
| HTML を直接開いた版（`file://`。CLI・MCP のヘッドレスも同じ） | ブラウザに保存しない。画面では「作業ファイルを保存」（Chrome・Edge は選んだファイルへ以後の変更を自動で上書き、ほかのブラウザはダウンロード）。操作層では `project save` の `data` をファイルに書く（CLI・MCP は `outPath`） |

`file://` の保存場所は、同じブラウザで開いたほかのローカルの HTML と共有になり、作品を読まれたり書き換えられたりするためです。
判定は画面の `workSaveMode()` の1か所です。`file://` では次のとおりです。

- `saveBrowser` は `BAD_STATE`（作業ファイルへの保存を案内する）。`loadBrowser`・`clearBrowser` は、前の版がブラウザに残した作品を開く・消すのに使う。
  画面では、前の版の作品があると、起動のあとに「ファイルに保存して、ブラウザから消す」「開いて続ける」「消す」を選ぶ画面が出る（自動では開かない）
- `project status` は保存のしかた `mode`（`browser`｜`file`）を返し、`file` では未保存の変更 `unsaved` と保存先 `file`（`name`・`via`・`autoSave`・`savedAt`）も返す
- 選んだファイルの場所は、その画面の記憶にだけ持つ（保存場所にも sessionStorage にも置かない）。開き直したら、もう一度「作業ファイルを開く」で選ぶ
- 手描きの下書きも、そのページを開いている間だけ持つ（前の版が残した下書きは、記憶に移して保存場所から消す）

### 作品ファイルの版（1.2.0 から）

- 保存した作品の一番上の段に、保存したアプリの版 `appVersion` を書く（形式の番号 `v` とは別）。
- 一番上の段にある、この版が知らない項目（次の版で足した項目）は、開いても消さずに持ち、保存のときにそのまま書き戻す。ほかの作品を開くと入れ替わる。
- この版より新しい版（または新しい形式 `v`）で保存された作品を開くと、`project load`・`loadBrowser` の結果に `savedWith`（`appVersion`・`v`）と、`warnings` に `NEWER_VERSION` が入る。画面では「この版で上書きすると、一部が消えるかもしれません」と知らせる。一番上の段より下の、この版が知らない中身は消えることがあるため。

---

## ネーム列

画面は1つです（以前の「手動／AI」の切り替えはなくしました）。
画面左上の「ネーム」で、紙面の左にネーム列（コマごとのト書き・台詞のカード）を開け閉めします。既定は閉じています。
同じブラウザでは前回の開け閉めを復元します。作品・選択・undo・作品ファイルには入りません。
ト書きと台詞は AI がなくても書けます。「テーマから全部組み立てる」「画風」「各コマの絵をまとめて生成」はネーム列の上にあり、
AI の道具なので配布サイト版（中継なし）では出しません。

API / CLI / MCPでは既存の project を使います（動詞は増やしていない）。

```js
await KomaAPI.call('project', {action:'ui', names:true});  // ネーム列を開く（false で閉じる）
await KomaAPI.call('project', {action:'ui'});              // {ok:true, names:..., ...}
```

以前の `mode:'hand'|'ai'` も互換のため受け付けます（`ai`＝`names:true`、`hand`＝`names:false`）。
CLI/MCPの設定は、その操作先のブラウザ画面に適用されます。別画面への同期や作業ファイルへの保存は行いません。

## 動作確認

### 全部まとめて回す

CI（`.github/workflows/test.yml`）でも全試験が走ります。公開リポジトリでは、main への push と pull request のたびに動きます。
CI は保険なので、**push の前に手元でも必ずこれを回してください。**

**リポジトリの一番上のフォルダ（`studio.html` がある所）で始めます。** 下の手順は `cd tools` から始まります。

```bash
cd tools && npm ci         # 新しい作業コピー・コンテナでは先に入れる。数秒で終わる
npx playwright install chromium   # 試験に使う Chromium（入っていれば何もしない）
# Chromium の場所。KOMA_CHROMIUM を渡していればそれを使い、無ければ Playwright が入れたものを使う
export KOMA_CHROMIUM="${KOMA_CHROMIUM:-$(node -e "console.log(require('playwright').chromium.executablePath())")}"
export LANG=ja_JP.UTF-8
pass=0; skip=0; fail=0; failed=""
for f in test/*.mjs; do
  case "$f" in */make-evidence.mjs) continue;; esac   # これは試験ではなく画像生成
  out=$(node "$f" 2>&1); code=$?
  if [ $code -ne 0 ]; then fail=$((fail+1)); failed="$failed $f"; echo "FAILED: $f";
  elif echo "$out" | grep -q '^SKIP'; then skip=$((skip+1)); echo "SKIP: $f";
  else pass=$((pass+1)); echo "PASS: $f"; fi
done
echo "PASS=$pass SKIP=$skip FAIL=$fail $failed"
[ $fail -eq 0 ]            # 1本でも落ちたら、終了コードを失敗にする（CI と同じ）
```

Pillow が無い環境では画像検証の14本が `SKIP` になります（`page-title.mjs` と同じ方針）。
`SKIP` の数は最後に必ず出るので、「回したつもりが黙って減った」状態を防げます。

機械の速さや OS・書体の版の違いで揺れる厳しい確かめ（`test/lib/env.mjs`）は、環境変数 `KOMACUT_STRICT=1` を立てたときだけ合否にします。ふだん（既定・CI）は落とさず、`NOTE` や `SKIP` を出します。
- 時間の目安（`figure3d-render` の描画時間など）は、ふだんは `NOTE` の行に値を残します。CI では `GITHUB_STEP_SUMMARY` にも書き出し、実行結果の画面で見えるようにします。
- 特定の Mac 環境の見本や書体に依存する比べ合わせは、ふだんは `SKIP` の行を出します。`frame-styles-radius` の 1.（見本との画素の比べ合わせ。違いの数は `NOTE` の行に出す）と、`vertical-punct` の C（ブラウザの縦書きとの比べ合わせ）です。

回し終えたら `git status --porcelain` が空であることも確かめてください。試験は作業コピーのファイルを書き換えません。
画面写真などの証跡は一時フォルダ（`koma-evidence/` など）に書きます。決まったフォルダに書きたいときだけ、
各試験の環境変数（例：`KOMA_DND_EVIDENCE`・`KOMA_RELAY_EVIDENCE`・`KOMA_FRAME_EVIDENCE`）でフォルダを渡します。
試験が見本として読む画像は `test/fixtures/` にあります（試験は読むだけで書き換えません。コマ枠の角丸の試験 `frame-styles-radius` の破線の基準を作り直すときだけ `KOMA_FRAME_FIXTURE_UPDATE=1`）。

`test/*.mjs` を拾うので、**新しい試験を足しても書き換えずに済みます。**
ブラウザへの自動保存・起動時の復元・`saveBrowser` を確かめる試験は、`test/lib/hosted.mjs` の `openHosted`（または `routeHosted`）で
配布サイト版（`https://komacut.test/app/`）として開いてください。`file://` は作品をブラウザに保存しません。
`KOMA_CHROMIUM` が無いと、クラウドのコンテナの既定のパスに落ちます。手元（Mac など）ではそのパスが無いので、必ず指定してください。
全部でおよそ 12分 かかります（`phase-c.mjs` だけで5分前後）。**遅いだけで失敗ではありません。**

### 個別に回す


```bash
node test/mcp-acceptance.mjs # Issue #72。local/servedの制作・PNG画素・保存復元・Undo、web境界
node test/smoke.mjs      # MCP経路。本物の MCP クライアントからサーバーを起動して通しで確認
node test/verbs-sync.mjs # 動詞一覧が KomaAPI・MCPの登録・MUTATING・lib/verbs.mjs で一致するか（ブラウザ不要）
node test/balloon-merge.mjs # 命令統合（balloon・aiStatus models）。統合前と同じ結果・旧名の案内・destructiveIf・CLI保存
node test/phase-c.mjs    # 参照画像（複数可）。偽のGoogleサーバーに届いた本文を見る
node test/page-title.mjs # ページ見出し。紙面・保存・仕様・操作層の4経路
node test/work-mode.mjs # ネーム列の開け閉め（#158）。表示・作品不変・保存・言語・API・旧 mode の互換（--node-onlyでNode部分のみ）
node test/license-notice.mjs # 配布物のライセンスの表記（Apache-2.0）。ファイルの先頭・ヘルプの「このアプリについて」・describe・動くコマの HTML
node test/hosted-ai-storage-88.mjs # 配布サイト版では AI の設定（koma-ai）を読み書きせず、前の版が残したものは起動時に読まずに消す。手元で開く版と koma serve は消さず、今までどおり保存する
node test/serifd-label.mjs # 書体 serifD の表示名「ペン字風」。旧版（表示名「飾り明朝」）の作品を開いても書体は Zen Kurenaido のまま。8言語
node test/image-deadline-r3.mjs # 画像の取り込みの処理期限（監査R3）。返ってこない復号・分解を期限で止め、後片付けをして IMAGE_TIMEOUT。作品は変わらず、あとで入れ直せる
node test/serve-relay-headers.mjs # koma serve の AI 中継（/api/ai）の返事をページとして開かせない。HTML・SVG は octet-stream、全返事に CSP sandbox と nosniff。AI 機能は中継で動く
node test/relay-bytes-228.mjs     # 中継は画像の返事をバイト列のまま返す（PNG・JPEG・WebP・GIF・512KB）。Content-Type・CSP sandbox・nosniff は保つ（#228）
node test/sec236-frame-deny.mjs   # koma serve の画面をほかのサイトの iframe に埋め込ませない（#236）。frame-ancestors 'none' と X-Frame-Options: DENY。普通に開く使い方・同期・中継は変わらない
node test/m17-outpath.mjs # 書き出し先の決まり（M-17）。拡張子は形式に合うものだけ・既にあるファイルは overwrite のときだけ上書き・リンクには書かない。CLI・MCP の書き出し口すべて
node test/outpath-race-231.mjs # 確かめたあとの保存先の入れ替え（#231）。生成を待つ間・置き換える直前にリンク・ハードリンクへ入れ替えても、相手のファイルは変わらない。3つの入口と spec --svg・本物の生成（監査での再現）
node test/sec235-keep-template.mjs # 構成AIの応答の keepTemplate で「コマ割りを保持する」を上書きさせない（#235）。保持 true ならコマ割りと画像を保つ・Undo で戻る。操作層の引数で明示した keepTemplate は効く・action:plan は応答の keepTemplate を返さない
node test/export-fonts-216.mjs # 書き出す前に Web 書体を待つ（#216）。表示していないページの書体も PNG・ZIP・動くコマの HTML に使われる。届かなければ上限で止め、fontsMissing とお知らせ
node test/ai-key-note-r2.mjs # API キーの欄の上の案内（監査R2・案D）。file:// では4点すべて、koma serve では「ほかの HTML から読まれる」を除いて出す。公開サイト版には出ない
node test/ai-need-158.mjs # #158 の2本目。鍵が無くても AI の道具を押せ、押すと AI設定を開いて①／②を案内する。操作層からは画面を開かない
node test/start-158.mjs # #158 の3本目。新しい作品の3つの始め方。出る・消える条件、開くもの、配布サイト版で AI を出さない
node test/phone-194.mjs # #194 スマホの画面。自動の切り替え・上1段のバー・下のタブと欄・パレットを元へ戻す・PC の画面へ・layout の操作層
node test/ui.mjs         # 画面の好み。左右の入れ替え・節の折りたたみ・説明の出し入れ
node test/clip.mjs       # はみ出し。コマの中／ページの中／どこでも自由
node test/cutout.mjs     # 素材だけ作る／背景を抜く（クロマキー）
node test/resolution.mjs # 解像度。素材の縮小上限と、OpenAI互換に送る大きさ
node test/layout.mjs     # 画面の並び（3タブ・作業順）と、原稿の表示（拡大・回転・移動）
node test/names-narrow.mjs  # 幅の狭い画面でネーム列を開いたときの割り付け。縦長（768×1024・834×1194・1024×1366）は真ん中の列を上下に分けて紙面に幅が残る・左右の列と重ならない・ネーム列は下の段に収まりまとめてスクロール・左右の入れ替えと閉じたあと。横長・広い画面・アイコンモードは5本のまま。KOMA_NAMES_NARROW_EVIDENCE で画面写真
node test/header-select-stable.mjs # コマや画像を選んでも、メニューバーの段数と紙面の位置・倍率が変わらない（幅 1024〜1920px・日英・版の文字の長短）。1.0.0 の短い版の文字で 1180px のとき、選んだ瞬間に2段へ折り返して掴んだ画像が跳んだ
node test/asset-options.mjs # 素材の指定（対象・効果・画風・動く素材のGIF）
node test/image-gen-guard.mjs # 意図しない画像生成。IME確定・キー長押し・多重送信を偽AIの送信回数で見る
node test/inspector-ux.mjs # 編集導線。レイヤー最上部・その場で素材追加・調整完了ボタン
node test/numeric-controls.mjs # 数値調整（−／数値／＋）と画像・文字の拡大上限
node test/i18n.mjs       # 表示言語（JA/EN）。ブラウザ言語判定・トグル・保存・AIプロンプト
node test/panel-layer-bugs.mjs # B1〜B5。子コマ選択・斜めテンプレの重なり・濃さの対象・トーン重ね・層ラベル
node test/drag-no-rebuild-238.mjs # #238。画像のドラッグ・吹き出しの大きさ変えの間、レイヤー一覧とチップの HTML を作り直さない。あとで中身・位置・欄の値が正しい
node test/html-injection.mjs # H-1。作業ファイル/API読込でのHTML注入防止、ID保持、編集・保存・Undo・PNG出力
node test/balloon-validation.mjs # H-4。吹き出し数値の不正入力拒否、作品/Undo保持、正常値・描画・出力
node test/gif-large.mjs # H-6。大画像GIFをNode/ブラウザで生成し、Pillowで全画素・フレーム・透過・時間を照合（Pillow必須）
node test/gif-fast-239.mjs # #239。GIF の色の対応（箱で候補を絞る）と圧縮（数値の辞書）が、直す前と1バイトも違わない GIF を作り、写真調で3倍以上速い（Node・ブラウザ）。Pillow で開いた各画素が一番近いパレットの色
node test/grid-limits.mjs # H-7。空き領域の格子数8〜256、過大確保前の拒否、Node/ブラウザの境界値検証
node test/sec03-image-limits.mjs # SEC-03/04。画像の取り込みの上限（大きさ・形式・画素・動く画像・コマ数・頂点数）と、断ったあとに作品・undo・保存が変わらないこと
node test/paint-incremental-237.mjs # #237 手描きのプレビュー。線を60本描いても1回のペンの移動で描くのは今の線だけ（全画面・コマ・紙面・消しゴム）、表示は全部を描き直した絵と同じ。KOMA_STUDIO_BASE に直す前の studio.html を渡すと、プレビューと確定した絵を画素まで比べる
node test/sec05-external-send.mjs # SEC-05。AI が URL で返した画像の宛先（https だけ・手元や内部は断る・転送は追わない）、送るものの案内、開いただけでは送らない
node test/file-work-save-258.mjs # #258。file:// では作品を localStorage・IndexedDB に置かない（ほかのローカル HTML から読めない）。未保存の表示・閉じるときの確認・5分おきの案内。選んだファイルへの自動の上書き（模擬の showSaveFilePicker）・書けないときは知らせて未保存に戻す・名前を付けて保存・開いたファイルへの自動保存。API が無いブラウザはダウンロード。前の版の作品の3つの選択と、壊れたデータを消さないこと。手描きの下書き。英語・スマホ幅。配布サイト版と koma serve は今までどおり（写真は KOMA_WORKSAVE_OUT）
node test/work-forward-compat.mjs  # 作品ファイルの先の版との互換（1.2.0 から）。版の比べ方、保存した版 appVersion、一番上の段の知らない項目を消さずに残す（編集・保存・元に戻すのあとも・__proto__ という名前でも害が無い・別の作品を開けば入れ替わる・古い形の項目は残さない）、新しい版で保存された作品の知らせ（操作層の NEWER_VERSION・画面の日本語と英語・配布サイト版の起動時の復元）
node test/chatgpt-plan-262.mjs # #262。koma serve の ChatGPT のプラン（ブラウザなし）。偽の認証サーバーと偽の Responses で、入口の門番（同期のトークン・同じ配信元）、初回登録の問い（dynamic_agent_client・127.0.0.1 の戻り先・PKCE）、state・ID トークン（nonce・宛先・署名・期限。期限の無いものは拒否）の確認、再認証の URL にメール・ID トークンを載せない、保存の権限（0700・0600）、stream:true・store:false、各エラー（利用上限・対象外・途中で切れた・503 の送り直し）、更新トークンの入れ替わり（同時の要求・別の koma serve でも1回）、サインアウトの取り消し、答えにトークンが無いこと
node test/chatgpt-plan-ui-262.mjs # #262。画面から ChatGPT のプランを使う（koma serve・本物のブラウザ）。提供元とカード、別のタブでのサインイン、初回の説明は1回だけ、Using ChatGPT plan と Manage usage、構成AI・applyPlan plan・接続テスト、利用上限の案内（閉じても「再試行」まで送らず、操作層は USAGE_LIMIT）、サインアウト、画面にトークンが出ない・外へ送らない、HTML を直接開いた版とトークンの無い URL では使えない
node test/scenario-core.mjs # シナリオ（docs/scenario/design.md）の core。ブラウザなし。検査・指紋の引き継ぎ・行の状態・「表からページを作る」の段取りとページの並び・見出しと描く範囲・行を動かす段取り・S3 の範囲と背景の切り出し・表の案の検査（切らずに断る）・あらすじ・指示文
node test/scenario.mjs      # シナリオの命令。applyPlan の action:scenario（story・pages・scope・move）/ layout、state（目次・描く範囲）、保存データと仕様での持ち回り、undo、中継の無い配布形態でも断らない、シナリオ画面の開け閉め
node test/scenario-ui.mjs   # シナリオの画面。シナリオ画面（目次・ストーリー・描く範囲・ページ割り表・行の操作）とネーム列の帯。3つの幅の割り付け・書きかけの保存・7言語・中継の無い配布形態。KOMA_SCENARIO_EVIDENCE で画面写真
node test/scenario-ai.mjs   # シナリオの AI（S3）。偽の構成 AI で、表の案（範囲と背景の渡し分け・長い背景の要約・形が違えば1回だけ作り直して OUTLINE_BAD）、あらすじの保存、ページの案（演出意図は項目ごと外す）、まとめて組み立てる（飛ばす行・undo 1段・止める・BUSY）、中継なし・キーなし、画面のボタンと帯の確かめ・7言語、describe と MCP。KOMA_SCENARIO_EVIDENCE で画面写真
node test/panel-intent.mjs  # 演出意図（docs/intent/design.md）のデータと命令。形の検査（境目の値）、setPanel・applySpec・applyPlan での読み書き、選択肢に無い値は前の値を残して警告、AI の案は項目ごと外す、並べ替え・テンプレートで一緒に動く、保存と読み込み、1.1.0 との往復、describe と MCP
node test/panel-intent-ui.mjs  # 演出意図の画面（PRA3）。文言の形（どの行も8つに分かれる・区切りの文字が無い・見出しが重ならない）、ネーム列のカード（開く・畳む・要約・空のコマは高さが変わらない）、「コマ」パレット、書き込みと undo、名前の候補、並べ替え、7言語、静的ホスト、スマホの画面。KOMA_INTENT_EVIDENCE で画面写真
node test/panel-intent-export.mjs  # 演出意図の書き出し（PRA4）。作品の書き出し（png・pdf・zip・plan・mask・svg・html）が演出意図で変わらない、注記つきの画像（notes。Pillow で左の絵が png と同じ画素・余白の注記・折り返し・下へ伸ばす）、注記の Markdown（notesmd。並び・空の項目・改行・範囲・英語・作品の文字はタグ・リンク・画像・強調・見出しとして読まれない）、注記つきの PDF（notespdf。各ページが notes と同じ画素・範囲・多すぎるときの案内＝この判型で入るページ数と分け方の例）、書き出しの窓のボタン、7言語、CLI の拡張子。KOMA_INTENT_EVIDENCE で証跡
node test/colorkit.mjs  # 彩色の往復（W1）。core の計算（縦横比・戻す範囲・札の検査）、export colorkit（ZIP を zipfile・Pillow で開く。line.png は画像・人形だけ・shape.png・倍率・縦横比・ページ1枚）、setPanel colorKit（Python で別に計算した位置・解像度違い・収める／切り抜く・入る場所・入れ替え・undo 1段・断る場合）、乗算（PNG・PDF・動くコマの HTML と GIF・保存と spec の往復）、画面の欄・英語、CLI と MCP（塗った絵のパスで戻す）。KOMA_COLORKIT_EVIDENCE で証跡
node test/posefile.mjs  # ポーズのファイル（Karada Pose の保存ファイル・Pose JSON）を人形に当てる。腕と脚の向きを Karada Pose 自身のモデルの関節の位置と照合、壊れたファイルを断る、figure の pose・コマ撮り、画面の「ポーズファイルを当てる」・英語、CLI と MCP（posePath）
node test/karada-library.mjs  # Karada Pose の一覧（karada-poses.js）。全1,824件が読める・実際に保存したファイルと同じ姿勢・さがし方、figure の poses・karadaPose・karadaView・poseFile（往復しても同じ姿勢・左右反転）、画面（さがす・分類・もっと見る・向き・英語・一覧のファイルが無いとき・外への通信が無い）、紙面へのドロップ、koma serve・CLI・MCP
node test/figure-pack.mjs  # 服を着た人形（figures/）。6体とも読める・スカートの型紙と線・読み込むとき・ファイルが無いとき・命令・保存・動くコマの HTML・画面・koma serve
node test/booca-pairs.mjs  # 人形2体の組と Booca の一覧（booca-poses.js）。全233件が読める、figure の poses（library:booca）・boocaPose・pairWith（見た目を保って組にする・外す・一緒に変わる・断る場合）、描き方（層の順を入れ替えても同じ絵・全部の表示・持ち物の先が切れない）、画面（さがす・置く・1体だけ動かす・手前と奥・編集）、保存と読み直し、動くコマの HTML、koma serve・CLI・MCP
node test/posepack.mjs  # ポーズパック（W2）。core の形の検査（大きさ・出典の URL・上限・通らないポーズを飛ばす・冪等・クレジットの文の案）、figure の packs（一覧・読む・外す・上限・ライセンスの無いパック・undo 1段・断る場合）と packPose（骨が見本と同じ・カメラを保つ）、保存と読み込み・spec の往復、画面の棚（読む・当てる・出典とライセンスの見出し・名前を文字として出す・外す）・ポーズ編集の棚・英語、CLI と MCP（packPath）
node test/i18n-no-overwrite.mjs  # 訳の辞書の見出しが重ならない。studio.html の写しで辞書を見張りに包み、どの書き方（Object.assign・i18nRows・あとから作る辞書）で足した訳も前からの見出しを上書きしないこと、1つの書き込みの中で同じ見出しを2回書かないことを確かめる。重なりが1つでもあれば落ちる（前からの53件は片付け済み）。わざと重ねた写しで見つかることも確かめる
node test/workflow-recipes.mjs  # 手順書（docs/workflow/recipes/ の agents.md・backgrounds.md・poses.md）に載せた命令を、本物の MCP のクライアントと CLI で書いた順に流す（シナリオ → 書き出し・ストックの縮め方・層の順番・assetId:null・ポーズパックの例・断られるときのコード）
node test/public-export-scan.mjs  # 公開用の書き出し（publish/make-public.py）の検査が全部 0 件（このリポジトリの PR の番号も見る）。人形の GLB を持っていくことも確かめる。今の作業コピーを一時のコミットにして書き出す（作業コピー・索引・枝は変えない）。検査に当たる文を足した写しで、どの検査も見つけることと、ライセンスの名前（CC BY など）は見つけないことも確かめる。作業コピーと中身の違う版を書き出して、publish/public/ の追加ファイルも作業コピーではなく書き出す版から読むこと（版に publish/public/ が無ければ止まる）も確かめる。本名・住所の語のファイルは読まない。publish/ の無い公開リポジトリでは SKIP
node test/import-pr.mjs  # 公開リポジトリの pull request を開発用に移す道具（publish/import-pr.py）。手元の一時フォルダに開発用と公開用の写しを作り、ネットワークを使わずに確かめる。読むだけでは作業コピー・索引・枝を変えない、公開用の文書は publish/public/ に写し替えて studio.html は外す、確かめた head と違えば止まる、開発用の変更と合わせて当たる、Public-PR と noreply の Co-authored-by、ぶつかる直し・依存・持っていかない場所・書き出しの検査に当たる直しは何も変えずに止まる、外の人のコードは動かさない。publish/ の無い公開リポジトリでは SKIP
node test/siwc-signout-race.mjs # #262。サインアウトとトークン更新・認証の戻りが重なっても、保存済みトークンが復活しない（サインアウトの印を順番待ちの下で確かめ、取り消した試みで発行済みのトークンは取り消す。初回認証の途中のサインアウトも含む）
node test/sec234-file-key.mjs # #234・#255。file:// では API キーと接続先を保存せず、保存領域にあっても使わない（この回の記憶だけ）。ほかのローカル HTML が saveKey・偽のキー・提供元と接続先を書き換えても、キーは保存されず攻撃元へ送らない。旧版の保存キーは使わずに消して1回知らせる。aiStatus set saveKey:true は BAD_STATE。koma serve は今までどおり
node test/frame-styles.mjs # コマの枠線の種類（10種・コマごと）とページの地の黒。全種類の書き出し・Pillow での画素の検査・旧作品（もくもく・手描き・Gペン）の描き方と、開いても保存の中身が変わらないこと・同じ作品の書き出しの一致・操作層での旧い値の置き換え・日英の表示名。KOMA_FRAME_EVIDENCE=<フォルダ> のときだけ証跡を書く
node test/think-balloon.mjs # 心の声の吹き出しの形。雲の本体は外まわりだけの1本の輪（谷と谷を外へふくらむ弧でつなぐ・線種の外形も同じ弧）。Pillow で4つの線種と4つの形の画素を見る（中は紙の色・墨は輪郭の線だけ・輪郭は途切れない）。話し手へ向かう泡は残り、保存の中身は変わらない
node test/vertical-punct.mjs # 縦書きの約物。括弧・音引き・波・三点リーダ・ダッシュは回し、句読点は右上・小書きの仮名は少し右上へ（core の verticalForm）。Pillow で、横書きの字を回す・返す・動かしたものと比べる。ブラウザの縦書き（vertical-rl）との比べ合わせは KOMACUT_STRICT=1 のときだけ（ふだんは SKIP）。縦に並ぶ描き文字も同じ。横書きと保存は今のまま
node test/flash-fx-mono.mjs # トゲの吹き出しの強弱（長短が交互・長さと向きの揺れ・谷を外に。形は id から決まる）と、白黒の描き文字（白抜き・筆書き）。Pillow で文字の枠のまわりの余白・黒と白だけ・字の線の真ん中の色・前への傾きを見る。命令・保存・7言語の名前
node test/antigothic-font.mjs # 書体「アンチゴチ」（仮名は端末の明朝・漢字や英数字・約物はゴシック）。仮名の書体は local だけで範囲は平仮名・片仮名だけ。Pillow で、字ごと・横書き・縦書き・太字で、仮名が明朝・ほかの字がゴシックで描かれることを見る（比べる明朝は端末の明朝の名前で描く）。開いてすぐの書き出し・通信0件・命令・保存・7言語の名前
node test/focus-lines-dots.mjs # 集中線の重なり順と極細の網点。集中線の層は、それより下の人形・吹き出し・描き文字より先に描き、人形の上では白で塗らない（保存の並びは変えない。ほかのトーンは今のまま）。Pillow で、集中線を隠した書き出しと比べ、吹き出しの中・描き文字は同じ・人形の線は残る・真ん中は透ける。画像の上・コマの重なり順を変えたページ・動くコマの書き出しの並びも見る。極細の網点は、ドット細より粒が小さく数が多いこと・命令・仕様・保存・7言語の名前
node test/focus-behind-figure.mjs # 集中線を人形の後ろに描く。集中線は、それより下の人形・吹き出し・描き文字より先に描く（人形 → 吹き出しの順。人形と集中線の間に見えている画像があれば、人形は画像の下のまま）。Pillow で、集中線を隠した書き出しと比べ、人形の中（シルエットで求めた範囲）は同じ・人形の線は残る（線画・トゥーン）。人形の上に画像を重ねたコマは今のまま。動くコマの書き出しの並び。層の一覧の集中線の行の補足（切らずに折り返す・ほかの行には出ない）と7言語の訳
node test/figure-looks.mjs # 人形の表示「トゥーン」（2段の陰影＋黒い線画）と「青鉛筆」（淡い青の陰影＋青い線画）。Pillow で、線画・シルエット・陰影と比べ、線画の線が残る・隠れた線は出ない・トゥーンの中は2段・青鉛筆に黒が無いことを見る。WebGL が無いときは線画（青鉛筆は青）。動くコマの HTML・命令・保存・仕様・7言語の名前
node test/figure-floor.mjs # 人形の床のグリッドと地平線（floor：on・screen）。人形のカメラで足元の平面を写す（正面では地平線が注視点の高さ・足の裏が床に乗る・カメラが床より下ならグリッドは無い・平行投影では地平線が無い）。Pillow で、床の青い線がコマの中の地平線より下だけに出る・人形の中に入らない・はみ出す人形でもコマの外に出ない・2体のコマで下の層の人形に線が入らないことを見る。screen は画面だけ（PNG・動くコマの HTML に出ない）。保存・仕様・命令の説明・人形の欄・7言語
node test/tier-gutter.mjs # 段間（tierGap）と多段のテンプレート。横向きの辺（段の境目・斜めも）は段間、縦の辺はコマ間で空け、外枠に乗った辺は今のまま。段間が無ければ全テンプレートが今と同じ形。保存・仕様・Undo・命令の往復、範囲の外を断る、多段のテンプレートは段間が無い作品だけコマ間の2倍。Pillow で PNG と動くコマの HTML の白い幅を測る。斜めの大ゴマは見出し・クレジットの出し入れでも上の段と段間ぶん離れる。ページ設定の欄・7言語
node test/title-credit-place.mjs # 見出しの横の揃え（titleAlign：left・center・right。作者名は左なら左、ほかは右）と、コマに隠れる見出し・作者名・クレジット。保存・仕様・Undo・命令の往復、知らない値を断る、center と今の作品は項目を持たない。Pillow で、揃えのとおりに置く・斜めの大ゴマや断ち切りのコマに隠れる文字を紙の色の縁取りで上に描く（黒い地では黒の縁と白い字）・隠れない作品では描き直さない。動くコマの HTML・ページの情報の欄・英語の訳
node test/webm-frames.mjs # 動画（WebM）の書き出しで、中身の無い動画を成功にしない。描くのがコマの間隔より遅いとき・requestAnimationFrame が止まっているときも、コマの入った動画ができる（ふつう・動くコマ）。コマが1枚も届かなければ、操作層は NO_FRAMES、画面は保存せずに8言語で知らせる。コマの数は試験の側で WebM の入れ物を読んで数える
node test/figure3d-pose.mjs # 3Dデッサン人形の Pose JSON と骨格（ブラウザなし）。関節の位置と写し方を Python の別の実装（lib/pose3d_ref.py）と照らし合わせる
node test/figure3d-mannequin.mjs # 仮人形の形（閉じた形・体型の差）と線画の部品（表の三角形・前後・アタリ・胴の境目を描かない組）。ブラウザなし
node test/figure3d-render.mjs # 線画・シルエット・陰影。重なりの前後を、core を使わない深さの比較の描画と画素で比べる。WebGL は使うまで作らない・無ければ線画に落とす。KOMA_FIG3D_EVIDENCE=<フォルダ> で写真を書く
node test/figure3d-glb.mjs # 人形のモデル（GLB）の読み込みと受け入れ規約の検査。Python で書いた GLB（lib/glb_ref.py）を読ませる。ブラウザなし
node test/figure3d-edit.mjs # ポーズ編集の「くわしい」画面（PR6）。部品の選択・回転・制限・カメラ・棚・undo/redo・完了/保存/キャンセル・スマホ・7言語・速さ
node test/figure3d-easy.mjs # ポーズ編集の「かんたん」画面（PR7）。手・足・頭の IK、体の傾き、絵付きの棚、undo/redo・左右反転、くわしいへの切り替え、KomaAPI の ik
node test/figure-guide.mjs # 人形の下絵：偽の画像AIに届く本文（枚数・番号・縦横比）・区切り線が無い・戻した絵の位置・人形なしは不変・送れないときは呼ばない・まとめて作る・切り替え
node test/figure-chair.mjs # 椅子（figures/chair.js）：座る高さ・背もたれ・前後関係・スカートを敷く・点線の目安は不変・保存・動くコマ HTML・ファイルが無いとき
node test/figure3d-props-draw.mjs # 3D 持ち物（剣・花・本・カバン・盾）の描画と銃（2D）・椅子不変。持ち替え・角度・カメラ回転・体の陰の遮蔽・花びらとカバンの隙間0・5表示モード・WebGL 無効時・旧作品の互換・PNG/GIF/WebM/動くコマ HTML（使用中の持ち物だけ埋め込む）
node test/sync.mjs       # 同期サーバー。2画面での同時編集と競合
```

`smoke.mjs` は本物の MCP クライアントからサーバーを起動し、ツール一覧の取得、
`applyPlan` によるページ組み立て、`imagePath` での画像投入、エラーコードの確認、
ファイル書き出し、監査ログ、セッションの永続化までを通しで確認します。

`phase-c.mjs` と `page-title.mjs` は、画面が「それらしく動いた」ことではなく、
**外に出たもの**（送信された本文、書き出した PNG の画素、仕様の JSON）を見ます。
`page-title.mjs` は Python の Pillow があれば、書き出した PNG を別実装で開いて
見出しが実際に描かれているかまで確認します（無ければその節だけ飛ばします）。

---

## ビルド

`studio.html` は生成物です。中核を直したら作り直してください。

```bash
node build.mjs      # src/core.mjs + src/studio.template.html → studio.html
```

---


## 同時編集（AI と人が同じ文書を触る）

同期サーバーを立てると、**AI の変更が人間のブラウザにその場で反映され、逆も同じ**になります。

```bash
node src/cli.mjs serve            # 同期サーバーを起動（既定 4711 番）
```

起動時に書き込みトークンが発行・表示されます。人間は表示された URL（`?token=` 付き）を、
AI は `KOMA_SERVER` と `KOMA_SYNC_TOKEN` を使います。
トークンは標準出力の JSON（`token` と `howto`）にだけ出ます。stderr やログには残しません。

- **人間**：標準出力の `howto.human` の URL（`?token=` 付き）をブラウザで開く。
  URL をそのまま共有するとトークンごと渡るので、送り先に注意してください
- **AI**：`KOMA_SERVER=http://127.0.0.1:4711` と `KOMA_SYNC_TOKEN=<標準出力の token>` を環境変数に設定して CLI / MCP を使う

サーバーは作品データを1つ預かり、書き換えるたびに版番号を上げて、開いている全員に通知します。
ヘッダーに同期の状態が出ます（`同期中` / `↓ 誰かの変更を反映` / `⚠ 競合`）。

### 競合したとき

**黙って上書きしません。** 書き込みは自分が見た版番号を添えて送り、
一致しなければ 409 を返して選択させます。

- 相手が先に変更していた → 選択ダイアログ（「相手の内容を取り込む」／「自分の内容を残す」）
- 手元に未保存の編集があるときに相手の変更が届いた → こちらも同じダイアログ。
  **手元の編集を勝手に捨てません**

ヘッドレス（CLI / MCP）からは `project` の `action:"conflict"` で同じ解決ができます
（`take:"local"`＝自分の内容を残す、`take:"remote"`＝相手を取り込む）。
`state` は同期モードのときだけ `sync:{rev, conflict}` を返します。

MCP から使う場合は、設定の `env` に `KOMA_SERVER` と `KOMA_SYNC_TOKEN` を足してください。

```json
{ "mcpServers": { "koma-studio": {
    "command": "node",
    "args": ["/絶対パス/canva-4koma-frame/tools/src/mcp.mjs"],
    "env": { "KOMA_SERVER": "http://127.0.0.1:4711",
             "KOMA_SYNC_TOKEN": "<koma serve が表示した token>" } } } }
```

---

## 制約

- 同時編集はサーバーを立てたときだけ働きます。`file://` で開いた場合は従来どおり単独動作です（作品はブラウザに保存せず、作業ファイルに保存します）
- 同時編集はページ単位ではなく**作品全体**の置き換えです。同じページを2人で同時に触ると競合します
- 同期サーバーの**書き込み**（`PUT /api/doc`）にはトークンが必要です（起動時に発行・表示、`KOMA_SYNC_TOKEN` で固定可）。
  読み取り（文書・版番号・通知・画面）は既定で開放です。`KOMA_SYNC_READ_TOKEN` を設定したときだけ読み取りにもトークンを要求します（既存利用を壊さないための任意制）。
  残留リスクとして、同一マシンの他プロセスは文書を読めます。
  待ち受けは既定でループバック（`127.0.0.1`）のみで、外部からの `Host` / `Origin` は拒否します
- セッションファイルには画像が data URL で入るため、**大きくなります**（20ページ規模では数十MB）
- サーバー側（CLI／MCP）の PNG 書き出しは、**実行環境の日本語フォントに依存します**。Linux コンテナでは `fonts-noto-cjk` 等を入れてください（ブラウザ表示の既定は OS の書体。Google Fonts の書体は、それを表示するとき＝選んだとき・描き文字を足したとき・その書体を使った作品を開いたとき〔起動時の復元を含む〕に読み込む）
- ヘッドレス Chromium を起動するため、初回のツール呼び出しに数秒かかります

## AI提供元への中継（CORS対策）

提供元によっては、ブラウザからの直接呼び出しを CORS で拒否します。実測で
**OpencodeZen** がこれに該当しました（`https://opencode.ai/zen/v1`・2026-09-09）。

`koma serve` で開いた場合、AI への通信はサーバー（`POST /api/ai`）が代わりに行います。
Node にはブラウザのような同一生成元制限がないため、CORS で拒否される提供元も使えます。
`file://` で開いた場合の挙動は従来どおり（直接呼び出し）で、単一ファイル配布は壊れません。

| 開き方 | AI への通信 | CORS を拒否する提供元 |
| :--- | :--- | :--- |
| `file://` でそのまま開く | ブラウザから直接 | 使えない |
| `koma serve` で開く | サーバーが中継 | **使える** |
| 配布サイト（静的ホスト） | **使えない（`NO_RELAY`）** | — |

配布サイト版（`/api/ai` の無い静的ホスト）では、AI 機能は機械可読エラー `NO_RELAY` で断ります。
**APIキーは一切送りません**（設定済みでも送らない）。中継の有無は起動時に判定し、
`ensureRelay()` 1か所に集約しています。AI の道具（ネーム列の上の欄・画像パレットの AI の欄・AI設定）も配布サイト版では出しません。

中継は踏み台にされないよう3つで塞いでいます。

1. 転送先は `tools/src/server.mjs` の `AI_HOSTS` にあるホストのみ（内部アドレスへは飛ばない）。`AI_HOSTS` は、画面の提供元の表と同じ core の表（`AI_DEFAULTS`・`AI_OTHER_PROVIDERS`）の接続先から作る
2. `https` のみ
3. `Origin` がこのサーバー自身のときだけ受け付ける（他サイトから使えない）

転送するヘッダも認証系に限定しており、利用者の Cookie は送りません。
提供元を増やすときは `src/core.mjs` の `AI_OTHER_PROVIDERS` に足してください（画面の選択肢と中継の許可先の両方に入ります）。


## dev.44 の変更（AIエージェント向け）

- `state {detail:true}` は `elements` と `pageLayers`、コマの固定状態も返す。画像本文は含まない。
- `state {format:"spec",withImages:true}` → `applySpec` で、ID・読み順・重なり順・直描き層・吹き出しの幾何を保持する。画像本文のない仕様は可搬なバックアップではない。
- 同じ作品を編集するときは `state {format:"spec"}` の軽量な仕様も使える。画像本文が省略された層は、ページ・コマ・層の安定IDで現在の画像を再利用する。参照できない画像や壊れた画像は `BAD_IMAGE` で作品全体の変更を拒否する。別の作品へ渡すときは `withImages:true` が必要。
- `applySpec` の処理中に人や別のAIが編集すると `TARGET_CHANGED` で拒否する。最新の状態を取り直して変更を組み直す。失敗した処理は、その間の編集とUndo/Redoを消さない。
- `pages {action:"liftLayer"|"returnLayer",panelId,layerId}` で画像/トーンをコマとページの間で移す。`reshapePanel {action:"lock",panelId,locked:true|false}` で固定状態を設定する。
- `aiStatus {action:"set",which:"image",copyFrom:"text"}` は対応する構成AIの提供元・キー・接続先をコピーする。モデルは別設定。コピー後の変更は独立。提供元/接続先変更でキーを明示しなければ旧キーを消去する。
- `export {what:"pdf",outPath:"comic.pdf"}`、CLIは `koma export --what pdf --out comic.pdf`。上限200ページ・総4,000万画素。編集用バックアップは作品JSONを使う。
- `export {what:"html",outPath:"moving.html"}`（CLIは `koma export --what html --out moving.html`）で、読む人がコマの枠を動かせる1つの HTML（動くコマ）を書き出す。絵はページに止まり、コマの外に隠れていた部分が見えてくる。吹き出しはコマに付いていく。`pages` で範囲を指定できる（既定は全部）。絵は画像として中に入れるので大きくなる。
- `export {what:"mp4",motion:<記録ファイルの中身>,outPath:…}`（CLIは `koma export --what mp4 --motion rec.komarec.json --out moves.mp4`）で、画面の「操作の録画」で作った記録（`.komarec.json`）から、コマの形を動かす様子の MP4（H.264・30fps・音声なし）を作る。記録は検査と照合（ページ・コマの一覧・判型）を通ったものだけ使う。`motion` を省くと画面で今持っている記録を使い、`export {what:"motion"}` でその記録を取り出せる。H.264 に変換できないブラウザ（Playwright 同梱の Chromium など）では `VIDEO_UNAVAILABLE`。- `export {what:"gif"|"webm",moving:"weak"|"normal"|"strong"|true,outPath:…}`（CLIは `koma export --what gif --moving normal --out moving.gif`）で、動くコマ（枠が曲がって、まっすぐに戻る）を記録する。コマ撮りの人形・動く素材は動いたまま。長さは動くものどれもの1周の倍数で3秒以上（12秒まで）なので、継ぎ目なくループする。今のページ。
- `export {what:"colorkit",panelId?,scale?:1|2,aspect?:"16:9",outPath:"kit.zip"}`（CLIは `koma export --what colorkit --panel p2 --aspect 16:9 --out kit.zip`）で、彩色の往復の一式（`line.png`＝画像・手描き・人形だけの絵、`shape.png`＝コマの形のマスク、`guide.json`＝札）を書き出す。塗った絵は `setPanel {colorKit:{guide, imagePath, blend?:"multiply", fit?}}`（CLIは `koma image --colorkit guide.json --file painted.png`）で同じコマの同じ位置に戻す。手順は `docs/workflow/recipes/coloring.md`。
- ポーズパック（名前・出典・ライセンス付きの Pose JSON の一覧。作品と一緒に保存）は `figure {action:"packs",op:"add",packPath:"poses.json"}`（CLIは `koma call figure --json '{"action":"packs","op":"add","packPath":"poses.json"}'`）で読み、`figure {action:"set",layerId,packPose:{packId,poseId}}` で人形に当てる。一覧は `op:"list"`、外すのは `op:"remove"`。見本は `docs/workflow/recipes/sample-pose-pack.json`（CC0）。
- ポーズのファイル（1ファイルに1ポーズ。Karada Pose の「ポーズを保存（JSON）」か Pose JSON）は `figure {action:"set",layerId,posePath:"pose.json"}`（`add` でも可）で人形の全身に当てる。カメラは保つ。64KiB まで。手順は `docs/workflow/recipes/poses.md` §6。
- Karada Pose の1,824ポーズは `figure {action:"poses",query:"スマッシュ"}` でさがし、返った `id` を `figure {action:"add",panelId,karadaPose:"lib/2987"}`（`set` でも可）に渡す。`figure {action:"poseFile",layerId}` は、いまのポーズを Karada Pose で開ける JSON で返す（読むだけ）。一覧は `studio.html` と同じフォルダの `karada-poses.js`。
- 2人が組んだポーズは `figure {action:"poses",library:"booca",query:"投げ"}` でさがし（`people:2`）、`figure {action:"add",panelId,boocaPose:id}` で2体を置く。今ある2体は `figure {action:"set",layerId,pairWith:相手の layerId}` で組にすると、からんだ腕や体の前後を奥行きで描く（`null` で外す）。一覧は `studio.html` と同じフォルダの `booca-poses.js`（CC BY 4.0）。
- 工程ごとの手順書（ワークフロー）は `docs/workflow/recipes/`：`agents.md`（AI に任せる全体の流れ：シナリオ → コマ割り → 台詞と演出意図 → 背景 → ポーズ → 彩色 → 書き出し）・`coloring.md`（彩色の往復）・`poses.md`（ポーズパック）・`backgrounds.md`（背景の素材）。載せた命令は `test/workflow-recipes.mjs` で書いたとおりに流して確かめている。
- `KOMA_SERVER` 指定時の接続失敗はエラー。別のローカル作品へ自動切替しない。`KOMA_SYNC_READ_TOKEN` を設定したらクライアントにも同じ環境変数を渡す。人間用URLは `?token=<write>&readToken=<read>`（serveの案内に表示）。
- MCPの `saveError` またはCLIの非ゼロ終了は、操作の結果を保存できていない可能性を示す。元操作を無条件に再実行せず、状態と接続・競合を確認して保存をやり直す。
- 試験用Pythonには `Pillow` と `pypdf` が必要。`KOMA_PDF_PYTHON` でPDF検証用のPythonを指定できる。製品の追加依存ではない。

