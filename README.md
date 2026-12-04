# 基板実装ビューア

KiCad 10 の `.kicad_pcb` を開き、表裏のプレビューと部品リストを使って実装位置と進捗を確認するローカル Web アプリです。

## 起動

Node.js 26 LTS を使います。開発・動作確認に使ったバージョンは [.node-version](.node-version) にあります。

```sh
npm ci
npm run build
npm start
```

ブラウザーで `http://127.0.0.1:4173` を開きます。初回の依存パッケージ取得後は、ビルド済みのアプリを `npm start` でオフライン起動できます。ポートが使用中なら、起動時に `PCB_PORT` で変更し、ターミナルに表示された URL を開いてください。

「基板を開く」から KiCad ファイルを選びます。基板上で部品の範囲内をクリックすると一覧の行が強調され、行を選ぶと対応する位置が表示されます。実装を終えた部品にチェックを入れると、表裏を合わせた `実装済み数 / 実装対象数（割合）` が更新されます。DNP 指定の部品は一覧に表示されます。集計の対象は DNP 以外のフットプリントです。

選択した部品はオレンジ、同じ型番の部品は薄いオレンジで表示します。基板プレビューの空白をクリックすると選択が解除されます。型番欄（MPN または Manufacturer Part Number）を比較し、双方の型番欄が空の場合は値とフットプリント名が一致する部品を強調します。基板プレビュー上の青緑の破線は実装済みを示します。

初期画面の「最近開いた基板」から、直近5件を開き直せます。前回読み込んだ PCB ファイルのコピーを、そのブラウザーのサイトデータに保存します。KiCad で更新した内容を表示するには「基板を開く」からファイルを選び直してください。履歴はアプリの URL ごとに保存され、サイトデータを消去すると消えます。

## 進捗の保存とバックアップ

進捗はファイル内容ごとに SQLite へ自動保存します。アプリを再起動したら、同じ内容の `.kicad_pcb` を選び直すと復元されます。進捗のキーはファイル内容から求めるため、名前だけの変更では記録を引き継ぎます。KiCad でファイルを保存し直して内容が変わった場合は、別の進捗として扱います。

DB の場所は起動時に表示します。既定値は次のとおりです。

| OS | 保存先 |
| --- | --- |
| macOS | `~/Library/Application Support/kicad-pcb-assembly-viewer/progress.sqlite` |
| Linux | `$XDG_DATA_HOME/kicad-pcb-assembly-viewer/progress.sqlite`。未設定時は `~/.local/share` 配下。 |
| Windows | `%LOCALAPPDATA%\kicad-pcb-assembly-viewer\progress.sqlite` |

`PCB_PROGRESS_DB` で保存先を指定できます。バックアップは保存先の親ディレクトリを用意してから、次のように取得します。上書き防止のため新しいファイル名を指定してください。

```sh
npm run backup -- ./progress-backup.sqlite
```

復元するにはアプリを終了し、起動時に表示された DB を別名に退避します。バックアップのコピーを元のパスに置いてアプリを起動し、対応する基板を開きます。別の保存先で事前に確かめる場合は、バックアップのコピーを `PCB_PROGRESS_DB` で指定して起動します。

## 対応範囲とテスト

- 外形と切り欠き、シルク、フットプリントの外形、標準的な丸・矩形・角丸・長円パッドを表示します。特殊なパッド形状や未対応の図形を検出したときは省略件数を表示します。
- 20 MiB、2,500 フットプリント、35,000 描画項目をそれぞれ上限とします。構文解析にも要素数と深さの上限があります。
- 基板ファイルの内容はブラウザー内で解析し、アプリは `127.0.0.1` で待ち受けます。SQLite に保存するのは基板と部品の識別子およびチェック状態です。

```sh
npm test
npx playwright install firefox
npm run build
npm run test:browser
```

ブラウザーテストではインストール済みの Google Chrome と Playwright の Firefox を使います。Chrome がない環境では `npx playwright install chromium` のあと `PCB_CHROMIUM_BUNDLED=1` を設定して同梱の Chromium を使えます。

[要件定義書](requirements.md) · [実装計画](implementation-plan.md) · [受け入れ確認](verification.md)
