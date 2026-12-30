/**
 * Visit (Counter) API Routes
 *
 * 全アクション GET / POST 両対応。GET は query パラメータ、POST は JSON body
 * （query フォールバックあり、body 優先）。batch 系のみ配列を body で受けるため POST 専用。
 *
 * GET/POST /?action=get          - Read (public: id / owner: url + token)
 * GET/POST /?action=lookup       - Owner URL lookup (url, token) - lightweight id check
 * GET/POST /?action=increment    - Increment counter (by id)
 * GET/POST /?action=sumByPrefix  - Sum counters by prefix
 * GET/POST /?action=create       - Create a new counter (url, token, webhookUrl?)
 * GET/POST /?action=update       - Update counter settings (url, token, value?, webhookUrl?)
 * GET/POST /?action=set          - Set counter value (deprecated, use update) (url, token, value)
 * GET/POST /?action=delete       - Delete counter (url, token)
 * POST     /?action=batchCreate  - Batch create (body: token, items)
 * POST     /?action=batchGet     - Batch get (body: ids)
 * POST     /?action=batchLookup  - Owner URL lookup (body: urls, token) - ordered lightweight id checks
 * POST     /?action=batchSumByPrefix - Sums for multiple prefixes (body: prefixes)
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { hashToken, verifyToken, validateOwnerToken } from "../lib/core/auth.ts";
import { generatePublicId } from "../lib/core/id.ts";
import {
  getViewerHash,
  IDENTITY_UNAVAILABLE_ERROR,
  PER_VIEWER_HEADERS,
  type ViewerBindings,
} from "../lib/core/viewer.ts";
import { getTodayDateString, getYesterdayDateString, getDateRange } from "../lib/core/db.ts";
import { DEFAULT_THEME, URL_CONST } from "../lib/core/constants.ts";
import { chunkArray, BATCH_GET_CHUNK_SIZE } from "../lib/core/batch.ts";
import { sendWebHook, WebHookMessages } from "../lib/core/webhook.ts";
import { runCreateBatch, AlreadyExistsError } from "../lib/core/storage.ts";
import { batchLookupServices, lookupService, MAX_LOOKUP_BATCH_SIZE } from "../lib/core/lookup.ts";
import {
  sumByPrefixes,
  PREFIX_PATTERN,
  MAX_SUM_PREFIX_BATCH_SIZE,
  MAX_SUM_PREFIX_LENGTH,
  hasNestedPrefix,
} from "../lib/core/sum.ts";

type Bindings = ViewerBindings & { DB: D1Database };

type CounterRecord = {
  id: string;
};

const app = new Hono<{ Bindings: Bindings }>();

// === Schemas ===
const _CreateSchema = z.object({
  url: z.string().url().startsWith(URL_CONST.REQUIRED_PROTOCOL),
  token: z.string().min(8).max(16),
  webhookUrl: z.string().url().optional(),
});

// === Helper Functions ===

async function getCounterByUrl(db: D1Database, url: string) {
  const mapping = await db
    .prepare("SELECT service_id FROM url_mappings WHERE type = ? AND url = ?")
    .bind("counter", url)
    .first<{ service_id: string }>();

  if (!mapping) return null;

  return db
    .prepare("SELECT * FROM services WHERE id = ?")
    .bind(`counter:${mapping.service_id}`)
    .first();
}

async function getCounterById(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM services WHERE id = ?").bind(`counter:${id}`).first();
}

async function getTotalCount(db: D1Database, id: string): Promise<number> {
  const row = await db
    .prepare("SELECT total FROM counters WHERE service_id = ?")
    .bind(`counter:${id}:total`)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

async function getDailyCount(db: D1Database, id: string, date: string): Promise<number> {
  const row = await db
    .prepare("SELECT count FROM counter_daily WHERE service_id = ? AND date = ?")
    .bind(`counter:${id}`, date)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

async function getPeriodCount(db: D1Database, id: string, days: number): Promise<number> {
  const dates = getDateRange(days);
  const startDate = dates[dates.length - 1];
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(count), 0) as total FROM counter_daily WHERE service_id = ? AND date >= ?"
    )
    .bind(`counter:${id}`, startDate)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

async function getCounterData(db: D1Database, id: string) {
  const [total, today, yesterday, week, month] = await Promise.all([
    getTotalCount(db, id),
    getDailyCount(db, id, getTodayDateString()),
    getDailyCount(db, id, getYesterdayDateString()),
    getPeriodCount(db, id, 7),
    getPeriodCount(db, id, 30),
  ]);
  return { id, total, today, yesterday, week, month };
}

type CounterData = Awaited<ReturnType<typeof getCounterData>>;

function stripCounterTotalServiceId(serviceId: string): string {
  return serviceId.replace(/^counter:/, "").replace(/:total$/, "");
}

function stripCounterServiceId(serviceId: string): string {
  return serviceId.replace(/^counter:/, "");
}

/** Verify owner token against DB */
async function verifyOwnerToken(
  db: D1Database,
  serviceId: string,
  token: string
): Promise<boolean> {
  const row = await db
    .prepare("SELECT token_hash FROM owner_tokens WHERE service_id = ?")
    .bind(serviceId)
    .first<{ token_hash: string }>();
  if (!row) return false;
  return await verifyToken(token, row.token_hash);
}

// === Routes ===
//
// 「URL を組み立てるだけで全操作できる」昔の Web の再現がプロダクト思想のため、
// 書き込み系アクションも GET（query パラメータ）で動く。POST では JSON body の
// パラメータが query より優先される（管理 Web UI が使用）。
// batch 系（batchGet / batchCreate / batchLookup / batchSumByPrefix）だけは配列を JSON body で受ける設計のため POST 専用。

type AppContext = Context<{ Bindings: Bindings }>;

async function handleVisitAction(c: AppContext) {
  const action = c.req.query("action");
  const db = c.env.DB;

  let body: Record<string, unknown> = {};
  if (c.req.method === "POST") {
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
  }

  // body 優先・query フォールバック（GET では常に query から取る）
  const getParam = (name: string): string | undefined => {
    const val = body[name];
    if (typeof val === "string") return val;
    if (typeof val === "number") return String(val);
    return c.req.query(name);
  };

  // INCREMENT (<img> タグからの GET 呼び出しが主)
  if (action === "increment") {
    const id = getParam("id");
    const format = getParam("format") || "json";
    const theme = getParam("theme") || DEFAULT_THEME;
    const type = getParam("type") || "total";
    const digits = getParam("digits");

    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }

    const counter = await getCounterById(db, id);
    if (!counter) {
      return c.json({ error: "Counter not found" }, 404);
    }

    // Generate user hash for duplicate prevention
    const userHash = await getViewerHash(c);
    if (!userHash) {
      return c.json({ error: IDENTITY_UNAVAILABLE_ERROR }, 503);
    }
    const today = getTodayDateString();

    // Check if already visited today
    const visited = await db
      .prepare(
        "SELECT 1 FROM daily_actions WHERE service_id = ? AND user_hash = ? AND date = ? AND action_type = ?"
      )
      .bind(`counter:${id}`, userHash, today, "visit")
      .first();

    if (!visited) {
      // Mark visit and increment
      await db.batch([
        db
          .prepare(
            "INSERT INTO daily_actions (service_id, user_hash, date, action_type, value) VALUES (?, ?, ?, ?, ?)"
          )
          .bind(`counter:${id}`, userHash, today, "visit", "1"),
        db
          .prepare(
            "INSERT INTO counters (service_id, total) VALUES (?, 1) ON CONFLICT(service_id) DO UPDATE SET total = total + 1"
          )
          .bind(`counter:${id}:total`),
        db
          .prepare(
            "INSERT INTO counter_daily (service_id, date, count) VALUES (?, ?, 1) ON CONFLICT(service_id, date) DO UPDATE SET count = count + 1"
          )
          .bind(`counter:${id}`, today),
      ]);
    }

    const data = await getCounterData(db, id);

    // WebHook送信（非同期、エラーは無視）- 新規訪問時のみ
    if (!visited) {
      const metadata = JSON.parse((counter as { metadata: string }).metadata || "{}");
      if (metadata.webhookUrl) {
        sendWebHook(
          metadata.webhookUrl,
          "counter.increment",
          WebHookMessages.counter.increment(data.total),
          data
        );
      }
    }

    // 画像形式で返す場合
    if (format === "image") {
      const value = data[type as keyof typeof data] ?? data.total;
      const displayValue = digits ? String(value).padStart(Number(digits), "0") : String(value);
      const svg = isImageTheme(theme as string)
        ? generateImageCounterSVG(displayValue, theme as string)
        : generateCounterSVG(displayValue, theme as string);
      return c.body(svg, 200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "no-cache",
      });
    }

    // テキスト形式で返す場合
    if (format === "text") {
      const value = data[type as keyof typeof data] ?? data.total;
      const displayValue = digits ? String(value).padStart(Number(digits), "0") : String(value);
      return c.text(displayValue);
    }

    return c.json(
      { success: true, data: { ...data, duplicate: !!visited } },
      200,
      PER_VIEWER_HEADERS
    );
  }

  // GET (owner mode: url + token / public mode: id)
  if (action === "get") {
    const url = getParam("url");
    const token = getParam("token");

    // Owner mode (url + token) - returns settings including webhookUrl
    if (url && token) {
      const counter = await getCounterByUrl(db, url);
      if (!counter) {
        return c.json({ error: "Counter not found" }, 404);
      }

      const counterId = (counter as CounterRecord).id.replace("counter:", "");
      const isOwner = await verifyOwnerToken(db, `counter:${counterId}`, token);

      if (!isOwner) {
        return c.json({ error: "Invalid token" }, 403);
      }

      const data = await getCounterData(db, counterId);
      const metadata = JSON.parse((counter as { metadata: string }).metadata || "{}");
      return c.json({
        success: true,
        data: {
          ...data,
          url,
          settings: {
            webhookUrl: metadata.webhookUrl || null,
          },
        },
      });
    }

    const id = getParam("id");
    const type = (getParam("type") || "total") as keyof ReturnType<
      typeof getCounterData
    > extends Promise<infer T>
      ? keyof T
      : never;
    const format = getParam("format") || "json";
    const theme = getParam("theme") || DEFAULT_THEME;
    const digits = getParam("digits");

    // Public mode (by id)
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }

    const counter = await getCounterById(db, id);
    if (!counter) {
      return c.json({ error: "Counter not found" }, 404);
    }

    const data = await getCounterData(db, id);
    const value = data[type as keyof typeof data] ?? data.total;

    if (format === "text") {
      const displayValue = digits ? String(value).padStart(Number(digits), "0") : String(value);
      return c.text(displayValue);
    }

    if (format === "image") {
      const displayValue = digits ? String(value).padStart(Number(digits), "0") : String(value);
      const svg = isImageTheme(theme as string)
        ? generateImageCounterSVG(displayValue, theme as string)
        : generateCounterSVG(displayValue, theme as string);
      return c.body(svg, 200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "no-cache",
      });
    }

    return c.json({ success: true, data });
  }

  // LOOKUP (owner URL lookup - lightweight id check, no counter values payload)
  if (action === "lookup") {
    const url = getParam("url");
    const token = getParam("token");

    if (!url || !token) {
      return c.json({ error: "url and token are required for lookup" }, 400);
    }

    const data = await lookupService(db, "counter", url, token);
    return c.json({ success: true, data });
  }

  // BATCH LOOKUP (POST 専用: urls 配列を JSON body で受ける)
  if (action === "batchLookup") {
    if (c.req.method !== "POST") {
      return c.json({ error: "batchLookup requires POST with a JSON body" }, 400);
    }

    const urls = body.urls;
    const token = getParam("token");

    if (!Array.isArray(urls) || urls.some((url) => typeof url !== "string")) {
      return c.json({ error: "urls must be an array of strings" }, 400);
    }
    if (urls.length > MAX_LOOKUP_BATCH_SIZE) {
      return c.json({ error: `Maximum ${MAX_LOOKUP_BATCH_SIZE} urls per request` }, 400);
    }
    if (!token) {
      return c.json({ error: "token is required for batchLookup" }, 400);
    }

    const data = await batchLookupServices(db, "counter", urls, token);
    return c.json({ success: true, data });
  }

  // SUM BY PREFIX
  if (action === "sumByPrefix") {
    const prefix = getParam("prefix");
    if (!prefix) {
      return c.json({ error: "prefix is required" }, 400);
    }
    if (!PREFIX_PATTERN.test(prefix)) {
      return c.json({ error: "Invalid prefix format" }, 400);
    }

    const totals = await sumByPrefixes(db, "counter", [prefix]);
    return c.json({ success: true, total: totals[prefix] ?? 0 });
  }

  // BATCH SUM BY PREFIX (POST only)
  if (action === "batchSumByPrefix") {
    if (c.req.method !== "POST") {
      return c.json({ error: "batchSumByPrefix requires POST with a JSON body" }, 400);
    }

    // 本文が JSON の null でも 400 にする
    const prefixes = body?.prefixes;

    if (!Array.isArray(prefixes) || prefixes.length === 0) {
      return c.json({ error: "prefixes array is required and must not be empty" }, 400);
    }
    if (prefixes.length > MAX_SUM_PREFIX_BATCH_SIZE) {
      return c.json({ error: `Maximum ${MAX_SUM_PREFIX_BATCH_SIZE} prefixes per request` }, 400);
    }
    for (const prefix of prefixes) {
      if (
        typeof prefix !== "string" ||
        !PREFIX_PATTERN.test(prefix) ||
        prefix.length > MAX_SUM_PREFIX_LENGTH
      ) {
        // オブジェクトは文字列化で例外になり得るので、型名だけを返す
        const shown =
          typeof prefix === "string" || typeof prefix === "number" ? prefix : typeof prefix;
        return c.json({ error: `Invalid prefix format: ${shown}` }, 400);
      }
    }
    if (hasNestedPrefix(prefixes as string[])) {
      return c.json({ error: "prefixes must not overlap" }, 400);
    }

    const data = await sumByPrefixes(db, "counter", prefixes as string[]);
    return c.json({ success: true, data });
  }

  // CREATE
  if (action === "create") {
    const url = getParam("url");
    const token = getParam("token");
    const webhookUrl = getParam("webhookUrl");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    if (!validateOwnerToken(token)) {
      return c.json({ error: "Token must be 8-16 characters" }, 400);
    }

    // Check if already exists
    const existing = await getCounterByUrl(db, url);
    if (existing) {
      return c.json({ error: "Counter already exists for this URL" }, 400);
    }

    // Generate IDs
    const publicId = await generatePublicId(url);
    const hashedToken = await hashToken(token);

    // Create counter
    try {
      await runCreateBatch(
        db,
        [
          db
            .prepare(
              'INSERT INTO services (id, type, url, metadata, created_at) VALUES (?, ?, ?, ?, datetime("now"))'
            )
            .bind(`counter:${publicId}`, "counter", url, JSON.stringify({ webhookUrl })),
          db
            .prepare("INSERT INTO url_mappings (type, url, service_id) VALUES (?, ?, ?)")
            .bind("counter", url, publicId),
          db
            .prepare("INSERT INTO owner_tokens (service_id, token_hash) VALUES (?, ?)")
            .bind(`counter:${publicId}`, hashedToken),
          db
            .prepare("INSERT INTO counters (service_id, total) VALUES (?, 0)")
            .bind(`counter:${publicId}:total`),
        ],
        "Counter already exists for this URL"
      );
    } catch (err) {
      if (err instanceof AlreadyExistsError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }

    return c.json({
      success: true,
      id: publicId,
      url,
      message: "Counter created successfully",
    });
  }

  // UPDATE (owner only) - update value and/or settings
  if (action === "update") {
    const url = getParam("url");
    const token = getParam("token");
    const value = getParam("value");
    const webhookUrl = getParam("webhookUrl");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    if (value === undefined && webhookUrl === undefined) {
      return c.json({ error: "At least one of value or webhookUrl is required" }, 400);
    }

    const counter = await getCounterByUrl(db, url);
    if (!counter) {
      return c.json({ error: "Counter not found" }, 404);
    }

    const id = (counter as CounterRecord).id.replace("counter:", "");
    const isOwner = await verifyOwnerToken(db, `counter:${id}`, token);

    if (!isOwner) {
      return c.json({ error: "Invalid token" }, 403);
    }

    const statements: D1PreparedStatement[] = [];

    // Update value if provided
    if (value !== undefined) {
      const numValue = Number(value);
      if (isNaN(numValue) || numValue < 0) {
        return c.json({ error: "Value must be a non-negative number" }, 400);
      }
      statements.push(
        db
          .prepare(
            "INSERT INTO counters (service_id, total) VALUES (?, ?) ON CONFLICT(service_id) DO UPDATE SET total = ?"
          )
          .bind(`counter:${id}:total`, numValue, numValue)
      );
    }

    // Update webhookUrl if provided
    if (webhookUrl !== undefined) {
      const currentMetadata = JSON.parse((counter as { metadata: string }).metadata || "{}");
      const newMetadata = {
        ...currentMetadata,
        webhookUrl: webhookUrl === "" ? null : webhookUrl,
      };
      statements.push(
        db
          .prepare("UPDATE services SET metadata = ? WHERE id = ?")
          .bind(JSON.stringify(newMetadata), `counter:${id}`)
      );
    }

    if (statements.length > 0) {
      await db.batch(statements);
    }

    const data = await getCounterData(db, id);
    return c.json({ success: true, data });
  }

  // SET (owner only) - deprecated, use update instead
  if (action === "set") {
    const url = getParam("url");
    const token = getParam("token");
    const value = getParam("value");

    if (!url || !token || value === undefined) {
      return c.json({ error: "url, token, and value are required" }, 400);
    }

    const counter = await getCounterByUrl(db, url);
    if (!counter) {
      return c.json({ error: "Counter not found" }, 404);
    }

    // Verify ownership
    const id = (counter as CounterRecord).id.replace("counter:", "");
    const isOwner = await verifyOwnerToken(db, `counter:${id}`, token);

    if (!isOwner) {
      return c.json({ error: "Invalid token" }, 403);
    }

    const numValue = Number(value);
    if (isNaN(numValue) || numValue < 0) {
      return c.json({ error: "Value must be a non-negative number" }, 400);
    }

    await db
      .prepare(
        "INSERT INTO counters (service_id, total) VALUES (?, ?) ON CONFLICT(service_id) DO UPDATE SET total = ?"
      )
      .bind(`counter:${id}:total`, numValue, numValue)
      .run();

    const data = await getCounterData(db, id);
    return c.json({ success: true, data });
  }

  // DELETE (owner only)
  if (action === "delete") {
    const url = getParam("url");
    const token = getParam("token");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    const counter = await getCounterByUrl(db, url);
    if (!counter) {
      return c.json({ error: "Counter not found" }, 404);
    }

    const id = (counter as CounterRecord).id.replace("counter:", "");
    const isOwner = await verifyOwnerToken(db, `counter:${id}`, token);

    if (!isOwner) {
      return c.json({ error: "Invalid token" }, 403);
    }

    await db.batch([
      db.prepare("DELETE FROM services WHERE id = ?").bind(`counter:${id}`),
      db.prepare("DELETE FROM url_mappings WHERE type = ? AND url = ?").bind("counter", url),
      db.prepare("DELETE FROM owner_tokens WHERE service_id = ?").bind(`counter:${id}`),
      db.prepare("DELETE FROM counters WHERE service_id LIKE ?").bind(`counter:${id}%`),
      db.prepare("DELETE FROM counter_daily WHERE service_id = ?").bind(`counter:${id}`),
      db.prepare("DELETE FROM daily_actions WHERE service_id = ?").bind(`counter:${id}`),
    ]);

    return c.json({ success: true, message: "Counter deleted" });
  }

  // BATCH CREATE (POST 専用: items 配列を JSON body で受ける)
  if (action === "batchCreate") {
    if (c.req.method !== "POST") {
      return c.json({ error: "batchCreate requires POST with a JSON body" }, 400);
    }

    const token = body.token as string | undefined;
    const items = body.items as Array<{ id: string; url: string }> | undefined;

    if (!token || !validateOwnerToken(token)) {
      return c.json({ error: "Valid token is required" }, 400);
    }

    if (!Array.isArray(items) || items.length === 0) {
      return c.json({ error: "items array is required and must not be empty" }, 400);
    }

    const MAX_BATCH_SIZE = 100;
    if (items.length > MAX_BATCH_SIZE) {
      return c.json({ error: `Maximum ${MAX_BATCH_SIZE} items per request` }, 400);
    }

    const validIdPattern = /^[a-zA-Z0-9_-]+$/;
    for (const item of items) {
      if (!item.id || !item.url) {
        return c.json({ error: "Each item must have id and url" }, 400);
      }
      if (!validIdPattern.test(item.id) || item.id.length > 128) {
        return c.json({ error: `Invalid id format: ${item.id}` }, 400);
      }
      if (!item.url.startsWith(URL_CONST.REQUIRED_PROTOCOL)) {
        return c.json(
          { error: `URL must start with ${URL_CONST.REQUIRED_PROTOCOL}: ${item.url}` },
          400
        );
      }
    }

    const hashedToken = await hashToken(token);
    let created = 0;
    let skipped = 0;

    for (const item of items) {
      const existingById = await getCounterById(db, item.id);
      if (existingById) {
        skipped++;
        continue;
      }
      const existingByUrl = await getCounterByUrl(db, item.url);
      if (existingByUrl) {
        skipped++;
        continue;
      }

      const metadata = JSON.stringify({ webhookUrl: null });

      try {
        await runCreateBatch(
          db,
          [
            db
              .prepare(
                'INSERT INTO services (id, type, url, metadata, created_at) VALUES (?, ?, ?, ?, datetime("now"))'
              )
              .bind(`counter:${item.id}`, "counter", item.url, metadata),
            db
              .prepare("INSERT INTO url_mappings (type, url, service_id) VALUES (?, ?, ?)")
              .bind("counter", item.url, item.id),
            db
              .prepare("INSERT INTO owner_tokens (service_id, token_hash) VALUES (?, ?)")
              .bind(`counter:${item.id}`, hashedToken),
            db
              .prepare("INSERT INTO counters (service_id, total) VALUES (?, 0)")
              .bind(`counter:${item.id}:total`),
          ],
          `Counter already exists: ${item.id}`
        );
      } catch (err) {
        // 事前チェックと INSERT の間の競合は skip 扱い（既存の skip 意味論に合わせる）
        if (err instanceof AlreadyExistsError) {
          skipped++;
          continue;
        }
        throw err;
      }
      created++;
    }

    return c.json({ success: true, created, skipped });
  }

  // BATCH GET (POST 専用: ids 配列を JSON body で受ける)
  if (action === "batchGet") {
    if (c.req.method !== "POST") {
      return c.json({ error: "batchGet requires POST with a JSON body" }, 400);
    }

    const ids = body.ids as string[] | undefined;

    if (!Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: "ids array is required and must not be empty" }, 400);
    }

    // 上限チェック（パフォーマンス保護）
    const MAX_BATCH_SIZE = 1000;
    if (ids.length > MAX_BATCH_SIZE) {
      return c.json({ error: `Maximum ${MAX_BATCH_SIZE} ids per request` }, 400);
    }

    // IDバリデーション（英数字とハイフンのみ許可）
    const validIdPattern = /^[a-zA-Z0-9_-]+$/;
    for (const id of ids) {
      if (!validIdPattern.test(id)) {
        return c.json({ error: `Invalid id format: ${id}` }, 400);
      }
    }

    const uniqueIds = [...new Set(ids)];

    const today = getTodayDateString();
    const yesterday = getYesterdayDateString();
    const weekStart = getDateRange(7).at(-1) || today;
    const monthStart = getDateRange(30).at(-1) || today;

    // 結果をIDでマップ（存在しない ID も 0 で含める）
    const data: Record<string, CounterData> = {};
    for (const id of uniqueIds) {
      data[id] = { id, total: 0, today: 0, yesterday: 0, week: 0, month: 0 };
    }

    // D1 (SQLite) は 1 ステートメントあたり 100 バインド変数までしか許可しない。
    // dailyQuery は IN(...N...) + 1 固定列で N+1 バインドになるため、ids を内部で
    // サブチャンクして各チャンクごとにクエリし、結果をマージする（直列実行）。
    const idChunks = chunkArray(uniqueIds, BATCH_GET_CHUNK_SIZE);
    for (const chunk of idChunks) {
      // service_idのリストを構築
      const totalServiceIds = chunk.map((id) => `counter:${id}:total`);
      const dailyServiceIds = chunk.map((id) => `counter:${id}`);

      // D1はIN句のプレースホルダを動的に構築する必要がある
      const totalPlaceholders = totalServiceIds.map(() => "?").join(",");
      const dailyPlaceholders = dailyServiceIds.map(() => "?").join(",");
      const totalsQuery = `SELECT service_id, total FROM counters WHERE service_id IN (${totalPlaceholders})`;
      const dailyQuery = `SELECT service_id, date, count FROM counter_daily WHERE service_id IN (${dailyPlaceholders}) AND date >= ?`;

      const [totalsResult, dailyResult] = await Promise.all([
        db
          .prepare(totalsQuery)
          .bind(...totalServiceIds)
          .all<{ service_id: string; total: number }>(),
        db
          .prepare(dailyQuery)
          .bind(...dailyServiceIds, monthStart)
          .all<{ service_id: string; date: string; count: number }>(),
      ]);

      for (const row of totalsResult.results || []) {
        // "counter:xxx:total" から "xxx" を抽出
        const id = stripCounterTotalServiceId(row.service_id);
        data[id] = {
          ...(data[id] || { id, today: 0, yesterday: 0, week: 0, month: 0 }),
          total: row.total,
        };
      }

      for (const row of dailyResult.results || []) {
        const id = stripCounterServiceId(row.service_id);
        const item = data[id] || { id, total: 0, today: 0, yesterday: 0, week: 0, month: 0 };
        if (row.date === today) {
          item.today += row.count;
        }
        if (row.date === yesterday) {
          item.yesterday += row.count;
        }
        if (row.date >= weekStart) {
          item.week += row.count;
        }
        item.month += row.count;
        data[id] = item;
      }
    }

    return c.json({ success: true, data });
  }

  return c.json(
    {
      error:
        "Invalid action. Use: get, lookup, increment, sumByPrefix, create, update, set, delete (GET or POST), batchGet, batchCreate, batchLookup, batchSumByPrefix (POST only)",
    },
    400
  );
}

app.get("/", handleVisitAction);
app.post("/", handleVisitAction);

// === SVG Generator ===
function generateCounterSVG(value: string, theme: string): string {
  // Shields.io風のgithubテーマ
  if (theme === "github") {
    return generateShieldsBadgeSVG("visitors", value, "#4c1");
  }

  const themes: Record<string, { bg: string; text: string; border: string }> = {
    light: { bg: "#ffffff", text: "#333333", border: "#cccccc" },
    dark: { bg: "#1a1a2e", text: "#eaeaea", border: "#4a4a6a" },
    retro: { bg: "#000000", text: "#00ff00", border: "#00ff00" },
    kawaii: { bg: "#e0f7fa", text: "#ff69b4", border: "#ff69b4" },
    mom: { bg: "#98fb98", text: "#2d4a2b", border: "#2d4a2b" },
    final: { bg: "#0000ff", text: "#ffffff", border: "#ffffff" },
  };

  const t = themes[theme] || themes.dark;
  const width = Math.max(60, value.length * 12 + 20);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="28">
  <rect width="100%" height="100%" fill="${t.bg}" stroke="${t.border}" stroke-width="1"/>
  <text x="50%" y="50%" dy="0.35em" text-anchor="middle"
        fill="${t.text}" font-family="'BIZ UDGothic', monospace" font-size="14" font-weight="bold">${value}</text>
</svg>`;
}

// Shields.io風バッジSVG生成
function generateShieldsBadgeSVG(label: string, value: string, valueColor: string): string {
  const labelWidth = label.length * 6 + 6;
  const valueWidth = Math.max(value.length * 7 + 10, 30);
  const totalWidth = labelWidth + valueWidth;
  const height = 20;
  const labelBg = "#555";
  const textColor = "#fff";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}">
  <linearGradient id="smooth" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="round">
    <rect width="${totalWidth}" height="${height}" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#round)">
    <rect width="${labelWidth}" height="${height}" fill="${labelBg}"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="${height}" fill="${valueColor}"/>
    <rect width="${totalWidth}" height="${height}" fill="url(#smooth)"/>
  </g>
  <g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${label}</text>
    <text x="${labelWidth / 2}" y="14" fill="${textColor}">${label}</text>
    <text x="${labelWidth + valueWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${value}</text>
    <text x="${labelWidth + valueWidth / 2}" y="14" fill="${textColor}">${value}</text>
  </g>
</svg>`;
}

// === Image Theme Definitions ===
// 各テーマの数字は、docs/development/counter-image-system.md の仕様どおり
// SVG の図形・文字としてコード内で描画する（外部画像データは使わない）。

type ImageThemeConfig = {
  width: number;
  height: number;
  renderDigit: (digit: string) => string;
};

// --- mahjong: 麻雀牌（萬子）。アイボリーの牌に赤い漢数字＋黒い「萬」 ---
const MAHJONG_NUMERALS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function renderMahjongDigit(digit: string): string {
  const numeral = MAHJONG_NUMERALS[Number(digit)] ?? "";
  return `<rect x="1.5" y="1.5" width="29" height="37" rx="4" fill="#fffaf0" stroke="#8a8a7a" stroke-width="1"/>
<rect x="4.5" y="4.5" width="23" height="31" rx="2" fill="none" stroke="#d8d2bd" stroke-width="0.75"/>
<text x="16" y="18" text-anchor="middle" font-family="'Hiragino Mincho ProN', 'Yu Mincho', serif" font-size="13" font-weight="bold" fill="#c0271c">${numeral}</text>
<text x="16" y="34" text-anchor="middle" font-family="'Hiragino Mincho ProN', 'Yu Mincho', serif" font-size="13" font-weight="bold" fill="#222222">萬</text>`;
}

// --- segment: 7セグメントLED。消灯セグメントも薄く見せる ---
const SEGMENT_POINTS: Record<string, string> = {
  a: "6,4 18,4 20,6 18,8 6,8 4,6",
  b: "20,7 22,9 22,17 20,19 18,17 18,9",
  c: "20,21 22,23 22,31 20,33 18,31 18,23",
  d: "6,32 18,32 20,34 18,36 6,36 4,34",
  e: "4,21 6,23 6,31 4,33 2,31 2,23",
  f: "4,7 6,9 6,17 4,19 2,17 2,9",
  g: "6,18 18,18 20,20 18,22 6,22 4,20",
};

const SEGMENT_DIGITS: Record<string, string> = {
  "0": "abcdef",
  "1": "bc",
  "2": "abged",
  "3": "abgcd",
  "4": "fgbc",
  "5": "afgcd",
  "6": "afgced",
  "7": "abc",
  "8": "abcdefg",
  "9": "abfgcd",
};

function renderSegmentDigit(digit: string): string {
  const lit = SEGMENT_DIGITS[digit] ?? "";
  const segments = Object.entries(SEGMENT_POINTS)
    .map(
      ([name, points]) =>
        `<polygon points="${points}" fill="${lit.includes(name) ? "#ff3131" : "#33161a"}"/>`
    )
    .join("");
  return `<rect width="24" height="40" fill="#141414"/>${segments}`;
}

// --- nixie: ニキシー管。オレンジのグローとガラス管の反射 ---
function renderNixieDigit(digit: string): string {
  const mesh = [7, 12, 17, 22]
    .map((x) => `<line x1="${x}" y1="3" x2="${x}" y2="37" stroke="#ffffff" stroke-opacity="0.05"/>`)
    .join("");
  return `<rect x="2" y="1" width="24" height="38" rx="7" fill="#140b06" stroke="#5a4632" stroke-width="1"/>
${mesh}
<text x="14" y="29" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="22" fill="none" stroke="#ff7b00" stroke-width="2.5" opacity="0.45">${digit}</text>
<text x="14" y="29" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="22" fill="#ffb347">${digit}</text>
<ellipse cx="9" cy="10" rx="3" ry="7" fill="#ffffff" opacity="0.12"/>`;
}

// --- dots_f: ドット絵。3x5 のドットフォントを白文字＋黒縁で描く ---
const DOTS_FONT: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "010", "010", "010", "010"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "111", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "001", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
};

function renderDotsDigit(digit: string): string {
  const rows = DOTS_FONT[digit] ?? [];
  const cell = 4;
  const offsetX = 2;
  const offsetY = 2;
  let black = "";
  let white = "";
  rows.forEach((row, y) => {
    row.split("").forEach((bit, x) => {
      if (bit !== "1") return;
      const px = offsetX + x * cell;
      const py = offsetY + y * cell;
      black += `<rect x="${px}" y="${py}" width="${cell}" height="${cell}" fill="#000000"/>`;
      white += `<rect x="${px + 0.7}" y="${py + 0.7}" width="${cell - 1.4}" height="${cell - 1.4}" fill="#ffffff"/>`;
    });
  });
  return black + white;
}

const IMAGE_THEMES: Record<string, ImageThemeConfig> = {
  mahjong: { width: 32, height: 40, renderDigit: renderMahjongDigit },
  segment: { width: 24, height: 40, renderDigit: renderSegmentDigit },
  nixie: { width: 28, height: 40, renderDigit: renderNixieDigit },
  dots_f: { width: 16, height: 24, renderDigit: renderDotsDigit },
};

const IMAGE_THEME_NAMES = Object.keys(IMAGE_THEMES);

function isImageTheme(theme: string): boolean {
  return IMAGE_THEME_NAMES.includes(theme);
}

function generateImageCounterSVG(value: string, theme: string): string {
  const config = IMAGE_THEMES[theme];
  if (!config) {
    return generateCounterSVG(value, "dark");
  }

  const { width: digitWidth, height, renderDigit } = config;
  const totalWidth = value.length * digitWidth;

  const digitSvgs = value
    .split("")
    .map((char, index) => {
      const digitContent = /^\d$/.test(char) ? renderDigit(char) : "";
      const x = index * digitWidth;
      return `<g transform="translate(${x}, 0)">${digitContent}</g>`;
    })
    .join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${height}">
${digitSvgs}
</svg>`;
}

export default app;
