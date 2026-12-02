# Phase 0 パフォーマンス計測

Issue #244 の計測基盤です。性能改善は含みません。親 Issue #243 のベースラインは、この文書と `docs/perf/results/` を参照します。

## 構成

| 場所 | 役割 |
| --- | --- |
| `src/perf/datasetSpec.ts` | S / M / L と XL の件数、検証 |
| `src/perf/generateSyntheticDataset.ts` | 固定シードの合成データ |
| `src/perf/summarizeSamples.ts` | 中央値、最小、最大、不偏標準偏差。20 試行以上のときだけ p95 |
| `src/perf/probe.ts` | 本番経路に足す任意の計測。フラグが無いときは処理結果を変えない |
| `perf/baseline.spec.ts` | 専用ブラウザコンテキストでの計測 |
| `playwright.perf.config.ts` | 通常の E2E とは別の Playwright 設定 |
| `docs/perf/results/` | 機械可読な計測結果 |

合成データの生成処理は、通常のアプリケーション起動には入っていません。計測用 Playwright が本番ビルドを開いたあと、そのコンテキストの IndexedDB にだけ投入します。

## 実行

```bash
npm run perf:baseline
```

Phase 1 を再計測するときは、Phase 0 の `docs/perf/results` を上書きしないよう出力先を指定します。

```bash
PERF_RESULTS_DIR=docs/perf/results/phase1 npm run perf:baseline
```

```powershell
$env:PERF_RESULTS_DIR = "docs/perf/results/phase1"
npm run perf:baseline
Remove-Item Env:PERF_RESULTS_DIR
```

これは `npm run build` のあと、`vite preview`（port 4179）に対して `playwright.perf.config.ts` を実行します。`npm run test:e2e` には含まれません。結果の出力先は `PERF_RESULTS_DIR` で変えられます。未指定時は `docs/perf/results` です。`writeResult` は同じファイル名を上書きし、`measuredSourceCommit` がある結果は `archiveLegacyResult` で退避しません。JSON の `purpose` は計測スクリプトの既存ラベル `phase-0-baseline` のままです。

## データセット

seed は `244001`。日時は `2020-01-01T00:00:00.000Z` からの決定的なオフセットです。ID は `perf-c-*`、`perf-q-*`、`perf-log-*`、`perf-ctx-*` です。

関係数は、半分（切り捨て）を無向の `relatedIds`（両端に保存）、残りを有向の `prerequisiteIds` として数えます。

| 規模 | 概念 | ログ | 問題 | 文脈 | 関係 | 添付 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| S | 100 | 1,000 | 200 | 20 | 100 | 0 |
| M | 1,000 | 10,000 | 2,000 | 100 | 1,000 | 0 |
| L | 5,000 | 50,000 | 10,000 | 300 | 5,000 | 0 |
| XL | `createXlSpec` で L の任意の次元を上書き | | | | | |

添付容量が 0 より大きいときは、文脈カード 1 件に学習資料メタデータと Blob を 1 つ作ります。先頭 64 バイトだけがシード由来で、残りは 0 です。

## 指標

時間の単位はミリ秒です。完了待ちに固定の sleep は使っていません。

| 指標 | 開始 | 終了 |
| --- | --- | --- |
| 起動 | navigation の `startTime` | 「概念を追加」が有効になり、概念・クイズ問題・学習ログの読み取りがそれぞれ 1 回以上記録され、最新の学習ログ読み取り以降に BKT・クイズ統計・混同ペアが各 1 回以上完了した時点。その時点のプローブ件数だけを集計し、それより後の試料は含めない。ログ読み取り前に打ち切った `modelCalls` 0 は完了にしない。DOM が変わらなくても requestAnimationFrame で確認する |
| 画面遷移 | クリック直前の `performance.now()` | 遷移先の見出しが表示された時点 |
| 概念の登録・編集 | 「保存」クリック | 編集ダイアログが閉じた時点 |
| 概念の削除 | 確認ダイアログの「削除」クリック | 対象タイトルが一覧から消えた時点 |
| 検索 | 検索語を入力した時点 | 対象タイトルが表示された時点。製品の 200ms デバウンスを含む |
| IndexedDB | `getAllConcepts` / `getQuizQuestions` / `getQuizAttemptLogs` の開始 | それぞれの return |
| 学習モデル | BKT mastery map、クイズ統計、混同ペアの既存関数の開始 | それぞれの return |
| DOM | 起動完了時点の要素数 | |
| Long Task | navigation の `startTime` 以上、起動完了時刻未満に開始した `longtask` | |
| メモリ | `performance.measureUserAgentSpecificMemory` | 使えない場合は未計測 |
| React 描画 | 通常の本番ビルドでは未計測 | Profiler 用ビルドの数値とは混ぜない |
| バンドル | `dist/index.html` が参照する JS を初期チャンク、その他の JS を遅延チャンク | |

## コールドとウォーム

- コールド: 新しいブラウザコンテキストに合成データを入れたあと、HTTP キャッシュ、Cache Storage、Service Worker 登録を消してから読み込む。IndexedDB の合成データは残す。
- ウォーム: その直後の `reload`。HTTP キャッシュと IndexedDB は保持する。Service Worker がこの再読み込みを制御するとは限らない。
- ウォームアップ試行は、上の手順を 1 回実行して破棄する。S の集計試行は 5、M は 3。L は実行できた場合 1 試行。
- p95 は 20 試行未満では記録しない。
- CRUD は各試行のあと、追加した概念を削除し、概念・クイズ問題・文脈カードを合成データで put し直してから reload する。概念削除は隣接関係と参照先問題も書き換えるため、削除した概念だけを戻しても次の試行と同じ状態にはならない。
- データ生成と IndexedDB 投入の時間は、起動・操作の時間に含めない。

## 安全性

計測は Playwright の新しいブラウザコンテキストだけで行います。開発中の通常プロファイルや、利用中の IndexedDB は開きません。Private Sync への接続処理は計測手順に入れていません。コンテキストは計測のたびに閉じます。

## 比較方法

後続 Phase では、同じ seed、同じ規模、同じ `schemaVersion: 1` の結果 JSON を残し、指標ごとの `median` を比べます。`trials` の個々の値も残しているので、分布ごと比較できます。本番ビルドの結果と、React Profiler 用ビルドの結果は別フィールドのまま比較しません。メモリ API 以外の値をメモリの代替にしないでください。

試行数が少ない指標は、差がばらつきの範囲内なら改善とは判断しません。XL は回帰判定に使いません。

## 解釈上の注意

- 画面遷移時間には、Playwright がクリックを届ける時間と、見出し出現までの描画が含まれる。
- 検索時間には 200ms のデバウンスが含まれる。
- IndexedDB の duration は呼び出し時間の合計である。並行して読むと、壁時計時間より長くなる。
- IndexedDB と学習モデルの時間は、プローブの記録処理をわずかに含む。プローブが無いときは `performance.now()` を呼ばず、処理内容と計算式は変えていない。
- Long Task は navigation の `startTime` 以上、起動完了時刻未満に開始したものだけを数える。完了より後に始まったタスクは含めない。
- 起動時の学習モデル時間は、概念画面の BKT・統計・混同までである。Data Lab を開いたときの追加計算は画面遷移時間の側に現れる。
- 合成データの分布は実利用の分布と同じではない。

`docs/perf/results/superseded/` にある JSON は、試行間の復元が不十分だった計測か、それ以前の記録である。前後比較には使わない。有効なベースラインは `docs/perf/results/` 直下で、`measuredSourceCommit` を持つファイルだけである。

## 結果

2026-11-25 に、commit `2f28abd011128bed8c9de57de7ae46009fd18c4f`（tree `e758dee7c5d55e0b690799ef1c79df4cc0c44f2b`）を同じ端末で計測した。結果 JSON の `measuredSourceCommit` と `measuredSourceTree` はこの値で、`contentMatchesHead` は true である。計測対象パスの `git diff HEAD` と未追跡ファイルは空だった。`git status` は `vite.config.js` を表示したが、内容差分ではないため計測は拒否していない。結果を記録する commit はこれより後なので、`resultsCommit` は null のままである。

前回の `79741cf` から変えた計測方法は、Long Task の未通知分を `takeRecords()` で一度だけ足すことだけである。起動、画面遷移、検索、CRUD の集め方は同じなので、それらの差はこのセッションのばらつきである。比較に使う値は今回の JSON である。

画面遷移、検索、CRUD は、各操作の前に合成データとの一致を確認し、操作のあと全ストアを入れ直してから reload している。S は操作 3 試行、M も 3 試行。これらの中央値を後続 Phase の比較に使う。

単位はミリ秒。S は起動の集計 5 試行、M は 3 試行、L は 1 試行。p95 は試行数が 20 未満なので記録していない。生の試行値は `docs/perf/results/` にある。

| 指標 | S | M | L |
| --- | ---: | ---: | ---: |
| 起動コールド | 374 | 938 | 2,196 |
| 起動ウォーム | 322 | 746 | 2,201 |
| 起動中の IndexedDB 読み取り時間の合計 | 317 | 3,031 | 8,035 |
| 起動中の IndexedDB 読み取り回数 | 4 | 5 | 5 |
| 起動中の学習モデル時間の合計 | 5 | 28 | 116 |
| 概念画面へ戻る | 931 | 2,881 | 未計測 |
| Data Lab を開く | 1,158 | 952 | 未計測 |
| 検索 | 440 | 389 | 未計測 |
| 概念の登録 | 816 | 1,131 | 未計測 |
| 概念の編集 | 790 | 1,174 | 未計測 |
| 概念の削除 | 884 | 1,640 | 未計測 |
| 起動完了時の DOM 要素数 | 1,198 | 1,201 | 1,201 |
| Long Task 回数（コールド起動） | 0 | 6 | 14 |
| Long Task 時間の合計 | 0 | 456 | 1,468 |

起動完了時点までに終わった読み取りのレコード数合計は、S 2,300、M 25,000、L 125,000 である。M と L は概念 1 回分、問題 2 回分、ログ 2 回分の件数和と一致する。S は準備完了より後に終わった読み取りを集計から外すため、中央値では 1 回分少ない。IndexedDB の時間は呼び出し時間の合計であり、並行する読み取りがあると壁時計時間より長くなる。

初期チャンクは `dist/index.html` が読む `assets/index-*.js` で 1,917,117 バイト。遅延チャンクは概念グラフ、スキルツリー、workbox-window の合計 216,392 バイト。

メモリは `performance.measureUserAgentSpecificMemory` が存在せず未計測。React の描画時間は本番ビルドのため未計測。XL はこの実行では未実施。L の画面遷移、検索、CRUD は 1 試行の起動計測に絞ったため未計測。

この表の値は、この端末の 1 回の計測セッションの中央値である。合格閾値ではない。

## Phase 1（#245）

2026-11-25 の Phase 0 結果は Intel Core i5-1334U、2026-11-28 の再計測は AMD Ryzen 7 7435HS である。CPU が違うため、`docs/perf/results/` 直下の数値と今回の Phase 1 を壁時計時間で比べない。学習モデル回数も、当時の終了条件はログ読み取り後の計算完了を待たず、`modelCalls` が 0 の試行が混ざっていた。あの表の起動時間と学習モデル回数は比較不能とする。

2026-11-28 に、同じ終了条件で旧実装と Phase 1 をこの Ryzen 端末で測り直した。seed は `244001`。ブラウザは Chromium 151.0.7922.34。S は起動 5 試行、M は 3 試行、L は 1 試行。p95 は記録していない。

- Phase 1 のアプリ: commit `aff56a64e11fc6e7ba3b164cc57f6686e228e878`。結果は `docs/perf/results/phase1/`。
- 旧実装: アプリの基点は `2f28abd011128bed8c9de57de7ae46009fd18c4f`。計測用 commit `8dd6c78ad3d5a4655d4ca5410c018f15d03e49d1`（tree `a28d2e76ed37f91272bbee5389183aab808c4010`）は remote に無い。同じ差分は `docs/perf/patches/phase0-startup-gate.patch` に保存してある。結果は `docs/perf/results/phase0-remeasured/`。
- この patch は、起動完了をログ読み取り後の学習モデルまで待つ条件と、プローブの `performance.now()` を足す。あわせて `perf/baseline.spec.ts` の結果ディレクトリを `PERF_RESULTS_DIR`（未指定時は `docs/perf/results`）から決める。学習モデルの数式や旧実装の学習キャッシュは変えない。依存は基点 commit の `npm ci` のままである。
- 再現手順: この PR のチェックアウトを起点に、基点 commit を独立した worktree へ取り、patch は PR 側の絶対パスで適用する。基点の worktree 内には patch が無い。

```bash
git worktree add /path/to/base-worktree 2f28abd011128bed8c9de57de7ae46009fd18c4f
git -C /path/to/base-worktree apply \
  "$(pwd)/docs/perf/patches/phase0-startup-gate.patch"
```

適用後、基点 worktree で `git add -A` と `git write-tree` を実行し、tree が `a28d2e76ed37f91272bbee5389183aab808c4010` と一致することを確認する。計測コマンドは、既存結果を上書きしないディレクトリを `PERF_RESULTS_DIR` に指定して `npm run perf:baseline`。この patch の終了条件は時刻比較であり、後述の連番判定とは別である。
- `docs/perf/results/` 直下の Phase 0 記録は上書きしていない。

比較に使うのは、この同一条件の中央値である。単位はミリ秒。L は 1 試行なので方向の参考にとどめる。

| 指標 | S 旧 | S Phase 1 | M 旧 | M Phase 1 | L 旧 | L Phase 1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 起動コールド | 220 | 211 | 557 | 370 | 1,290 | 920 |
| 起動ウォーム | 192 | 165 | 522 | 340 | 1,218 | 922 |
| IndexedDB 読み取り回数 | 4 | 3 | 5 | 3 | 5 | 3 |
| IndexedDB 読み取り時間（コールド） | 173 | 124 | 1,709 | 425 | 4,989 | 1,851 |
| 読み取りレコード数 | 2,300 | 1,300 | 25,000 | 13,000 | 125,000 | 65,000 |
| 学習モデル回数（コールド） | 6 | 3 | 6 | 3 | 6 | 3 |
| 学習モデル回数（ウォーム） | 7 | 3 | 7 | 3 | 6 | 3 |
| 学習モデル時間（コールド） | 4 | 4 | 25 | 31 | 92 | 92 |

上の表の起動完了は、`performance.now()` の `at >= 最新のログ読み取り` で判定している。ブラウザの時刻が粗いと同じ値になり、読み取り前の計算を読み取り後と誤る余地がある。この表は、その時刻比較の定義で測った結果である。

現行の計測は、プローブ上の単調増加連番で順序を見る。所要時間は引き続き `performance.now()` の差分である。最新の `quizAttemptLogs` 読み取りより大きい連番で、BKT・クイズ統計・混同ペアが揃ったときだけ完了とする。同じ時刻でも、読み取り前の記録は除外し、読み取り後の記録は含める。連番は記録順であり、計算が閉じ込めたログ配列そのものは見ない。現行の App は読み取りを記録したあと、その結果を state に入れて `useMemo` で計算する。読み取りが重なった場合、より新しい読み取りの後に、より古い配列の計算が記録される余地がある。

この連番定義の旧実装は、基点 `2f28abd011128bed8c9de57de7ae46009fd18c4f` に `docs/perf/patches/phase0-event-seq.patch` を適用した tree `b8f49db7d856c24a588842505c2a6f18432447d5` である。差分は起動完了条件、プローブの時刻と連番、その判定関数、および結果ディレクトリを `PERF_RESULTS_DIR`（未指定時は `docs/perf/results`）から決める変更である。学習モデルの数式は変えない。`npm ci` は基点のまま、計測コマンドは `PERF_RESULTS_DIR` を既存結果と別のディレクトリにして `npm run perf:baseline` である。

再現は PR のチェックアウトから行う。基点 worktree の相対パスでは patch を読めない。

```bash
git worktree add /path/to/base-worktree 2f28abd011128bed8c9de57de7ae46009fd18c4f
git -C /path/to/base-worktree apply \
  "$(pwd)/docs/perf/patches/phase0-event-seq.patch"
```

適用後、基点 worktree で `git add -A` と `git write-tree` を実行し、tree が `b8f49db7d856c24a588842505c2a6f18432447d5` と一致することを確認する。

2026-11-28 に、連番定義で同じ端末・同じ Chromium 151.0.7922.34・seed `244001`・同じ試行数（S 5、M 3、L 1）を測り直した。時刻比較の表とは終了条件が違うので、数値を直接比べない。連番定義の中では Phase 0 と Phase 1 を比べる。

- Phase 1: commit `8aa0e198b47d4e29a274d1971c32c28e1bc5b987`、tree `e246a00b15a7d7e92c3a57e37719e3b87206a19b`。結果は `docs/perf/results/phase1-event-seq/`。
- Phase 0: 上記 patch の tree `b8f49db7d856c24a588842505c2a6f18432447d5`。この tree のローカル commit は `e30eb45800153200cb92ddd33abd4b671861df89` で、remote には無い。結果は `docs/perf/results/phase0-event-seq/`。

| 指標 | S 旧 | S Phase 1 | M 旧 | M Phase 1 | L 旧 | L Phase 1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 起動コールド | 254 | 229 | 565 | 424 | 1,394 | 1,158 |
| 起動ウォーム | 270 | 226 | 531 | 391 | 1,417 | 1,011 |
| IndexedDB 読み取り回数 | 4 | 3 | 5 | 3 | 5 | 3 |
| IndexedDB 読み取り時間（コールド） | 236 | 146 | 1,671 | 679 | 5,427 | 2,338 |
| 読み取りレコード数 | 2,300 | 1,300 | 25,000 | 13,000 | 125,000 | 65,000 |
| 学習モデル回数（コールド） | 6 | 3 | 6 | 3 | 6 | 3 |
| 学習モデル回数（ウォーム） | 7 | 3 | 7 | 3 | 6 | 3 |
| 学習モデル時間（コールド） | 5 | 4 | 24 | 31 | 91 | 115 |

Phase 1 の試行はすべて `modelCalls` が 3 で、0 件の試行は無い。旧実装はログ到着前の 1 周と到着後の 1 周が残り、ウォームでは完了前に追加の 1 回が入る試行がある。回数の減少は再計算をやめたことと一致する。学習モデル時間の中央値は減っていない。時間短縮の主張はしない。

IndexedDB は概念・問題・ログが各 1 回になった。レコード数の差は、M が 12,000 件、L が 60,000 件で、問題 1 回分とログ 1 回分の合計と一致する。S の差は 1,000 件で、ログ 1 回分だけである。旧実装の S は起動完了前の問題読み取りが 1 回で、余分だったのはログである。M と L の起動時間の低下は、この読み取り減少と並んでいる。S の起動時間差は試行のばらつきの範囲で、改善とは判断しない。この段落は連番定義の表について述べる。

2026-11-25 の Intel 端末で記録した概念画面への復帰時間と概念編集時間は、この再計測の比較表には入れない。試行が少なく、端末も違うため、操作が速くなったとは判断しない。

