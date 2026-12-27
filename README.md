# 食事記録（Mealog）

今日あとどれだけ食べられるかが一目で分かる、自分用の食事記録 PWA です。

- 公開されるのはアプリだけです。食事の記録・枠・食品リストは非公開の Cmd に置き、ここには置きません
- Cmd は GitHub の Fine-grained personal access token で読み書きします。トークンはその端末の中にだけ保存します
- ビルドはありません。`index.html`・`style.css`・`js/` をそのまま公開します

## Cmd 側のファイル

| ファイル | 中身 |
|---|---|
| `Data/shokuji.json` | 正のデータ。枠（`rules`）、枠を変えた記録（`rulesHistory`）、日ごとの食事（`days`） |
| `Data/shokuji-foods.json` | 食品リスト |
| `Data/shokuji-sync.json` | 食事ログを最後に書いたときの行。手で直さない |
| `Notes/食事ログ.md` | 読むための表。保存のたびに、表と「目安」の行だけを作り直す（ほかの文章は残す） |

保存は、上のファイルを1つのコミットにまとめます。ほかの更新と重なったら、読み直して当て直します。

### 1日分の形

```json
"2026-01-05": {
  "meals": [
    { "id": "m-1", "slot": "朝", "name": "ご飯", "amount": 200, "unit": "g",
      "kcal": 312, "protein": 5, "fat": 0.6, "carbs": 74.2,
      "heavy": false, "estimated": true, "memo": "", "foodId": "food-1" }
  ]
}
```

- `slot`：朝・昼・間食・夜・夜食（分からなければ空）。`id` は重ならなければ何でもよい
- `status`：`予定`・`未記録`・`なし`。書かなければ食べた分。この3つは合計に入れない
- 分からない数字は `null`。`estimated: true` は推定
- `base`（なくてよい）：内訳が分からない分の合計。`{ "kcal", "protein", "estimated", "planned", "note" }`。食事ごとの数字はこれに足す

### 枠を変える

`rules` を書きかえ、同じ中身を `rulesHistory` の最後に `{ "date", "change", "reason", "rules" }` で足します。`kcal`・`protein`・`fat`・`carbs` は、数（`260`）か幅（`[130, 150]`。片方だけなら `[110, null]`）です。履歴を忘れたときは、次の保存でアプリが「理由の記入なし」として足します。

### 食事ログ.md に直接書き足したとき

前にアプリが書いた行とくらべて、増えた分だけを JSON に取り込みます（Ray の書き足しに対応）。

## 出典・ライセンス

- 食品成分表：日本食品標準成分表（八訂）増補2023年（文部科学省）から引用。2026-03-27 更新の第2章データを `tools/build-seibun.py` で JSON にしたもの
- バーコードの商品：[Open Food Facts](https://world.openfoodfacts.org)（Open Database License）
- 文字：Zen Kaku Gothic New・Roboto Mono（SIL Open Font License）。数字は CP Mono（CPMono_v07）が端末にあればそれを使う
- アイコン：Lucide（ISC）。バーコードの読み取り：ZXing（Apache License 2.0）

## 見た目

[筋トレメモ](https://github.com/keigo29/kintore-memo) と同じ決まりです。白黒が土台、角はほぼ四角、カードの四すみにかぎ括弧、黒い面にツヤ。色はたんぱく質・脂質・炭水化物と注意だけに使い、`style.css` の先頭の変数にまとめています。

## 確かめ方

```bash
node --test test/core.test.mjs
```

```bash
node test/e2e.mjs
```

2つ目は Playwright が要ります。GitHub は真似たものを使うので、本物の Cmd には触りません。

## 公開

Settings → Pages → Source を「GitHub Actions」にします。`main` に入ると公開されます。
