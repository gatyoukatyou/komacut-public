# 制作モード：自分で作る / AIと作る

実装開始点: main `210f24fb26f5678384fe140172c2763e7f6e364c`（PR #28 統合後）。

## 操作

左上の切替でメニューを変更します。初回は「自分で作る」、次回からは同じブラウザでの前回の選択を復元します。既存の入口設定 `koma-ui.entry` も引き継ぎます。

| メニュー | 自分で作る | AIと作る |
|---|---|---|
| テンプレート・コマ調整 | 表示 | 表示 |
| 画像取込・ストック・文字・背景・レイヤー | 表示 | 表示 |
| 保存・書き出し | 表示 | 表示 |
| AI構成・コマ作画・描き直し・素材生成・画風・AI設定 | 非表示 | 表示 |

切替は作品の編集ではありません。作品・選択・入力中の指示・undoを保持し、生成中の処理も止めません。生成の状態表示はヘッダーに残ります。長い補足説明は従来の「？」から開けます。

## 画面比較

Linux Chromium、1440×1000、日本語。検証環境に日本語フォントを追加しています（実機の書体と完全同一ではありません）。

### 自分で作る

![手動モード](evidence/creation-mode/manual.png)

### AIと作る

![AIモード](evidence/creation-mode/ai.png)

## 操作層

GUIと同じ切替を既存の `project` から実行できます。動詞は20個のままです。

```js
await KomaAPI.call('project', {action:'ui', mode:'ai'});
await KomaAPI.call('project', {action:'ui'}); // {ok:true, mode:'ai'}
```

`mode` は `hand` / `ai`。不正値は `BAD_MODE` で拒否し、状態を変えません。読み取り・切替は作品の保存や同期を起動しません。CLI/MCPの設定先は、その操作先ブラウザです。作業ファイルや他画面への同期対象には含めません。手動モードは表示設定であり、APIのAI機能を禁止するものではありません。

## 検証

Node v24.19.0 / Chromium 153.0.8010.0 / Pillow 12.3.0。全54試験ファイルを実行し、終了コード0、失敗・スキップ出力なし。`make-evidence.mjs` は試験ではないため除外。

新規 `work-mode.mjs` は24項目。実クリックによる表示切替、指示の保持、作品・選択・undo・保存本文の不変、再読込、言語切替、非表示になったAI設定からのフォーカス移動、生成中表示、APIの不正値を確認。MCP smokeにも切替と取得の検査を追加しました。

| 試験 | 終了コード |
|---|---|
| app-version.mjs | 0 |
| asset-options.mjs | 0 |
| author-independent.mjs | 0 |
| balloon-validation.mjs | 0 |
| batch-generate.mjs | 0 |
| cli-close.mjs | 0 |
| clip.mjs | 0 |
| cutout.mjs | 0 |
| empty-region.mjs | 0 |
| export-docs.mjs | 0 |
| fonts.mjs | 0 |
| gif-dimensions.mjs | 0 |
| gif-large.mjs | 0 |
| gif-palette-limits.mjs | 0 |
| grid-limits.mjs | 0 |
| guides.mjs | 0 |
| html-injection.mjs | 0 |
| i18n.mjs | 0 |
| icon-mode.mjs | 0 |
| image-gen-guard.mjs | 0 |
| inspector-ux.mjs | 0 |
| issue54-fixes1.mjs | 0 |
| issue67-round1.mjs | 0 |
| issue67-round2.mjs | 0 |
| issue67-round3a.mjs | 0 |
| issue67-round3b.mjs | 0 |
| layer-remove.mjs | 0 |
| layers-order.mjs | 0 |
| layers.mjs | 0 |
| layout-json.mjs | 0 |
| layout-png.mjs | 0 |
| layout.mjs | 0 |
| mobile-layout.mjs | 0 |
| numeric-controls.mjs | 0 |
| page-title.mjs | 0 |
| paint-tools.mjs | 0 |
| paint.mjs | 0 |
| panel-layer-bugs.mjs | 0 |
| panel-transform.mjs | 0 |
| persistence.mjs | 0 |
| phase-c.mjs | 0 |
| relay-charset.mjs | 0 |
| resolution.mjs | 0 |
| smoke.mjs | 0 |
| stock-window.mjs | 0 |
| sync-auth.mjs | 0 |
| sync.mjs | 0 |
| title-author.mjs | 0 |
| tone.mjs | 0 |
| touch-ipad.mjs | 0 |
| ui.mjs | 0 |
| validate-spec.mjs | 0 |
| work-mode.mjs | 0 |
| xss-conflict.mjs | 0 |

既存試験の変更は、AI関連試験の開始時にAIモードを明示、日本語文言を期待する試験にlocaleを明示、改称した見出しの期待値更新、倍率の丸め前の実値比較です。倍率の許容差は緩めていません。

`node tools/build.mjs` の再実行で生成物の差分なし。検証用Chromium・フォントは環境にのみ追加し、製品の依存には加えていません。

## 残る確認

Windows / macOS実機の操作感は未確認です。既知課題H-1等の修正は含みません。この変更はGino自身の実装・自己検証であり、独立した第三者レビューの代用にはしません。
