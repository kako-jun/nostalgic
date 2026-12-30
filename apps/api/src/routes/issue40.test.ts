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

  // 境界値: 空・非数値はデフォルト（全件）、0 は下限の1件、小数は切り捨て
  const empty = await call(rankingApp, env, `/?action=get&id=${id}&limit=`);
  assert.equal((empty.json().data.entries as unknown[]).length, 3);
  const notNumber = await call(rankingApp, env, `/?action=get&id=${id}&limit=abc`);
  assert.equal((notNumber.json().data.entries as unknown[]).length, 3);
  const blank = await call(rankingApp, env, `/?action=get&id=${id}&limit=%20`);
  assert.equal((blank.json().data.entries as unknown[]).length, 3);
  const zero = await call(rankingApp, env, `/?action=get&id=${id}&limit=0`);
  assert.equal((zero.json().data.entries as unknown[]).length, 1);
  const fraction = await call(rankingApp, env, `/?action=get&id=${id}&limit=2.9`);
  assert.equal((fraction.json().data.entries as unknown[]).length, 2);
});

test("ranking: limit の上限は100（105件あっても100件まで）", async () => {
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/limit-max";
  const created = await call(
    rankingApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}`
  );
  const id = created.json().id as string;
  for (let i = 1; i <= 105; i++) {
    sqlite
      .prepare(
        "INSERT INTO ranking_scores (service_id, name, score, display_score, unique_id, created_at) VALUES (?, ?, ?, NULL, '', datetime('now'))"
      )
      .run(`ranking:${id}:scores`, `p${i}`, i);
  }
  const res = await call(rankingApp, env, `/?action=get&id=${id}&limit=1000`);
  assert.equal((res.json().data.entries as unknown[]).length, 100);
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

  // 空・空白の limit はデフォルト（全件）
  const empty = await call(bbsApp, env, `/?action=get&id=${id}&limit=`);
  assert.equal((empty.json().data.messages as unknown[]).length, 3);
  const blank = await call(bbsApp, env, `/?action=get&id=${id}&limit=%20`);
  assert.equal((blank.json().data.messages as unknown[]).length, 3);

  // 画像形式の limit も同様に丸まる（-1 で全件出ない、空でデフォルト3件）
  const imageNegative = await call(bbsApp, env, `/?action=get&id=${id}&format=image&limit=-1`);
  assert.equal(imageNegative.status, 200);
  assert.ok(imageNegative.text.includes("msg1"));
  assert.ok(!imageNegative.text.includes("msg2"));
  const imageEmpty = await call(bbsApp, env, `/?action=get&id=${id}&format=image&limit=`);
  assert.ok(imageEmpty.text.includes("msg3"));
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

test("counter: 画像テーマの字形が数字ごとに正しい", async () => {
  const { db } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/counter-glyphs";
  const created = await call(
    visitApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}`
  );
  const id = created.json().id as string;
  const svgFor = async (theme: string, value: number) => {
    await call(
      visitApp,
      env,
      `/?action=set&url=${encodeURIComponent(url)}&token=${TOKEN}&value=${value}`
    );
    const res = await call(visitApp, env, `/?action=get&id=${id}&format=image&theme=${theme}`);
    return res.text;
  };

  // mahjong: 漢数字（零〜九）＋萬
  const numerals = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  for (let d = 0; d <= 9; d++) {
    const svg = await svgFor("mahjong", d);
    assert.ok(svg.includes(`>${numerals[d]}</text>`), `mahjong ${d}`);
    assert.ok(svg.includes(">萬</text>"), `mahjong ${d} 萬`);
  }

  // segment: 点灯セグメント数（標準7セグメントのパターン）
  const litCounts: Record<number, number> = {
    0: 6,
    1: 2,
    2: 5,
    3: 5,
    4: 4,
    5: 5,
    6: 6,
    7: 3,
    8: 7,
    9: 6,
  };
  for (let d = 0; d <= 9; d++) {
    const svg = await svgFor("segment", d);
    assert.equal((svg.match(/#ff3131/g) || []).length, litCounts[d], `segment ${d}`);
  }

  // dots_f: 白ドットの数 = 3x5フォントの点灯数
  const dotCounts: Record<number, number> = {
    0: 12,
    1: 5,
    2: 11,
    3: 11,
    4: 9,
    5: 11,
    6: 12,
    7: 7,
    8: 13,
    9: 12,
  };
  for (let d = 0; d <= 9; d++) {
    const svg = await svgFor("dots_f", d);
    assert.equal((svg.match(/#ffffff/g) || []).length, dotCounts[d], `dots_f ${d}`);
  }

  // nixie: 数字そのものが管の中に描かれる（輪郭と塗りの2層とも同じ数字）
  for (let d = 0; d <= 9; d++) {
    const svg = await svgFor("nixie", d);
    assert.equal((svg.match(new RegExp(`>${d}</text>`, "g")) || []).length, 2, `nixie ${d}`);
  }
});

test("ranking: remove は metadata が壊れていても削除でき、降順で返す", async () => {
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: "test-secret" };
  const url = "https://example.com/broken-meta";
  const created = await call(
    rankingApp,
    env,
    `/?action=create&url=${encodeURIComponent(url)}&token=${TOKEN}&sortOrder=asc`
  );
  const id = created.json().id as string;
  for (const [name, score] of [
    ["a", 30],
    ["b", 10],
  ] as const) {
    sqlite
      .prepare(
        "INSERT INTO ranking_scores (service_id, name, score, display_score, unique_id, created_at) VALUES (?, ?, ?, NULL, '', datetime('now'))"
      )
      .run(`ranking:${id}:scores`, name, score);
  }
  sqlite.prepare("UPDATE services SET metadata = 'not-json' WHERE id = ?").run(`ranking:${id}`);

  const removed = await call(
    rankingApp,
    env,
    `/?action=remove&url=${encodeURIComponent(url)}&token=${TOKEN}&name=b`
  );
  assert.equal(removed.status, 200);
  assert.deepEqual(
    (removed.json().data.entries as { name: string }[]).map((e) => e.name),
    ["a"]
  );
});
