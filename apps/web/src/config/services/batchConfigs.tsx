import type { BatchConfig } from "../../components/sections/BatchSection";

// ブラウザから呼べる origin の制限（apps/api/src/index.ts の CORS 設定）
const ORIGIN_NOTE =
  "ブラウザから呼べるのは llll-ll.com のサイトと localhost だけです（サーバーやビルドスクリプトからは呼べます）。";

const splitList = (text = "") =>
  text
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);

export function batchGetConfig(endpoint: string, subject: string): BatchConfig {
  return {
    endpoint,
    action: "batchGet",
    title: "◆一括取得（batchGet）◆",
    description: `一覧ページで大量の${subject}を1回のリクエストで取得できます。1回に1000件まで。IDに使えるのは英数字・ハイフン・アンダースコアです。存在しないIDは0で返ります。どのサイトのブラウザからも呼べます。`,
    inputs: [
      {
        name: "ids",
        label: "公開IDリスト（カンマまたは改行で区切り）",
        multiline: true,
        placeholder: "id-1, id-2, id-3\nまたは\nid-1\nid-2\nid-3",
      },
    ],
    buttonText: "一括取得（POST）",
    bodyExample: '{ "ids": ["id-1", "id-2", ...] }',
    buildBody: (values) => {
      const ids = splitList(values.ids);
      return ids.length ? { ids } : null;
    },
  };
}

export function batchSumByPrefixConfig(endpoint: string): BatchConfig {
  return {
    endpoint,
    action: "batchSumByPrefix",
    title: "◆一括合計（batchSumByPrefix）◆",
    description:
      "複数の ID prefix の合計をまとめて取得します。1回に1〜1000件、各128文字まで（英数字・ハイフン・アンダースコア）。site と site-a のように、一方が他方で始まる入れ子の prefix は同時に指定できません（まったく同じ文字列の重複は可）。該当がない prefix は0です。どのサイトのブラウザからも呼べます。",
    inputs: [
      {
        name: "prefixes",
        label: "prefixリスト（カンマまたは改行で区切り）",
        multiline: true,
        placeholder: "site-a, site-b",
      },
    ],
    buttonText: "一括合計（POST）",
    bodyExample: '{ "prefixes": ["site-a", "site-b"] }',
    buildBody: (values) => {
      const prefixes = splitList(values.prefixes);
      return prefixes.length ? { prefixes } : null;
    },
  };
}

export function batchLookupConfig(endpoint: string): BatchConfig {
  return {
    endpoint,
    action: "batchLookup",
    title: "◆公開IDの一括確認（batchLookup）◆",
    description: `複数のサイトURLの公開IDをまとめて確認します。1回に1000件まで、結果は指定した順です。存在しないURLは exists: false、トークンが違うURLは authorized: false になります。${ORIGIN_NOTE}`,
    inputs: [
      {
        name: "urls",
        label: "サイトURLリスト（カンマまたは改行で区切り）",
        multiline: true,
        placeholder: "https://a.example\nhttps://b.example",
      },
      { name: "token", label: "オーナートークン", placeholder: "8-16文字" },
    ],
    buttonText: "一括確認（POST）",
    bodyExample: '{ "urls": ["https://a.example", ...], "token": "オーナートークン" }',
    buildBody: (values) => {
      const urls = splitList(values.urls);
      return urls.length && values.token ? { urls, token: values.token } : null;
    },
  };
}

export function batchCreateConfig(endpoint: string): BatchConfig {
  return {
    endpoint,
    action: "batchCreate",
    title: "◆一括作成（batchCreate）◆",
    description: `公開IDを自分で決めて、まとめて作成します。1回に100件まで。IDは英数字・ハイフン・アンダースコアで128文字まで、URLは https:// 始まり、トークンは8〜16文字です。IDかURLがすでにあるものは飛ばします。${ORIGIN_NOTE}`,
    inputs: [
      {
        name: "items",
        label: "1行に1件「公開ID,サイトURL」",
        multiline: true,
        placeholder: "page-1,https://example.com/page1\npage-2,https://example.com/page2",
      },
      { name: "token", label: "オーナートークン", placeholder: "8-16文字" },
    ],
    buttonText: "一括作成（POST）",
    bodyExample:
      '{ "token": "オーナートークン", "items": [{ "id": "page-1", "url": "https://example.com/page1" }, ...] }',
    buildBody: (values) => {
      // URL にカンマが含まれ得るので、最初のカンマだけで分ける
      const items = (values.items || "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [id, ...rest] = line.split(",");
          return { id: id.trim(), url: rest.join(",").trim() };
        });
      return items.length && values.token ? { token: values.token, items } : null;
    },
  };
}
