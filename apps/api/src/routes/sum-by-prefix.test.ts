/**
 * sumByPrefix / batchSumByPrefix のテスト
 *
 * 集計の意味が単発と一致することを確かめるため、fake ではなく node:sqlite に
 * schema.sql を流し、D1 の prepare / bind / batch だけを被せて実 SQL を実行する。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import app from "../index.ts";
import { D1_BIND_LIMIT } from "../lib/core/batch.ts";

const SERVICES = [
  { route: "visit", type: "counter", table: "counters" },
  { route: "like", type: "like", table: "likes" },
] as const;

function makeDb(table: string, type: string, totals: Record<string, number>) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../../schema.sql", import.meta.url), "utf8"));
  const insert = sqlite.prepare(`INSERT INTO ${table} (service_id, total) VALUES (?, ?)`);
  for (const [id, total] of Object.entries(totals)) insert.run(`${type}:${id}:total`, total);

  const calls = { batch: 0, maxBinds: 0 };
  const prepare = (sql: string) => ({
    bind: (...binds: string[]) => {
      calls.maxBinds = Math.max(calls.maxBinds, binds.length);
      return { all: async () => ({ results: sqlite.prepare(sql).all(...binds) }) };
    },
  });
  const db = {
    prepare,
    batch: async (statements: { all: () => Promise<unknown> }[]) => {
      calls.batch++;
      return Promise.all(statements.map((s) => s.all()));
    },
  } as unknown as D1Database;
  return { db, calls };
}

// index.ts の回数制限（IP ごと毎分60回）に当たらないよう、リクエストごとに IP を変える
let requestCount = 0;
function request(path: string, init: RequestInit, env: { DB?: D1Database }) {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", `test-${requestCount++}`);
  return app.request(path, { ...init, headers }, env);
}

type Body = { success?: boolean; error?: string; total?: number; data?: Record<string, number> };

async function batchSum(route: string, body: unknown, db?: D1Database) {
  const res = await request(
    `/${route}?action=batchSumByPrefix`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://example.com" },
      body: JSON.stringify(body),
    },
    { DB: db }
  );
  return { res, json: (await res.json()) as Body };
}

const TOTALS = { "site-a1": 1, "site-a2": 2, "site-b1": 4, site: 8, "other-1": 16 };

for (const { route, type, table } of SERVICES) {
  test(`${route}: prefix ごとの合計が単発 sumByPrefix と一致する（該当なし・重複）`, async () => {
    const { db } = makeDb(table, type, TOTALS);
    const prefixes = ["site-a", "site-b", "other", "nothing", "site-a", "__proto__"];
    const { res, json } = await batchSum(route, { prefixes }, db);

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(
      json.data,
      Object.fromEntries([
        ["site-a", 3],
        ["site-b", 4],
        ["other", 16],
        ["nothing", 0],
        ["__proto__", 0],
      ])
    );

    for (const prefix of prefixes) {
      const single = await request(
        `/${route}?action=sumByPrefix&prefix=${prefix}`,
        { method: "GET" },
        { DB: db }
      );
      const singleJson = (await single.json()) as Body;
      assert.equal(singleJson.total, Object.getOwnPropertyDescriptor(json.data, prefix)?.value);
    }
  });

  test(`${route}: 上限の 1000 件は 1 往復・bind 上限内で返る`, async () => {
    const { db, calls } = makeDb(table, type, { "p999-x": 7 });
    const prefixes = Array.from({ length: 1000 }, (_, i) => `p${i}-`);
    const { res, json } = await batchSum(route, { prefixes }, db);

    assert.equal(res.status, 200);
    assert.equal(Object.keys(json.data ?? {}).length, 1000);
    assert.equal(json.data?.["p999-"], 7);
    assert.equal(json.data?.["p0-"], 0);
    assert.equal(calls.batch, 1);
    assert.ok(calls.maxBinds <= D1_BIND_LIMIT);
  });

  test(`${route}: 0件・配列でない・上限超え・不正な prefix は 400`, async () => {
    const cases: [unknown, string][] = [
      [{}, "prefixes array is required and must not be empty"],
      [{ prefixes: [] }, "prefixes array is required and must not be empty"],
      [{ prefixes: "site" }, "prefixes array is required and must not be empty"],
      [{ prefixes: Array(1001).fill("a") }, "Maximum 1000 prefixes per request"],
      [{ prefixes: ["ok", "bad%"] }, "Invalid prefix format: bad%"],
      [{ prefixes: [""] }, "Invalid prefix format: "],
      [{ prefixes: [123] }, "Invalid prefix format: 123"],
      [{ prefixes: [{ toString: 1 }] }, "Invalid prefix format: object"],
      [{ prefixes: [null] }, "Invalid prefix format: object"],
      [{ prefixes: ["a".repeat(129)] }, `Invalid prefix format: ${"a".repeat(129)}`],
      [{ prefixes: ["site", "site-a"] }, "prefixes must not overlap"],
      [{ prefixes: ["site-a", "other", "site", "site-a"] }, "prefixes must not overlap"],
      [null, "prefixes array is required and must not be empty"],
    ];
    for (const [body, error] of cases) {
      const { res, json } = await batchSum(route, body);
      assert.equal(res.status, 400);
      assert.equal(json.error, error);
    }
  });

  test(`${route}: 128 文字の prefix は通り、単発 sumByPrefix は長さと重なりの制限を受けない`, async () => {
    const { db } = makeDb(table, type, TOTALS);
    const long = "a".repeat(128);
    const { json } = await batchSum(route, { prefixes: [long] }, db);
    assert.deepEqual(json.data, { [long]: 0 });

    for (const prefix of ["a".repeat(129), "site"]) {
      const res = await request(`/${route}?action=sumByPrefix&prefix=${prefix}`, {}, { DB: db });
      assert.equal(res.status, 200);
    }
  });

  test(`${route}: GET は POST 専用エラー、preflight は任意 origin を許可`, async () => {
    const get = await request(`/${route}?action=batchSumByPrefix`, {}, {});
    assert.equal(get.status, 400);
    assert.deepEqual(await get.json(), {
      error: "batchSumByPrefix requires POST with a JSON body",
    });

    const preflight = await request(
      `/${route}?action=batchSumByPrefix`,
      {
        method: "OPTIONS",
        headers: { Origin: "https://example.com", "Access-Control-Request-Method": "POST" },
      },
      {}
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  });
}
