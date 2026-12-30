/**
 * Issue #40 のテスト
 *
 * - ランキングの remove は、設定された sortOrder（昇順）で一覧を返す
 * - ranking / bbs の limit=-1 が無制限にならず、説明どおりの範囲に収まる
 * - カウンターの画像テーマ（mahjong・segment・nixie・dots_f）が
 *   空でない数字画像（SVG）を返す
 *
 * schema.sql を node:sqlite（メモリ上）に流し、D1 の薄いアダプタ越しに実ルートを叩く。
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import rankingApp from "./ranking.ts";
import bbsApp from "./bbs.ts";
import visitApp from "./visit.ts";

const SCHEMA = readFileSync(new URL("../../schema.sql", import.meta.url), "utf8");
const TOKEN = "owner-token-1";

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(SCHEMA);
  const statement = (sql: string, params: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => statement(sql, next),
    exec: () => sqlite.prepare(sql.replaceAll('"now"', "'now'")),
    first: async () =>
      statement(sql, params)
        .exec()
        .get(...params) ?? null,
    all: async () => ({
      results: statement(sql, params)
        .exec()
        .all(...params),
    }),
    run: async () => {
      statement(sql, params)
        .exec()
        .run(...params);
      return { success: true };
    },
  });
  const db = {
    prepare: (sql: string) => statement(sql),
    batch: async (statements: { run: () => Promise<unknown> }[]) => {
      for (const s of statements) await s.run();
      return [];
    },
  };
  return { db, sqlite };
}

type App = { request: (path: string, init: RequestInit, env: unknown) => Promise<Response> };

async function call(app: App, env: unknown, path: string) {
  const res = await app.request(path, { method: "GET" }, env);
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, text, json: (): any => JSON.parse(text) };
}

test("ranking: remove は昇順設定なら昇順の一覧を返す", async () => {
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/asc";
  const created = await call(
    rankingApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}&sortOrder=asc`
  );
  assert.equal(created.status, 200);
  const id = created.json().id as string;

  for (const [name, score] of [
    ["a", 30],
    ["b", 10],
    ["c", 20],
  ] as const) {
    sqlite
      .prepare(
        "INSERT INTO ranking_scores (service_id, name, score, display_score, unique_id, created_at) VALUES (?, ?, ?, NULL, '', datetime('now'))"
      )
      .run(`ranking:${id}:scores`, name, score);
  }

  const removed = await call(
    rankingApp,
    env,
    `/?action=remove&url=${encodeURIComponent(url)}&token=${TOKEN}&name=b`
  );
  assert.equal(removed.status, 200);
  const entries = removed.json().data.entries as { name: string; score: number }[];
  assert.deepEqual(
    entries.map((e) => e.name),
    ["c", "a"]
  );
  assert.deepEqual(
    entries.map((e) => e.score),
    [20, 30]
  );
});

test("ranking: limit=-1 は無制限にならず上限の範囲に収まる", async () => {
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/limit";
  const created = await call(
    rankingApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}`
  );
  const id = created.json().id as string;
  for (let i = 1; i <= 3; i++) {
    sqlite
      .prepare(
        "INSERT INTO ranking_scores (service_id, name, score, display_score, unique_id, created_at) VALUES (?, ?, ?, NULL, '', datetime('now'))"
      )
      .run(`ranking:${id}:scores`, `p${i}`, i * 10);
  }

  const negative = await call(rankingApp, env, `/?action=get&id=${id}&limit=-1`);
  assert.equal((negative.json().data.entries as unknown[]).length, 1);

  const two = await call(rankingApp, env, `/?action=get&id=${id}&limit=2`);
  assert.equal((two.json().data.entries as unknown[]).length, 2);

  const huge = await call(rankingApp, env, `/?action=get&id=${id}&limit=1000`);
  assert.equal((huge.json().data.entries as unknown[]).length, 3);
});

test("bbs: limit=-1 は無制限にならず上限の範囲に収まる", async () => {
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/bbs-limit";
  const created = await call(
    bbsApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}`
  );
  assert.equal(created.status, 200);
  const id = created.json().id as string;
  for (let i = 1; i <= 3; i++) {
    sqlite
      .prepare(
        "INSERT INTO bbs_messages (service_id, author, message, created_at) VALUES (?, 'a', ?, datetime('now', ?))"
      )
      .run(`bbs:${id}:messages`, `msg${i}`, `-${i} seconds`);
  }

  const negative = await call(bbsApp, env, `/?action=get&id=${id}&limit=-1`);
  assert.equal(negative.status, 200);
  assert.equal((negative.json().data.messages as unknown[]).length, 1);

  const two = await call(bbsApp, env, `/?action=get&id=${id}&limit=2`);
  assert.equal((two.json().data.messages as unknown[]).length, 2);
});

test("counter: 画像テーマ4種が空でない数字SVGを返し、数字ごとに描画が変わる", async () => {
  const { db } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/counter";
  const created = await call(
    visitApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}`
  );
  assert.equal(created.status, 200);
  const id = created.json().id as string;

  const set = await call(
    visitApp,
    env,
    `/?action=set&url=${encodeURIComponent(url)}&token=${TOKEN}&value=12`
  );
  assert.equal(set.status, 200);

  const themeMarkers: Record<string, string> = {
    mahjong: "萬",
    segment: "<polygon",
    nixie: "#ffb347",
    dots_f: "#ffffff",
  };
  for (const [theme, marker] of Object.entries(themeMarkers)) {
    const res = await call(visitApp, env, `/?action=get&id=${id}&format=image&theme=${theme}`);
    assert.equal(res.status, 200, theme);
    assert.ok(res.text.startsWith("<svg"), theme);
    assert.ok(!res.text.includes("<image"), `${theme}: 画像データ参照のまま`);
    assert.ok(res.text.includes(marker), `${theme}: marker ${marker}`);
    // 値 12 の2桁ぶん描画されている（桁グループが2つ）
    assert.equal((res.text.match(/<g transform=/g) || []).length, 2, theme);
  }

  // 数字が違えば描画も違う（segment の 1 と 2 で点灯セグメントが変わる）
  await call(visitApp, env, `/?action=set&url=${encodeURIComponent(url)}&token=${TOKEN}&value=1`);
  const one = await call(visitApp, env, `/?action=get&id=${id}&format=image&theme=segment`);
  await call(visitApp, env, `/?action=set&url=${encodeURIComponent(url)}&token=${TOKEN}&value=2`);
  const two = await call(visitApp, env, `/?action=get&id=${id}&format=image&theme=segment`);
  assert.notEqual(one.text, two.text);
});
