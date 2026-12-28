# Nostalgic System Architecture

最終更新: 2026-12-08

この文書は Nostalgic の実装構造の正本である。利用者向け API 仕様は
`docs/user-guide/`、見た目の設計は `DESIGN.md` と
`docs/development/design-philosophy.md` を参照する。

## 目的

Nostalgic は、カウンター・いいね・ランキング・BBS・招き猫を、静的サイトや
README に埋め込める Web ツールとして提供する。API は Cloudflare Workers +
D1、管理・デモ UI は React、第三者サイトへの設置面は Web Components と
画像 URL で構成する。

## 実行単位

| 層             | パス                              | 責務                                           |
| -------------- | --------------------------------- | ---------------------------------------------- |
| API Worker     | `apps/api/src/index.ts`           | CORS、rate limit、各サービス route の mount    |
| API routes     | `apps/api/src/routes/*.ts`        | サービス別の create/get/update/delete/mutation |
| API core       | `apps/api/src/lib/core/`          | token、ID、日付、hash、webhook、共通型         |
| D1 schema      | `apps/api/schema.sql`             | 永続化スキーマ                                 |
| Web app        | `apps/web/src/`                   | Nostalgic 本体サイト、デモ、API 操作用 UI      |
| Web Components | `apps/web/public/components/*.js` | 第三者サイトに貼る埋め込み部品                 |

`apps/web/dist/` はビルド成果物であり、設計判断の正本にしない。

## サービス ID と永続化

サービスは `services.id` に `type:publicId` の形で登録する。
サービスごとの実データは用途別テーブルに分ける。

| サービス | メタデータ                    | 実データ                                                          | ユーザー状態                                         |
| -------- | ----------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------- |
| Counter  | `services(id='counter:{id}')` | `counters('counter:{id}:total')`, `counter_daily('counter:{id}')` | `daily_actions('counter:{id}', action_type='visit')` |
| Like     | `services(id='like:{id}')`    | `likes('like:{id}:total')`                                        | `daily_actions('like:{id}', action_type='like')`     |
| Ranking  | `services(id='ranking:{id}')` | `ranking_scores('ranking:{id}')`                                  | `daily_actions` for submit identity                  |
| BBS      | `services(id='bbs:{id}')`     | `bbs_messages('bbs:{id}')`                                        | message `user_hash`                                  |
| Yokoso   | `services(id='yokoso:{id}')`  | `services.metadata`                                               | none                                                 |

`url_mappings` は owner-mode lookup 用であり、公開埋め込みは public ID を使う。

## 利用者の識別

Cookie もアカウントも使わず、IP + User-Agent + 日付（UTC）から識別値を作る。
重複防止（訪問・いいね）、連投制限（ランキング・BBS）、BBS の投稿者確認に使う。
実装は `lib/core/viewer.ts` と `lib/core/crypto.ts` の `generateUserHash`。

- 識別値は Workers secret `USER_HASH_SECRET` を鍵にした HMAC-SHA256（先頭16桁）で生成する
- 識別値はサーバー内（D1 の `user_hash`）だけで扱い、API 応答・画像・webhook に含めない。
  BBS はメッセージごとに「閲覧者自身の投稿か」を `isOwn` で返す
- BBS の `get` が返す `currentUserHash` は常に `null`。ブラウザや CDN に残る古い `bbs.js` が
  他人の投稿に編集・削除を出さないための項目なので、削除しない
- ランキングの自動プレイヤー名も同じ鍵から導く（日付は混ぜないので、同じ利用者は同じ名前になる）
- オーナーの `update` / `remove` は利用者を識別しない（応答の `isOwn` は `false`）
- 利用者ごとに内容が変わる応答（`liked` / `isOwn` / `duplicate`）には
  `Cache-Control: private, no-store` を付ける（`PER_VIEWER_HEADERS`）

### 鍵がないとき

鍵なしの生成には切り替えない。ログに `USER_HASH_SECRET is not configured` を出し、次のように振る舞う。

| 操作                                                                               | 振る舞い                                     |
| ---------------------------------------------------------------------------------- | -------------------------------------------- |
| 読み取り（`get` / `batchGet`、画像）                                               | 動く。`liked` と `isOwn` は `false`          |
| `visit` の `increment`、`like` の `toggle`、`ranking` の `submit`、`bbs` の `post` | `503`（カウンター画像の `increment` も含む） |
| `bbs` の投稿者本人による `update` / `remove`                                       | `503`                                        |
| オーナー操作（`url` + `token`）                                                    | 動く                                         |

### 鍵の設定

ローカル開発では `apps/api/.dev.vars`（git 管理外）に書く。値は任意のランダム文字列でよい。

```bash
cd apps/api
echo "USER_HASH_SECRET=$(openssl rand -hex 32)" > .dev.vars
```

本番は Worker の secret に登録する。**この鍵を使うコードをデプロイする前に**登録すること。

```bash
cd apps/api
openssl rand -hex 32 | pnpm exec wrangler secret put USER_HASH_SECRET
pnpm exec wrangler secret list   # USER_HASH_SECRET があることを確認
```

鍵を替えると識別値がすべて変わる。その日のうちは、同じ利用者が訪問・いいねをもう一度数えられ、
当日の自分の投稿を本人として編集・削除できなくなる（オーナー操作は可能）。
自動プレイヤー名も変わる。

### 初回の本番反映

鍵付きの生成を最初に本番へ反映するときも識別値がすべて変わるので、鍵を替えたときと同じ影響が出る。

- 反映日の訪問・いいねは、同じ利用者がもう一度数えられる
- 反映日の反映前の投稿は、本人として編集・削除できない（オーナー操作は可能）
- ランキングの自動プレイヤー名が変わる

手順:

1. `USER_HASH_SECRET` を登録して `secret list` で確認する（上記）
2. PR をマージする。マージで web（`bbs.js` を含む）は自動で本番へ反映される
3. 直後に API をデプロイする（`cd apps/api && pnpm run deploy`）。API が古い間は
   新しい `bbs.js` に `isOwn` が届かず、編集・削除の操作が出ない
4. 反映時刻（UTC）を控える

過去分の整理は、反映日（UTC）の翌日以降に、反映前の行だけを対象にして行う。
`<反映時刻>` は `YYYY-MM-DD HH:MM:SS`（UTC）、`<反映日>` は `YYYY-MM-DD`（UTC）に置き換える。

```bash
cd apps/api
pnpm exec wrangler d1 execute nostalgic-db --remote \
  --command "UPDATE bbs_messages SET user_hash = NULL WHERE created_at < '<反映時刻>'"
pnpm exec wrangler d1 execute nostalgic-db --remote \
  --command "DELETE FROM daily_actions WHERE date <= '<反映日>'"
```

`user_hash` が `NULL` の投稿は誰の `isOwn` も `false` になり、オーナーだけが編集・削除できる。

## 読み取りと書き込みの境界

Nostalgic は「表示」と「イベント」を分ける。

- `get`, `batchGet`, `sumByPrefix`, `batchSumByPrefix`: 表示用の読み取り
- `create`, `update`, `delete`, `batchCreate`: 管理操作
- `increment`, `toggle`, `submit`, `post`, `remove`, `clear`: ユーザーイベントまたは状態変更

Counter の `increment` は閲覧イベントであり、表示取得ではない。複数ページや一覧の
都合で `increment` をまとめる API は作らない。

## Web Components の境界

`apps/web/public/components/*.js` は、React アプリとは独立して第三者ページで動く。

- Shadow DOM 内で完結する
- 設置者がビルドツールを持たない前提で素の JavaScript にする
- `id` がなければエラー表示し、ページ全体を壊さない
- ビジネスルールの検証は API に任せる
- 同じページ内の重複通信は JS 側で抑制する

React 側の `apps/web/src/config/services/*Steps.tsx` は操作 UI の定義データである。
Web Components の runtime state と混ぜない。

## CORS と HTTP method

`apps/api/src/index.ts` で CORS と rate limit をまとめて扱う。

- 全アクションは GET の query パラメータで実行できる（token も query 可）。「GET しかなかった時代の Web の再現」という思想による
- POST + JSON body も併用できる。query と body の両方がある場合は body の値が優先される
- batch 系（`batchGet` / `batchCreate` / `batchLookup` / `batchSumByPrefix`）だけは配列 payload を受けるため POST 専用
- `GET` / `HEAD` / `OPTIONS` / `batchGet` / `batchSumByPrefix`: 第三者埋め込みのため `origin: "*"`
- それ以外の POST: 許可 origin（`*.llll-ll.com` + localhost）に絞る

React 側の `apps/web/src/utils/apiHelpers.ts` と `apps/web/src/hooks/useFetchApi.ts`
は、表示している GET URL をそのまま叩く（token や action を URL から body に移す変換層は撤去済み）。

## 現在の設計上の注意点

- `visit.ts` / `like.ts` には `batchGet` がある。Web Components はこれを内部利用して読み取りを集約する
- `like` の `batchGet` は `id` / `total` / 現在ユーザーの `liked` を返す正規の一覧取得 API とする
- `visit` の `batchGet` は `id` / `total` / `today` / `yesterday` / `week` / `month` を返す正規の一覧取得 API とする
- `ranking` / `bbs` / `yokoso` には、重い内容一覧の `batchGet` ではなく URL owner の存在確認だけを行う
  `lookup` / `batchLookup` がある。静的サイトのビルド時に「この URL にサービスがあるか」「公開 ID は何か」
  をまとめて確認するための API。`lookup` は GET でも実行でき、`batchLookup` は配列 payload のため
  POST 専用（token は body に置く）。
- `ranking` / `bbs` / `yokoso` の Web Components は、通常1ページに1個（singleton）運用なので、
  同一 ID の読み取りはクライアント側の **in-flight dedupe + 短期 TTL 読み取りキャッシュ**
  （静的 `sharedRead(key, url)`）で1リクエストに畳む。
- **実トラフィック削減の本体は TTL キャッシュ**。実機検証（Playwright）で、複数ウィジェットは
  同時並行ではなく**逐次ロード**されると判明したため、in-flight dedupe（同時並行のみ畳む）だけでは
  別ウィジェットの重複が消えない。逐次の2個目を畳むのは TTL キャッシュ側。よって全 service に
  TTL を入れる: `ranking` / `yokoso` は読み取り専用で 5s、`bbs` は揮発的（多人数投稿）なので短め 3s。
- `bbs` は自分の投稿/編集/削除後に `invalidateId` で `(id, *)` の cache/in-flight を破棄してリロードを
  最新化する（他者投稿による stale は最長 TTL=3s で解消）。
- 検証: 6ウィジェット（各 service 2個）→ 実 GET 3本（各 service 1本）に畳まれることを実機で確認済み。
- 将来、同一ページに同種ウィジェットを多数並べる実利用が出たら、そのとき内容一覧の複数 ID batch API を別途検討する
