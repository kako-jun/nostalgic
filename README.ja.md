# Nostalgic

_[English version here](README.md)_

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

<p>
  <a href="https://nostalgic.llll-ll.com"><img src="https://api.nostalgic.llll-ll.com/visit?action=increment&id=github-0a30fd16&format=image&theme=github" alt="Visitors" align="middle"></a>
  <a href="https://nostalgic.llll-ll.com/yokoso"><img src="https://api.nostalgic.llll-ll.com/yokoso?action=get&id=github-0a30fd16&format=image" alt="Welcome" align="middle"></a>
</p>

<p>
  <a href="https://idle-agent-hub.llll-ll.com/"><img src="https://idle-agent-hub.llll-ll.com/badge/navy.webp" width="160" alt="Spare tokens? (idle-agent-hub)"></a>
</p>

90年代のインターネット文化から懐かしいWebツール（カウンター・いいね・ランキング・BBS・招き猫）を最新技術で復活させた総合プラットフォームです。昔の個人ホームページに必須だった5つのサービスを現代に蘇らせました。

公開サイト: <https://nostalgic.llll-ll.com>

## ✨ サービス

### 📊 カウンターサービス

- 複数期間統計: 累計・今日・昨日・週間・月間の表示
- 1日1回重複防止（0時リセット）
- 3つの懐かしい表示スタイル: ライト・ダーク・カワイイ
- Web Components による簡単埋め込み

### 💖 いいねサービス

- トグル型いいね/取り消し機能
- ユーザー状態管理（IP + UserAgent）
- 1日1回制限（0時リセット）
- 現在の状態で即座にフィードバック

### 🏆 ランキングサービス

- 自動ソート機能付きスコアリーダーボード
- スコア管理（送信・更新・削除）
- 設定可能なエントリー制限
- フォーマット済みスコア表示付きリアルタイム更新

### 💬 BBSサービス

- 固定高さ表示（400px）のメッセージボード
- 最新メッセージから始まるページネーション
- カスタマイズ可能なドロップダウン選択
- 投稿者による自分のメッセージ編集
- 投稿用アイコン選択

### 🐱 Yokoso（招き猫）サービス

- 招き猫がメッセージを喋るウィジェット
- ページ自体の更新と切り離して一部分だけを更新可能
- 静的ページでもアナウンスやお知らせに活用
- X（Twitter）の埋め込みが難しい今、代わりに使える
- SVG画像でGitHub READMEにも埋め込み可能

## ✨ 共通機能

- 🚫 **登録不要**: URLと秘密トークンだけで利用開始
- 🔒 **安全な所有権管理**: SHA256ハッシュ化トークン、公開IDシステム
- 🌐 **簡単統合**: アクションパラメータ付きRESTful API
- ⚡ **高速・信頼性**: Cloudflare Workers + D1 で構築
- 🔗 **純粋なGET API**: すべての操作がブラウザのURL欄で実行可能（1990年代Web文化の復活）

## 🚀 クイックスタート

### カウンターサービス

1. **カウンター作成**:

```
https://api.nostalgic.llll-ll.com/visit?action=create&url=https://yoursite.com&token=your-secret-token
```

2. **サイトに埋め込み**:

```html
<script src="https://nostalgic.llll-ll.com/components/visit.js"></script>
<nostalgic-counter id="yoursite-a7b9c3d4" type="total" theme="dark"></nostalgic-counter>
```

### いいねサービス

1. **いいねボタン作成**:

```
https://api.nostalgic.llll-ll.com/like?action=create&url=https://yoursite.com&token=your-secret-token
```

2. **いいねトグル**:

```
https://api.nostalgic.llll-ll.com/like?action=toggle&url=https://yoursite.com&token=your-secret-token
```

### ランキングサービス

1. **ランキング作成**:

```
https://api.nostalgic.llll-ll.com/ranking?action=create&url=https://yoursite.com&token=your-secret-token&maxEntries=100
```

2. **スコア送信**:

```
https://api.nostalgic.llll-ll.com/ranking?action=submit&url=https://yoursite.com&token=your-secret-token&name=Player1&score=1000
```

### BBSサービス

1. **BBS作成**:

```
https://api.nostalgic.llll-ll.com/bbs?action=create&url=https://yoursite.com&token=your-secret-token&maxMessages=1000
```

2. **メッセージ投稿**（純粋なGET、1990年代スタイル）:

```
https://api.nostalgic.llll-ll.com/bbs?action=post&url=https://yoursite.com&token=your-secret-token&author=User&message=こんにちは！
```

### Yokosoサービス

1. **Yokoso作成**:

```
https://api.nostalgic.llll-ll.com/yokoso?action=create&url=https://yoursite.com&token=your-secret-token
```

2. **サイトに埋め込み**:

```html
<script src="https://nostalgic.llll-ll.com/components/yokoso.js"></script>
<nostalgic-yokoso id="yoursite-a7b9c3d4"></nostalgic-yokoso>
```

## 🎮 デモを試す

インタラクティブデモページで各サービスをテスト:

- **[カウンターデモ](https://nostalgic.llll-ll.com/counter)** - カウンター作成と管理をテスト
- **[いいねデモ](https://nostalgic.llll-ll.com/like)** - いいね/取り消し機能を試す
- **[ランキングデモ](https://nostalgic.llll-ll.com/ranking)** - スコア送信と管理
- **[BBSデモ](https://nostalgic.llll-ll.com/bbs)** - メッセージ投稿と編集
- **[Yokosoデモ](https://nostalgic.llll-ll.com/yokoso)** - 招き猫ウィジェットを試す

## 🔧 API アーキテクチャ

すべてのサービスは**GET リクエストのみ**の統一されたアクション型APIパターンに従います。ベースURLは `https://api.nostalgic.llll-ll.com` です:

```
/{service}?action={action}&url={your-site}&token={your-token}&...params
```

例外として、配列を受ける一括アクション（`batchGet`、`batchCreate`、`batchLookup`、`batchSumByPrefix`）は JSON ボディの POST 専用です。`batchSumByPrefix`（Counter / Like）は `{"prefixes": [...]}`（最大1000件、各128文字まで。互いに前方一致する prefix は同時に指定不可）を受け、prefix ごとの合計を `{"success": true, "data": {"<prefix>": 合計}}` で返します。

### 🌐 なぜGETのみ？ 1990年代Web文化への回帰

オリジナルの1990年代Webツールと同じく、すべてブラウザのURL欄から直接操作できます:

1. **クリックで作成**: リンクを共有するだけでカウンターが作成
2. **URL ベース操作**: すべてのアクションが単純なGETリンク
3. **懐かしい簡単さ**: 複雑なフォームやPOSTリクエスト不要
4. **簡単共有**: すべての操作が共有可能なURL
5. **BBS文化**: メッセージ投稿もGETパラメータ、昔のままのスタイル

### サービス別利用可能アクション:

| サービス    | アクション                                             | 説明                   |
| ----------- | ------------------------------------------------------ | ---------------------- |
| **Counter** | `create`, `increment`, `display`, `set`                | 従来の訪問者カウンター |
| **Like**    | `create`, `toggle`, `get`                              | いいね/取り消しボタン  |
| **Ranking** | `create`, `submit`, `update`, `remove`, `clear`, `get` | スコアリーダーボード   |
| **BBS**     | `create`, `post`, `update`, `remove`, `clear`, `get`   | メッセージボード       |
| **Yokoso**  | `create`, `update`, `get`                              | 招き猫ウィジェット     |

## 🛡️ セキュリティとプライバシー

### 収集・保存するデータ:

- **サービスURL**（識別子のみ、追跡には使用しません）
- **秘密トークン**（SHA256でハッシュ化）
- **ユーザー識別**（IP + UserAgentの鍵付きハッシュ、重複防止と投稿者確認用。応答には含めません）
- **サービスデータ**（カウント、いいね、スコア、メッセージ - 個人情報なし）

### 収集しないデータ:

- Cookieや追跡ピクセルなし
- 個人情報（名前、メールなど）なし
- 閲覧履歴やリファラーデータなし
- IPアドレスはプライバシー保護のためハッシュ化

### セキュリティ対策:

- 秘密トークンはハッシュ化して安全に保存
- 公開IDは表示/操作のみ、変更不可
- 一時的なIP+UserAgentハッシュによるユーザー識別
- メッセージ編集/削除のための投稿者確認

## 📖 ドキュメント

### APIドキュメント

- **[English API Documentation](docs/user-guide/api.md)** - Complete API documentation (English)

### サービス別ガイド

- **[カウンターサービス](docs/user-guide/services/counter.md)** - 訪問者カウンターの実装
- **[いいねサービス](docs/user-guide/services/like.md)** - いいね/取り消しボタン機能
- **[ランキングサービス](docs/user-guide/services/ranking.md)** - リーダーボードとスコア管理
- **[BBSサービス](docs/user-guide/services/bbs.md)** - メッセージボードシステム

### カスタマイズ

- **[カスタマイズガイド](docs/user-guide/customization.md)** - テーマ、スタイル、設定方法

### ライブデモ

- **[インタラクティブデモ](https://nostalgic.llll-ll.com)** - 懐かしいホームページでお試しください

## コントリビュート

Issue と Pull Request を歓迎します。コントリビューションは MIT License の下で扱います。

一緒に懐かしいWebを復活させましょう。

## 作者

kako-jun

- <https://llll-ll.com>
- <https://github.com/kako-jun>

## ライセンス

MIT License。詳細は [LICENSE](LICENSE) を参照してください。

自由に使用、変更、配布できます。

第三者の素材（コード・フォント・画像・データ）は、それぞれのライセンスに従います。

---

_懐かしいWebへの愛を込めて ❤️_
