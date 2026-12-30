# ポーズパック（手順書）

名前・出典・ライセンスを付けた人形のポーズ（Pose JSON）の一覧を、1つのファイル（ポーズパック）で Komacut に読み込み、人形の棚から選んで当てる手順です。
見本のパックは `docs/workflow/recipes/sample-pose-pack.json`（自作の6ポーズ・CC0）です。

BVH・VRMA（動きのファイル）からポーズを取り込む機能は、公開後に作ります。

## 1. ポーズパックの形

```json
{
  "format": "komacut-pose-pack", "version": 1,
  "title": "立ちポーズ集",
  "author": "作った人",
  "source": "https://example.com/poses",
  "license": "CC-BY-4.0",
  "credit": "ポーズ：作った人（CC BY 4.0）",
  "poses": [
    { "id": "lean-wall", "name": "壁にもたれる", "names": { "en": "Lean on wall" }, "tags": ["日常"],
      "pose": { "format": "komacut-pose", "version": 1, "bones": { "head": [0, 0.258819, 0, 0.965926] } } }
  ]
}
```

| 項目 | 中身 |
|---|---|
| `format`・`version` | `"komacut-pose-pack"`・`1`（必須） |
| `title` | パックの名前（必須・100文字まで）。棚の区切りの名前になる |
| `author` | 作った人（200文字まで） |
| `source` | 出典の URL（http か https だけ）。棚の見出しのリンクになる。開くだけで、読み込みには使わない |
| `license` | ライセンス（`CC0-1.0`・`CC-BY-4.0` など）。無いと、読み込むときに確かめてもらう（§3） |
| `credit` | 表示が要るときの文。無くて CC BY 系なら「名前 / 作者 / ライセンス」を案にする |
| `poses` | ポーズの一覧。`id`（英数字・`_`・`-` の40文字まで）・`name`（100文字まで）・`pose`（Pose JSON）が必須。`names`（言語ごとの名前。画面の言語があればそれを出す）・`tags` は省ける |

上限は 1作品あたり 5 パック・合計 300 ポーズ・1パック 512KiB です。パックは作品と一緒に保存されます（別の PC で開いても同じ棚になります）。

### 中の Pose JSON

- 骨は VRM 1.0 Humanoid の名前の17本（`hips`・`spine`・`chest`・`neck`・`head`・`leftUpperArm`・`leftLowerArm`・`leftHand`・右も同じ・`leftUpperLeg`・`leftLowerLeg`・`leftFoot`・右も同じ）。回転は T ポーズからの相対回転を、親の骨の座標で表すクォータニオン `[x, y, z, w]` です。
- 腰の位置のずれは `root.position`（メートル）。カメラ（`camera`）は書いても使いません。当てるときは人形のカメラのままです。
- 1つずつ検査して、**読めないポーズは飛ばします**（骨の名前が違う・回転が壊れている・`id` が重なっている など）。飛ばした数と、何番目か・理由を知らせます。長さが1でない回転や、指など人形に無い VRM の骨は、直して読みます。

### Komacut で作ったポーズを、パックにする

画面の「ポーズを編集」で付けたポーズは、`state {detail:true}` の各コマの `layers`（`kind:"figure"`）の `pose` で取り出せます。それを `poses` の `pose` に入れれば、そのままパックになります。

## 2. 公開されているポーズ集を使うとき

Komacut はポーズ集を URL から直接は読みません。利用者が手元に持ってきたファイルを読みます。読む前に、次を確かめてください。

- **ライセンス**：配っている所に書かれたライセンスを、パックの `license` に書きます。書かれていないものは、作った人に確かめるまで使わないのが安全です。
- **表示の義務**：CC BY 系など、作品に名前などを書く義務があるものは、`credit` に表示の文を書きます。Komacut は棚の見出しにその文を「クレジットに足す文の案」として出します。クレジットの欄には自動では書き込みません（§4）。
- **使い方の制限**：営利に使えない（NC）・改変できない（ND）などの条件があるものは、作品の使い方に合うかを確かめます。Komacut はこの条件を読み取りません。
- **出典**：配っている所の URL を `source` に書くと、棚の見出しからいつでも開けます。

## 3. 読み込む

### 画面

1. コマの人形を選び、人形のパレットの「ポーズの棚」の下にある「ポーズパックを読む」を押して、パックの JSON ファイルを選びます。
2. 「日常」「戦う」の下に、パックの名前の区切りができます。区切りを押すと、棚にそのパックのポーズが並びます。
3. 区切りの見出しに、出典（`source` があればリンク）・ライセンス・クレジットに足す文の案が出ます。

- `license` の無いパックは、まず「ライセンスが書かれていません」と知らせて読みません。ボタンが「確かめて読む」に変わるので、出典を確かめて、使ってよいときに押すと読みます。やめるときは、棚のほかの区切り（「日常」など）を押します。
- 512KiB を超えるファイルは、読む前に断ります。
- 要らなくなったパックは、区切りを選んで「このパックを外す」で外します。外しても、もう当てた人形のポーズは変わりません。

### AI（MCP）・CLI

ファイルのパスで渡すと、中身を会話に載せずに済みます。

```text
figure {action:"packs", op:"add", packPath:"poses.json"}
        → packId と、ポーズの一覧（poseId・name）が返る。読めないポーズがあれば skipped にその数
figure {action:"packs"}                               … 一覧（op を省くと list）
figure {action:"packs", op:"remove", packId:"pk1"}    … 外す
```

```sh
koma call figure --json '{"action":"packs","op":"add","packPath":"poses.json"}'
```

- `license` の無いパックは `POSE_PACK_NO_LICENSE` で断ります。利用者に出典を確かめてもらい、使ってよいときに `licenseChecked:true` を足して読みます。
- 中身を直接渡すときは `pack`（オブジェクトか JSON の文字）を使います。

## 4. 人形に当てる

- **画面**：パックの区切りを選んで棚のポーズを押すと、選んでいる人形に当たります。「ポーズを編集」の棚にも、棚のポーズのあとにパックのポーズが並びます。
- **AI（MCP）**：

```text
figure {action:"set", layerId:"l16", packPose:{packId:"pk1", poseId:"wave"}}
figure {action:"add", panelId:"p2", packPose:{packId:"pk1", poseId:"bow"}}   … 置くときに当てる
```

- 当てると、骨と腰の位置がそのポーズの値になります（パックに無い骨は回転なし）。棚のポーズの名前（`preset`）は `custom` になります。カメラ・人形・大きさ・位置・漫符・持ち物は今のままです。
- 表示の義務があるパックのポーズを当てると、返り値の `credit` にクレジットに足す文の案が入ります。作品のクレジットに書くときは、`setPage {credit:"@作者　ポーズ：…"}` か、画面のクレジットの欄で書きます。

## 5. 断られるとき

| コード | わけ | どうするか |
|---|---|---|
| `BAD_POSE_PACK` | 形が違う（`format`・`version`・`title`・`poses` が無い、`source` が http(s) でない、JSON として読めない）・読めるポーズが1つも無い | §1 の形に直す。見本のパックと見比べる |
| `POSE_PACK_TOO_LARGE` | 1パックが 512KiB を超える | パックを分ける |
| `POSE_PACK_LIMIT` | 1作品 5 パック・合計 300 ポーズを超える | 使わないパックを外す |
| `POSE_PACK_NO_LICENSE` | `license` が無い | 出典を確かめ、使ってよいときは `licenseChecked:true`（画面は「確かめて読む」） |
| `POSE_PACK_NOT_FOUND`・`POSE_NOT_FOUND` | `packId`・`poseId` が無い | `figure {action:"packs"}` で確かめる |
| `FILE_NOT_FOUND` | `packPath` のファイルが無い | パスを確かめる（相対パスは、MCP・CLI を動かしている場所から） |

## 6. ほかの道具で作ったポーズを、1つだけ当てる

ポーズパックを作らずに、1ポーズのファイルを人形に直接当てられます。読めるのは次の2つです。

| 形 | 作り方 |
|---|---|
| Karada Pose のポーズ（`format:"pose-frame/1"`） | [Karada Pose](https://hanageruge.github.io/karada-pose/) でポーズを選ぶか作り、「保存」の「ポーズを保存（JSON）」を押す |
| Komacut の Pose JSON（`format:"komacut-pose"`） | §1 の `pose` の中身を1つのファイルにする |

Karada Pose は、はなげるげさんが公開している無料の3Dポーズ人形です。コードとポーズは CC0 1.0 で、クレジットの表示は要りません（2026-12-30 に確かめました）。

- **画面**：コマの人形を選び、「ポーズの棚」の下の「ポーズファイルを当てる」を押して、ファイルを選びます。
- **AI（MCP）・CLI**：`figure {action:"set", layerId:"l16", posePath:"pose.json"}`。`add` でも使えます。中身を `pose` にそのまま渡すこともできます。

当てると全身のポーズが入れ替わります。カメラ・人形・大きさ・持ち物は今のままです。当てたポーズは、ふつうのポーズと同じように「ポーズを編集」で直せます。

Karada Pose から移らないもの：

- 指の曲がり・つま先・肩のすくめ（Komacut の人形に、動かす所がありません）
- 床からの高さ。体の大きさが違うので、いちばん低い所を床に置きます。跳んでいるポーズは、当てたあとで人形を上へ動かしてください
- 体型と、見ている角度

断られるときのコードは、`BAD_POSE_FILE`（形が違う・壊れている）と `POSE_FILE_TOO_LARGE`（64KiB を超える）です。

## 7. Karada Pose のポーズを、名前でさがして当てる

Karada Pose の1,824ポーズは、一覧の写し（`karada-poses.js`）が Komacut に付いているので、ファイルを保存しなくても使えます。

- **画面**：コマの人形を選び、「ポーズの棚」の下の「Karada Pose からさがす」を押します。言葉か分類でさがし、見本を押すと当たります。「見本と同じ向きにする」を外すと、カメラは今のままです。
- **AI（MCP）・CLI**：`figure {action:"poses", query:"スマッシュ"}` が `id`・名前・見本の向き（`yaw`）を返します。`figure {action:"add", panelId:"p1", karadaPose:"lib/2987"}` で置き、`figure {action:"set", layerId:"l16", karadaPose:"lib/2987"}` で今の人形に当てます。`add` は見本の向きで置き、`set` はカメラを保ちます（`karadaView` で選べます）。

言葉は日本語か英語で、空白で区切るとすべて含むものだけが残ります。見つからないときは、短い言葉に変えてください（「ジャンプして打つ」より「スマッシュ」）。移らないものは §6 と同じです。ラケットなどの道具は付きません。

**ファイルを落とす**：保存したポーズのファイルをコマへドラッグすると、そのポーズの人形が置かれます。人形の上に落とすと、その人形に当たります。

**Karada Pose に戻す**：「Karada Pose 用に保存」（命令は `figure {action:"poseFile", layerId:"l16"}` の `poseFile`）で、Karada Pose の「保存したポーズを開く」で読めるファイルになります。Karada Pose は、開いたときに関節の範囲に合わせて姿勢を少し直すことがあります。

`karada-poses.js` が `studio.html` と同じフォルダに無いと、`POSE_LIBRARY_NOT_FOUND` になります。
