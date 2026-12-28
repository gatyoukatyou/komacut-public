# 彩色の往復（手順書）

Komacut で描いた線画（画像・手描き・人形）を書き出し、ほかの彩色のツールや画像AIで塗ってから、同じコマの同じ位置に戻す手順です。
AI に任せるときの全体の流れ（シナリオから書き出しまで）は `agents.md` にあります。

## 1. 出すもの

「彩色用に書き出す」（API は `export {what:"colorkit"}`）で、次の3つが入った ZIP ができます。

| ファイル | 中身 |
|---|---|
| `line.png` | 塗る絵。コマの中の画像・手描き・人形（漫符・持ち物を含む）だけを描く |
| `shape.png` | コマの形のマスク。コマの中が白、外が黒。ページ1枚のときは全部のコマ |
| `guide.json` | 札。戻すときに使う（下の §5） |

`line.png` に入らないもの：トーン・効果線、吹き出し・文字、コマの枠線、見出し・クレジット・ノンブル・ページの地。これらは戻したあと、Komacut がいまの設定どおりに描きます。
ページの層にあるもの（コマから引き上げた画像・紙面に描いた絵）も入りません。塗った絵はコマごとに戻すからです（コマをまたぐ絵の往復は公開後）。

選べること：

- **範囲**：このコマ（コマ1つ）か、このページ（ページ1枚。全部のコマ）。
- **大きさ**：等倍か2倍。
- **縦横比**：そのままか、1:1・3:2・2:3・4:3・3:4・16:9・9:16。画像AIは決まった縦横比で絵を返すことが多いので、それに合わせると、絵のまわりを白で埋めてその比にそろえます（`shape.png` では黒）。

## 2. 塗る

- `line.png` を彩色のツールで開いて塗るか、画像AIに渡して塗らせます。`shape.png` は、コマの外を塗らないためのマスクとして使えます。
- 返ってくる絵の**大きさは変わってもかまいません**。縦横比が同じ（1% 以内）なら、ずれずに戻ります。
- 縦横比が変わった絵も戻せます（§3 の「収め方」）。

## 3. 戻す

「塗った絵を戻す」で、`guide.json` と塗った絵（PNG・JPEG・WebP）を**一緒に**選びます。札のページを開いていなければ、そのページを開いてから戻します。

- **入る場所**：そのコマの画像・人形の層のいちばん上に、新しい層として入ります。トーン（絵の上に重ねたもの）と吹き出しより下です。元の層は消しません（戻した層を消せば元どおり）。
- **何度戻しても**、前に戻した層と入れ替えます（層は増えません）。1回の操作で undo 1段です。
- **重ね方**
  - そのまま重ねる（既定）：線も含めて塗り上がった絵を、そのまま上に置きます。
  - 線を残して重ねる（乗算）：元の線画の黒い線が、塗った絵の上に透けて残ります。白い所には塗りの色が出ます。PNG・PDF・動くコマの HTML・動くコマの GIF で画面と同じ見え方になることを、試験（`tools/test/colorkit.mjs`）で確かめています。ZIP・GIF・WebM・MP4 は、PNG か動くコマの GIF と同じ描き方を使います。SVG の書き出しはコマの形だけで絵を含まないので、重ね方は関係しません。見え方の例は `docs/workflow/evidence/w1-compare.png`（左から、戻す前・乗算・そのまま）。
- **収め方**（縦横比が書き出したものと違うとき）
  - 全体を収める（既定）：絵を切らずに枠に収めます。足りない所は元の絵が見えます。
  - 枠いっぱいに切り抜く：枠を埋めるように広げ、はみ出した所を切ります。
  - どちらのときも、縦横比が違ったことを知らせます（API は `warnings` の `ASPECT_MISMATCH`）。
- 書き出したあとにコマの形が変わっていたら、今のコマの位置に合わせて入れ、そのことを知らせます（`COLORKIT_SHAPE_CHANGED`）。

## 4. AI に任せるとき（MCP・CLI）

AI が MCP でつなぐときの順番の例です。画像は data URL で会話に載せず、ファイルのパスで渡します。

```text
1. export   {what:"colorkit", panelId:"p2", aspect:"1:1", outPath:"kit.zip"}
            → 返り値の guide を覚えておく（kit.zip の中の guide.json と同じ）
2. kit.zip の line.png を、彩色のツール・画像AIに渡して塗る → painted.png
3. setPanel {colorKit:{guide:<1の guide>, imagePath:"painted.png", blend:"multiply"}}
            → panelId を省くと、guide のコマ全部に戻す
4. export   {what:"png", outPath:"page.png"} で仕上がりを確かめる
```

CLI でも同じことができます。

```sh
koma export --what colorkit --panel p2 --aspect 1:1 --out kit.zip
# kit.zip を展開し、line.png を塗って painted.png にする
koma image --colorkit guide.json --file painted.png --blend multiply
```

- `export` の引数：`panelId`（省くとページ1枚）・`scale`（1 か 2）・`aspect`（上の7つか null）。`pages` で別のページも選べます（1ページだけ）。
- `setPanel` の `colorKit`：`guide`（札。オブジェクトか JSON の文字列。MCP の `imagePath` と一緒なら guide.json のパスでもよい）、塗った絵は `imagePath`（MCP）・`imageDataUrl`・`assetId`（素材ストックのid）のどれか1つ、`blend`（`normal`・`multiply`）、`fit`（`contain`・`cover`）。`colorKit` は `panelId` とだけ一緒に渡せます。
- 戻した層は `state {detail:true}` の各コマの `layers` で `colorKit:true` の印が付きます。重ね方は `blend:"multiply"` です。重ね方はあとから `setPanel {layerAction:"update", layerId, layer:{blend:"normal"}}` で変えられます。

## 5. guide.json（札）

| 項目 | 中身 |
|---|---|
| `format`・`version` | `"komacut-colorkit"`・`1` |
| `appVersion` | 書き出したアプリの版 |
| `pageId`・`page` | ページの id と、何ページ目か（1始まり） |
| `size` | 判型の大きさ（px） |
| `scale`・`aspect` | 書き出した倍率と縦横比（そのままなら null） |
| `image` | 書き出した画像の大きさ（px） |
| `content` | 画像の中で絵の入っている範囲（px）。縦横比をそろえたときは、まわりの白を除いた所 |
| `box` | 書き出したページの範囲（ページの座標・px）。コマ1つならコマの外接矩形を画素にそろえたもの |
| `panels` | コマの一覧。`id`・`box`（外接矩形）・`poly`（形。変わったかを見るため） |

作品そのものの id は作品データに無いので、操作の録画の記録と同じく、ページの id・コマの id・判型で照合します。

## 6. 断られるとき

| コード | わけ | どうするか |
|---|---|---|
| `BAD_COLOR_KIT` | 札の形が違う・塗った絵の渡し方が1つでない・ほかの項目と一緒に渡した・重ね方や収め方の値が違う | 彩色用に書き出した guide.json をそのまま渡す |
| `COLORKIT_NO_PAGE` | 札のページが今の作品に無い | 同じ作品で書き出した札を使う |
| `COLORKIT_OTHER_PAGE` | 札のページを開いていない（API だけ。画面は自動で開く） | `pages {action:"goto", index:N}` で開いてから戻す |
| `COLORKIT_SIZE_MISMATCH` | 判型が書き出したときと違う | 書き出したときの判型に戻す |
| `COLORKIT_PANEL_NOT_FOUND` | 札のコマが消えている | 残っているコマは `panelId` で1つずつ戻す |
| `COLORKIT_PANEL_NOT_IN_GUIDE` | `panelId` のコマが札に無い | `panelId` を省くか、札のコマを指定する |
| `TOO_MANY_LAYERS` | 画像の層がいっぱい（入れ替えのときは断らない） | 画像の層を減らす |
| `IMAGE_TOO_LARGE` | 塗った絵の容量・幅か高さ・画素数が上限を超える（画像を取り込むときの共通の上限） | 縮小するか圧縮してから戻す |
| `IMAGE_DECODE_FAILED`・`BAD_FORMAT` | 画像でない・壊れている（拡張子を変えただけのファイルも断る）。`BAD_FORMAT` はパスで渡したファイルの拡張子が PNG・JPEG・GIF・WebP でない | PNG・JPEG・WebP で保存し直す |
