/**
 * 利用者の識別値の扱い（Issue #34）
 *
 * schema.sql を node:sqlite（メモリ上）に流し、D1 の薄いアダプタ越しに実ルートを叩く。
 *
 * - 識別値はどの応答（JSON / text / SVG）にも webhook にも含まれない
 * - isOwn は自分の投稿だけ true。他人は編集・削除できない
 * - 利用者ごとに変わる応答は共有キャッシュされない
 * - 鍵が変われば識別値が変わる
 * - 鍵がなくても読み取りは動き、識別が要る書き込みは 503（鍵なしの生成はしない）
 */

import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import app from "../index.ts";
import { generateUserHash, sha256Short } from "../lib/core/crypto.ts";

const SCHEMA = readFileSync(new URL("../../schema.sql", import.meta.url), "utf8");
const TOKEN = "owner-token-1";
const SECRET = "test-secret-a";
const PRIVATE = "private, no-store";

function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(SCHEMA);
  const statement = (sql: string, params: SQLInputValue[] = []) => ({
    bind: (...next: SQLInputValue[]) => statement(sql, next),
    // D1 と同じく "now" の二重引用符は文字列として扱う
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
  const storedHashes = () =>
    sqlite
      .prepare("SELECT user_hash FROM bbs_messages UNION SELECT user_hash FROM daily_actions")
      .all()
      .map((row) => String(row.user_hash));
  return { db, sqlite, storedHashes };
}

type Env = { DB: unknown; USER_HASH_SECRET?: string };

// IP ごとのレート制限はテストをまたいで残るので、利用者の IP はテストごとに変える
let lastIp = 0;
const person = (name: string) => ({
  "CF-Connecting-IP": `192.0.2.${++lastIp}`,
  "User-Agent": `${name}-browser`,
});

async function call(env: Env, who: Record<string, string>, path: string, body?: unknown) {
  const init: RequestInit =
    body === undefined
      ? { headers: who }
      : {
          method: "POST",
          headers: { ...who, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        };
  const res = await app.request(path, init, env);
  const text = await res.text();
  return {
    status: res.status,
    cache: res.headers.get("Cache-Control"),
    text,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    json: (): any => JSON.parse(text),
  };
}

function quiet(t: TestContext) {
  return t.mock.method(console, "error", () => {});
}

async function setup(env: Env) {
  const admin = person("admin");
  const ids: Record<string, string> = {};
  for (const service of ["visit", "like", "ranking", "bbs"]) {
    const res = await call(
      env,
      admin,
      `/${service}?action=create&url=https://example.com/${service}&token=${TOKEN}&webhookUrl=https://hook.example/x`
    );
    assert.equal(res.status, 200, res.text);
    ids[service] = res.json().id;
  }
  return ids;
}

const owner = (service: string) => `url=https://example.com/${service}&token=${TOKEN}`;

test("識別値はどの応答にも webhook にも含まれない", async (t) => {
  const ALICE = person("alice");
  const { db, storedHashes } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const outbound: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    outbound.push(String(init.body));
    return new Response("ok");
  });
  const ids = await setup(env);

  const responses: string[] = [];
  const run = async (path: string, body?: unknown) => {
    const res = await call(env, ALICE, path, body);
    assert.equal(res.status, 200, `${path}: ${res.text}`);
    responses.push(res.text);
    return res;
  };

  for (const format of ["json", "text", "image"]) {
    await run(`/visit?action=increment&id=${ids.visit}&format=${format}`);
    await run(`/visit?action=get&id=${ids.visit}&format=${format}`);
    await run(`/like?action=get&id=${ids.like}&format=${format}`);
  }
  await run(`/visit?action=get&${owner("visit")}`);
  await run("/visit?action=batchGet", { ids: [ids.visit] });
  await run(`/like?action=toggle&id=${ids.like}`);
  await run(`/like?action=get&${owner("like")}`);
  await run("/like?action=batchGet", { ids: [ids.like] });
  await run(`/ranking?action=submit&id=${ids.ranking}&score=10`);
  await run(`/ranking?action=get&id=${ids.ranking}`);
  await run(`/ranking?action=get&${owner("ranking")}`);

  const posted = await run(`/bbs?action=post&id=${ids.bbs}&message=hello`);
  const messageId = posted.json().data.messages[0].id;
  await run(`/bbs?action=get&id=${ids.bbs}`);
  await run(`/bbs?action=get&id=${ids.bbs}&format=image`);
  await run(`/bbs?action=get&${owner("bbs")}`);
  await run(`/bbs?action=update&id=${ids.bbs}&messageId=${messageId}&message=edited`);
  await run(`/bbs?action=update&${owner("bbs")}&messageId=${messageId}&message=by-owner`);
  await run(`/bbs?action=update&${owner("bbs")}&title=renamed`);
  await run(`/bbs?action=remove&id=${ids.bbs}&messageId=${messageId}`);

  const hashes = [
    ...storedHashes(),
    await generateUserHash(SECRET, ALICE["CF-Connecting-IP"], ALICE["User-Agent"]),
  ];
  assert.ok(outbound.length >= 4, "webhook が送られている");
  for (const text of [...responses, ...outbound]) {
    assert.doesNotMatch(text, /userHash|user_hash/);
    for (const hash of hashes) assert.ok(!text.includes(hash), text);
  }
});

test("isOwn は自分の投稿だけ true、他人は編集・削除できない", async () => {
  const ALICE = person("alice");
  const BOB = person("bob");
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup({ ...env });
  sqlite.prepare("UPDATE services SET metadata = '{}'").run(); // webhook を外す

  await call(env, ALICE, `/bbs?action=post&id=${ids.bbs}&author=alice&message=a`);
  const posted = await call(env, BOB, `/bbs?action=post&id=${ids.bbs}&author=bob&message=b`);
  const own = (messages: { author: string; isOwn: boolean }[]) =>
    Object.fromEntries(messages.map((m) => [m.author, m.isOwn]));
  assert.deepEqual(own(posted.json().data.messages), { alice: false, bob: true });

  const seen = await call(env, ALICE, `/bbs?action=get&id=${ids.bbs}`);
  const data = seen.json().data;
  assert.deepEqual(own(data.messages), { alice: true, bob: false });
  // 旧 bbs.js の判定式がどの投稿でも成立しないこと
  for (const m of data.messages) assert.equal(m.userHash === data.currentUserHash, false);
  const ownerSeen = await call(env, BOB, `/bbs?action=get&${owner("bbs")}`);
  const ownerData = ownerSeen.json().data;
  assert.deepEqual(own(ownerData.messages), { alice: false, bob: true });
  for (const m of ownerData.messages) {
    assert.equal(m.userHash === ownerData.currentUserHash, false);
  }

  const bobs = data.messages.find((m: { author: string }) => m.author === "bob").id;
  const edit = `/bbs?action=update&id=${ids.bbs}&messageId=${bobs}&message=x`;
  const remove = `/bbs?action=remove&id=${ids.bbs}&messageId=${bobs}`;
  assert.equal((await call(env, ALICE, edit)).status, 403);
  assert.equal((await call(env, ALICE, remove)).status, 403);
  assert.equal((await call(env, BOB, edit)).status, 200);
  assert.equal((await call(env, BOB, remove)).status, 200);
});

// 同じ UA で別 IP / 同じ IP で別 UA は別の利用者
for (const [label, differs] of [
  ["同じ UA で別 IP", "CF-Connecting-IP"],
  ["同じ IP で別 UA", "User-Agent"],
] as const) {
  test(`${label}の利用者は本人扱いされない`, async () => {
    const ALICE = person("alice");
    const OTHER = { ...ALICE, [differs]: person("other")[differs] };
    const { db, sqlite } = makeDb();
    const env = { DB: db, USER_HASH_SECRET: SECRET };
    const ids = await setup(env);
    sqlite.prepare("UPDATE services SET metadata = '{}'").run();
    const posted = await call(env, ALICE, `/bbs?action=post&id=${ids.bbs}&message=hello`);
    const target = `id=${ids.bbs}&messageId=${posted.json().data.messages[0].id}`;

    const seen = await call(env, OTHER, `/bbs?action=get&id=${ids.bbs}`);
    assert.equal(seen.json().data.messages[0].isOwn, false);
    assert.equal((await call(env, OTHER, `/bbs?action=update&${target}&message=x`)).status, 403);
    assert.equal((await call(env, OTHER, `/bbs?action=remove&${target}`)).status, 403);
  });
}

test("メッセージ応答の項目は固定で、識別値の一部も含まない", async () => {
  const ALICE = person("alice");
  const { db, sqlite, storedHashes } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  sqlite.prepare("UPDATE services SET metadata = '{}'").run();

  const posted = await call(
    env,
    ALICE,
    `/bbs?action=post&id=${ids.bbs}&message=hello&standardValue=a&incrementalValue=b&emoteValue=c`
  );
  const target = `id=${ids.bbs}&messageId=${posted.json().data.messages[0].id}`;
  const responses = [
    posted,
    await call(env, ALICE, `/bbs?action=get&id=${ids.bbs}`),
    await call(env, ALICE, `/bbs?action=get&${owner("bbs")}`),
    await call(env, ALICE, `/bbs?action=update&${owner("bbs")}&title=renamed`),
    await call(env, ALICE, `/bbs?action=update&${target}&message=x`),
  ];
  // オーナーの update は利用者を識別しない
  assert.equal(responses[3].json().data.messages[0].isOwn, false);
  const [hash] = storedHashes();
  for (const res of responses) {
    const { messages } = res.json().data;
    assert.equal(messages.length, 1);
    assert.deepEqual(Object.keys(messages[0]).sort(), [
      "author",
      "emoteValue",
      "id",
      "incrementalValue",
      "isOwn",
      "message",
      "standardValue",
      "timestamp",
    ]);
    // 先頭・末尾など 8 桁の断片も現れない
    for (let i = 0; i + 8 <= hash.length; i++) {
      assert.ok(!res.text.includes(hash.slice(i, i + 8)), res.text);
    }
  }
});

test("識別値のない投稿は誰のものでもなく、本人操作は 403", async () => {
  const ALICE = person("alice");
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  sqlite.prepare("UPDATE services SET metadata = '{}'").run();
  const posted = await call(env, ALICE, `/bbs?action=post&id=${ids.bbs}&message=hello`);
  const target = `id=${ids.bbs}&messageId=${posted.json().data.messages[0].id}`;
  sqlite.prepare("UPDATE bbs_messages SET user_hash = NULL").run();

  // 鍵の有無によらず false
  for (const e of [env, { DB: db }]) {
    const seen = await call(e, ALICE, `/bbs?action=get&id=${ids.bbs}`);
    assert.equal(seen.json().data.messages[0].isOwn, false);
  }
  assert.equal((await call(env, ALICE, `/bbs?action=update&${target}&message=x`)).status, 403);
  assert.equal((await call(env, ALICE, `/bbs?action=remove&${target}`)).status, 403);
});

test("別の掲示板の messageId では削除できない", async (t) => {
  const ALICE = person("alice");
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  const other = await call(
    env,
    ALICE,
    `/bbs?action=create&url=https://example.com/other&token=${TOKEN}`
  );
  const otherId = other.json().id;
  const posted = await call(env, ALICE, `/bbs?action=post&id=${ids.bbs}&message=hello`);
  const messageId = posted.json().data.messages[0].id;

  for (const path of [
    `/bbs?action=remove&id=${otherId}&messageId=${messageId}`,
    `/bbs?action=remove&${owner("other")}&messageId=${messageId}`,
  ]) {
    assert.equal((await call(env, ALICE, path)).status, 404, path);
  }
  const left = sqlite.prepare("SELECT COUNT(*) AS n FROM bbs_messages").get();
  assert.equal(left?.n, 1);
});

test("yokoso・sumByPrefix・lookup の応答にも識別値は含まれない", async (t) => {
  const ALICE = person("alice");
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  const { db, storedHashes } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  const responses: string[] = [];
  const run = async (path: string, body?: unknown) => {
    const res = await call(env, ALICE, path, body);
    assert.equal(res.status, 200, `${path}: ${res.text}`);
    responses.push(res.text);
    return res;
  };
  // 保存された識別値がある状態にする
  await run(`/visit?action=increment&id=${ids.visit}`);
  await run(`/like?action=toggle&id=${ids.like}`);
  await run(`/bbs?action=post&id=${ids.bbs}&message=hello`);

  const created = await run(`/yokoso?action=create&${owner("yokoso")}&message=hi`);
  for (const format of ["json", "text", "image"]) {
    await run(`/yokoso?action=get&id=${created.json().id}&format=${format}`);
  }
  await run(`/yokoso?action=get&${owner("yokoso")}`);
  await run(`/yokoso?action=update&${owner("yokoso")}&message=hello`);
  for (const service of ["visit", "like"]) {
    await run(`/${service}?action=sumByPrefix&prefix=${ids[service].slice(0, 3)}`);
  }
  for (const service of ["visit", "like", "ranking", "bbs", "yokoso"]) {
    await run(`/${service}?action=lookup&${owner(service)}`);
    await run(`/${service}?action=batchLookup`, {
      urls: [`https://example.com/${service}`],
      token: TOKEN,
    });
  }

  const hashes = storedHashes();
  assert.ok(hashes.length > 0);
  for (const text of responses) {
    assert.doesNotMatch(text, /userHash|user_hash/i);
    for (const hash of hashes) assert.ok(!text.includes(hash), text);
  }
});

test("CORS: 読み取りはどの origin にも開き、資格情報つきは許可しない", async () => {
  const ALICE = person("alice");
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  sqlite.prepare("UPDATE services SET metadata = '{}'").run();
  const cors = async (path: string, origin: string, init: RequestInit = {}) => {
    const headers = { ...ALICE, Origin: origin, "Content-Type": "application/json" };
    const res = await app.request(path, { ...init, headers }, env);
    assert.equal(res.headers.get("Access-Control-Allow-Credentials"), null, path);
    return res.headers.get("Access-Control-Allow-Origin");
  };
  const third = "https://third.example";
  const admin = "https://nostalgic.llll-ll.com";
  const get = `/bbs?action=get&id=${ids.bbs}`;
  assert.equal(await cors(get, third), "*");
  assert.equal(await cors(get, third, { method: "OPTIONS" }), "*");
  assert.equal(
    await cors("/like?action=batchGet", third, {
      method: "POST",
      body: JSON.stringify({ ids: [ids.like] }),
    }),
    "*"
  );
  // それ以外の POST は管理 UI の origin だけ
  assert.equal(await cors(get, third, { method: "POST", body: "{}" }), null);
  assert.equal(await cors(get, admin, { method: "POST", body: "{}" }), admin);
});

test("利用者ごとに変わる応答は共有キャッシュされない", async () => {
  const ALICE = person("alice");
  const { db, sqlite } = makeDb();
  const env = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(env);
  sqlite.prepare("UPDATE services SET metadata = '{}'").run();

  for (const path of [
    `/visit?action=increment&id=${ids.visit}`,
    `/like?action=get&id=${ids.like}`,
    `/like?action=get&${owner("like")}`,
    `/like?action=toggle&id=${ids.like}`,
    `/bbs?action=post&id=${ids.bbs}&message=hello`,
    `/bbs?action=get&id=${ids.bbs}`,
    `/bbs?action=get&${owner("bbs")}`,
    `/bbs?action=update&${owner("bbs")}&title=renamed`,
  ]) {
    assert.equal((await call(env, ALICE, path)).cache, PRIVATE, path);
  }
  const messages = (await call(env, ALICE, `/bbs?action=get&id=${ids.bbs}`)).json().data.messages;
  const target = `id=${ids.bbs}&messageId=${messages[0].id}`;
  for (const path of [`/bbs?action=update&${target}&message=x`, `/bbs?action=remove&${target}`]) {
    assert.equal((await call(env, ALICE, path)).cache, PRIVATE, path);
  }
  assert.equal(
    (await call(env, ALICE, "/like?action=batchGet", { ids: [ids.like] })).cache,
    PRIVATE
  );
  // 画像は利用者で変わらないので従来どおり
  for (const path of [
    `/visit?action=increment&id=${ids.visit}&format=image`,
    `/like?action=get&id=${ids.like}&format=image`,
    `/bbs?action=get&id=${ids.bbs}&format=image`,
  ]) {
    assert.equal((await call(env, ALICE, path)).cache, "no-cache", path);
  }
});

test("識別値は鍵に依存し、鍵が変われば変わる", async () => {
  const args = ["192.0.2.1", "ua", "2026-01-01"] as const;
  const a = await generateUserHash("key-a", ...args);
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(await generateUserHash("key-a", ...args), a);
  assert.notEqual(await generateUserHash("key-b", ...args), a);
  assert.notEqual(a, await sha256Short(args.join(":"), 16));
  assert.notEqual(await generateUserHash("key-a", "192.0.2.1", "ua", "2026-01-02"), a);
  await assert.rejects(generateUserHash("", ...args));
});

test("自動プレイヤー名は同じ利用者なら同じで、鍵が変われば変わる", async () => {
  const ALICE = person("alice");
  const names = async (secret: string) => {
    const { db, sqlite } = makeDb();
    const env = { DB: db, USER_HASH_SECRET: secret };
    const ids = await setup(env);
    sqlite.prepare("UPDATE services SET metadata = '{}'").run();
    const res = await call(env, ALICE, `/ranking?action=submit&id=${ids.ranking}&score=1`);
    return res.json().data.entries[0].name as string;
  };
  const a = await names("key-a");
  assert.match(a, /^[A-Za-z]+\d{3}$/);
  assert.equal(await names("key-a"), a);
  assert.notEqual(await names("key-b"), a);
});

test("鍵が未設定: 読み取りは動き、識別が要る書き込みは 503 で何も保存しない", async (t) => {
  const ALICE = person("alice");
  const logged = quiet(t);
  const { db, sqlite, storedHashes } = makeDb();
  const ready = { DB: db, USER_HASH_SECRET: SECRET };
  const ids = await setup(ready);
  sqlite.prepare("UPDATE services SET metadata = '{}'").run();
  const posted = await call(ready, ALICE, `/bbs?action=post&id=${ids.bbs}&message=hello`);
  const messageId = posted.json().data.messages[0].id;
  const before = storedHashes();

  for (const env of [{ DB: db }, { DB: db, USER_HASH_SECRET: "" }]) {
    for (const path of [
      `/visit?action=increment&id=${ids.visit}`,
      `/like?action=toggle&id=${ids.like}`,
      `/ranking?action=submit&id=${ids.ranking}&score=1`,
      `/bbs?action=post&id=${ids.bbs}&message=x`,
      `/bbs?action=update&id=${ids.bbs}&messageId=${messageId}&message=x`,
      `/bbs?action=remove&id=${ids.bbs}&messageId=${messageId}`,
    ]) {
      assert.equal((await call(env, ALICE, path)).status, 503, path);
    }
    assert.deepEqual(storedHashes(), before);

    for (const path of [
      `/visit?action=get&id=${ids.visit}`,
      `/visit?action=get&id=${ids.visit}&format=image`,
      `/like?action=get&id=${ids.like}`,
      `/ranking?action=get&id=${ids.ranking}`,
      `/bbs?action=get&id=${ids.bbs}&format=image`,
    ]) {
      assert.equal((await call(env, ALICE, path)).status, 200, path);
    }
    const liked = await call(env, ALICE, "/like?action=batchGet", { ids: [ids.like] });
    assert.equal(liked.json().data[ids.like].liked, false);
    const bbs = await call(env, ALICE, `/bbs?action=get&id=${ids.bbs}`);
    assert.equal(bbs.json().data.messages[0].isOwn, false);
  }
  assert.ok(logged.mock.callCount() > 0, "鍵がないことはログに残る");

  // オーナー操作はトークン認証なので鍵がなくても動く
  const removed = await call(
    { DB: db },
    ALICE,
    `/bbs?action=remove&${owner("bbs")}&messageId=${messageId}`
  );
  assert.equal(removed.status, 200);
});
