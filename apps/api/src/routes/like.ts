/**
 * Like API Routes
 *
 * 全アクション GET / POST 両対応。GET は query パラメータ、POST は JSON body
 * （query フォールバックあり、body 優先）。batch 系のみ配列を body で受けるため POST 専用。
 *
 * GET/POST /?action=get          - Read (public: id / owner: url + token)
 * GET/POST /?action=lookup       - Owner URL lookup (url, token) - lightweight id check
 * GET/POST /?action=sumByPrefix  - Sum likes by prefix
 * GET/POST /?action=create       - Create a new like service (url, token, ...)
 * GET/POST /?action=toggle       - Toggle like (by id)
 * GET/POST /?action=update       - Update settings (url, token, ...)
 * GET/POST /?action=delete       - Delete like service (url, token)
 * POST     /?action=batchCreate  - Batch create (body: token, items)
 * POST     /?action=batchGet     - Batch get (body: ids)
 * POST     /?action=batchLookup  - Owner URL lookup (body: urls, token) - ordered lightweight id checks
 * POST     /?action=batchSumByPrefix - Sums for multiple prefixes (body: prefixes)
 */

import { Hono } from "hono";
import type { Context } from "hono";
import { hashToken, verifyToken, validateOwnerToken } from "../lib/core/auth.ts";
import { generatePublicId } from "../lib/core/id.ts";
import {
  getViewerHash,
  IDENTITY_UNAVAILABLE_ERROR,
  PER_VIEWER_HEADERS,
  type ViewerBindings,
} from "../lib/core/viewer.ts";
import { getTodayDateString } from "../lib/core/db.ts";
import { URL_CONST } from "../lib/core/constants.ts";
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

type LikeRecord = {
  id: string;
};

const app = new Hono<{ Bindings: Bindings }>();

// === Helper Functions ===

async function getLikeByUrl(db: D1Database, url: string) {
  const mapping = await db
    .prepare("SELECT service_id FROM url_mappings WHERE type = ? AND url = ?")
    .bind("like", url)
    .first<{ service_id: string }>();
  if (!mapping) return null;
  return db
    .prepare("SELECT * FROM services WHERE id = ?")
    .bind(`like:${mapping.service_id}`)
    .first();
}

async function getLikeById(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM services WHERE id = ?").bind(`like:${id}`).first();
}

async function getTotalLikes(db: D1Database, id: string): Promise<number> {
  const row = await db
    .prepare("SELECT total FROM likes WHERE service_id = ?")
    .bind(`like:${id}:total`)
    .first<{ total: number }>();
  return row?.total ?? 0;
}

async function getUserLikeState(
  db: D1Database,
  id: string,
  userHash: string | null,
  today: string
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT value FROM daily_actions WHERE service_id = ? AND user_hash = ? AND date = ? AND action_type = ?"
    )
    .bind(`like:${id}`, userHash, today, "like")
    .first<{ value: string }>();
  return row?.value === "liked";
}

function stripLikeTotalServiceId(serviceId: string): string {
  return serviceId.replace(/^like:/, "").replace(/:total$/, "");
}

function stripLikeServiceId(serviceId: string): string {
  return serviceId.replace(/^like:/, "");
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

async function handleLikeAction(c: AppContext) {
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

  // GET (owner mode: url + token / public mode: id)
  if (action === "get") {
    const url = getParam("url");
    const token = getParam("token");

    // Owner mode (url + token) - returns settings including webhookUrl
    if (url && token) {
      const like = await getLikeByUrl(db, url);
      if (!like) {
        return c.json({ error: "Like service not found" }, 404);
      }

      const likeId = (like as LikeRecord).id.replace("like:", "");
      const isOwner = await verifyOwnerToken(db, `like:${likeId}`, token);

      if (!isOwner) {
        return c.json({ error: "Invalid token" }, 403);
      }

      const userHash = await getViewerHash(c);
      const today = getTodayDateString();

      const [total, isLiked] = await Promise.all([
        getTotalLikes(db, likeId),
        getUserLikeState(db, likeId, userHash, today),
      ]);

      const metadata = JSON.parse((like as { metadata: string }).metadata || "{}");
      return c.json(
        {
          success: true,
          data: {
            id: likeId,
            url,
            total,
            liked: isLiked,
            settings: {
              webhookUrl: metadata.webhookUrl || null,
              icon: metadata.icon || "heart",
            },
          },
        },
        200,
        PER_VIEWER_HEADERS
      );
    }

    const id = getParam("id");

    // Public mode (by id)
    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }

    const like = await getLikeById(db, id);
    if (!like) {
      return c.json({ error: "Like service not found" }, 404);
    }

    const format = getParam("format") || "json";

    if (format === "text") {
      return c.text(String(await getTotalLikes(db, id)));
    }

    if (format === "image") {
      const svg = generateLikeSVG(String(await getTotalLikes(db, id)));
      return c.body(svg, 200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "no-cache",
      });
    }

    const userHash = await getViewerHash(c);
    const today = getTodayDateString();

    const [total, isLiked] = await Promise.all([
      getTotalLikes(db, id),
      getUserLikeState(db, id, userHash, today),
    ]);

    const metadata = JSON.parse((like as { metadata: string }).metadata || "{}");
    return c.json(
      {
        success: true,
        data: { id, total, liked: isLiked, icon: metadata.icon || "heart" },
      },
      200,
      PER_VIEWER_HEADERS
    );
  }

  // LOOKUP (owner URL lookup - lightweight id check, no like values payload)
  if (action === "lookup") {
    const url = getParam("url");
    const token = getParam("token");

    if (!url || !token) {
      return c.json({ error: "url and token are required for lookup" }, 400);
    }

    const data = await lookupService(db, "like", url, token);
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

    const data = await batchLookupServices(db, "like", urls, token);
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

    const totals = await sumByPrefixes(db, "like", [prefix]);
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

    const data = await sumByPrefixes(db, "like", prefixes as string[]);
    return c.json({ success: true, data });
  }

  // CREATE
  if (action === "create") {
    const url = getParam("url");
    const token = getParam("token");
    const webhookUrl = getParam("webhookUrl");
    const icon = getParam("icon");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    if (!validateOwnerToken(token)) {
      return c.json({ error: "Token must be 8-16 characters" }, 400);
    }

    // Validate icon if provided
    const validIcons = ["heart", "star", "thumb", "peta"];
    if (icon && !validIcons.includes(icon)) {
      return c.json({ error: "Invalid icon. Use: heart, star, thumb, peta" }, 400);
    }

    const customId = getParam("id");

    const existing = await getLikeByUrl(db, url);
    if (existing) {
      return c.json({ error: "Like service already exists for this URL" }, 400);
    }

    let publicId: string;
    if (customId) {
      if (!/^[a-zA-Z0-9_-]+$/.test(customId) || customId.length > 128) {
        return c.json({ error: "Invalid custom id format" }, 400);
      }
      const existingById = await getLikeById(db, customId);
      if (existingById) {
        return c.json({ error: "Like service with this id already exists" }, 400);
      }
      publicId = customId;
    } else {
      publicId = await generatePublicId(url);
    }
    const hashedToken = await hashToken(token);
    const metadata = JSON.stringify({
      webhookUrl: webhookUrl || null,
      icon: icon || "heart",
    });

    try {
      await runCreateBatch(
        db,
        [
          db
            .prepare(
              'INSERT INTO services (id, type, url, metadata, created_at) VALUES (?, ?, ?, ?, datetime("now"))'
            )
            .bind(`like:${publicId}`, "like", url, metadata),
          db
            .prepare("INSERT INTO url_mappings (type, url, service_id) VALUES (?, ?, ?)")
            .bind("like", url, publicId),
          db
            .prepare("INSERT INTO owner_tokens (service_id, token_hash) VALUES (?, ?)")
            .bind(`like:${publicId}`, hashedToken),
          db
            .prepare("INSERT INTO likes (service_id, total) VALUES (?, 0)")
            .bind(`like:${publicId}:total`),
        ],
        "Like service already exists for this URL"
      );
    } catch (err) {
      if (err instanceof AlreadyExistsError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }

    return c.json({ success: true, id: publicId, url });
  }

  // TOGGLE
  if (action === "toggle") {
    const id = getParam("id");

    if (!id) {
      return c.json({ error: "id is required" }, 400);
    }

    const like = await getLikeById(db, id);
    if (!like) {
      return c.json({ error: "Like service not found" }, 404);
    }

    const userHash = await getViewerHash(c);
    if (!userHash) {
      return c.json({ error: IDENTITY_UNAVAILABLE_ERROR }, 503);
    }
    const today = getTodayDateString();

    const isLiked = await getUserLikeState(db, id, userHash, today);
    const newState = !isLiked;

    if (newState) {
      // Like
      await db.batch([
        db
          .prepare(
            "INSERT INTO daily_actions (service_id, user_hash, date, action_type, value) VALUES (?, ?, ?, ?, ?) ON CONFLICT(service_id, user_hash, date, action_type) DO UPDATE SET value = ?"
          )
          .bind(`like:${id}`, userHash, today, "like", "liked", "liked"),
        db
          .prepare(
            "INSERT INTO likes (service_id, total) VALUES (?, 1) ON CONFLICT(service_id) DO UPDATE SET total = total + 1"
          )
          .bind(`like:${id}:total`),
      ]);
    } else {
      // Unlike
      await db.batch([
        db
          .prepare(
            "INSERT INTO daily_actions (service_id, user_hash, date, action_type, value) VALUES (?, ?, ?, ?, ?) ON CONFLICT(service_id, user_hash, date, action_type) DO UPDATE SET value = ?"
          )
          .bind(`like:${id}`, userHash, today, "like", "unliked", "unliked"),
        db
          .prepare("UPDATE likes SET total = MAX(0, total - 1) WHERE service_id = ?")
          .bind(`like:${id}:total`),
      ]);
    }

    const total = await getTotalLikes(db, id);

    // WebHook送信（非同期、エラーは無視）
    const metadata = JSON.parse((like as { metadata: string }).metadata || "{}");
    if (metadata.webhookUrl) {
      const message = newState
        ? WebHookMessages.like.liked(total)
        : WebHookMessages.like.unliked(total);
      sendWebHook(metadata.webhookUrl, "like.toggle", message, { id, total, liked: newState });
    }

    return c.json({ success: true, data: { id, total, liked: newState } }, 200, PER_VIEWER_HEADERS);
  }

  // UPDATE (owner only) - update settings
  if (action === "update") {
    const url = getParam("url");
    const token = getParam("token");
    const webhookUrl = getParam("webhookUrl");
    const icon = getParam("icon");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    if (webhookUrl === undefined && icon === undefined) {
      return c.json({ error: "At least one of webhookUrl or icon is required" }, 400);
    }

    // Validate icon if provided
    const validIcons = ["heart", "star", "thumb", "peta"];
    if (icon !== undefined && icon !== "" && !validIcons.includes(icon)) {
      return c.json({ error: "Invalid icon. Use: heart, star, thumb, peta" }, 400);
    }

    const like = await getLikeByUrl(db, url);
    if (!like) {
      return c.json({ error: "Like service not found" }, 404);
    }

    const id = (like as LikeRecord).id.replace("like:", "");
    const isOwner = await verifyOwnerToken(db, `like:${id}`, token);

    if (!isOwner) {
      return c.json({ error: "Invalid token" }, 403);
    }

    const currentMetadata = JSON.parse((like as { metadata: string }).metadata || "{}");
    const newMetadata = { ...currentMetadata };

    if (webhookUrl !== undefined) {
      newMetadata.webhookUrl = webhookUrl === "" ? null : webhookUrl;
    }
    if (icon !== undefined) {
      newMetadata.icon = icon === "" ? "heart" : icon;
    }

    await db
      .prepare("UPDATE services SET metadata = ? WHERE id = ?")
      .bind(JSON.stringify(newMetadata), `like:${id}`)
      .run();

    const total = await getTotalLikes(db, id);
    return c.json({ success: true, data: { id, url, total } });
  }

  // DELETE
  if (action === "delete") {
    const url = getParam("url");
    const token = getParam("token");

    if (!url || !token) {
      return c.json({ error: "url and token are required" }, 400);
    }

    const like = await getLikeByUrl(db, url);
    if (!like) {
      return c.json({ error: "Like service not found" }, 404);
    }

    const id = (like as LikeRecord).id.replace("like:", "");
    const isOwner = await verifyOwnerToken(db, `like:${id}`, token);

    if (!isOwner) {
      return c.json({ error: "Invalid token" }, 403);
    }

    await db.batch([
      db.prepare("DELETE FROM services WHERE id = ?").bind(`like:${id}`),
      db.prepare("DELETE FROM url_mappings WHERE type = ? AND url = ?").bind("like", url),
      db.prepare("DELETE FROM owner_tokens WHERE service_id = ?").bind(`like:${id}`),
      db.prepare("DELETE FROM likes WHERE service_id LIKE ?").bind(`like:${id}%`),
      db.prepare("DELETE FROM daily_actions WHERE service_id = ?").bind(`like:${id}`),
    ]);

    return c.json({ success: true, message: "Like service deleted" });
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
      const existingById = await getLikeById(db, item.id);
      if (existingById) {
        skipped++;
        continue;
      }
      const existingByUrl = await getLikeByUrl(db, item.url);
      if (existingByUrl) {
        skipped++;
        continue;
      }

      const metadata = JSON.stringify({ webhookUrl: null, icon: "heart" });

      try {
        await runCreateBatch(
          db,
          [
            db
              .prepare(
                'INSERT INTO services (id, type, url, metadata, created_at) VALUES (?, ?, ?, ?, datetime("now"))'
              )
              .bind(`like:${item.id}`, "like", item.url, metadata),
            db
              .prepare("INSERT INTO url_mappings (type, url, service_id) VALUES (?, ?, ?)")
              .bind("like", item.url, item.id),
            db
              .prepare("INSERT INTO owner_tokens (service_id, token_hash) VALUES (?, ?)")
              .bind(`like:${item.id}`, hashedToken),
            db
              .prepare("INSERT INTO likes (service_id, total) VALUES (?, 0)")
              .bind(`like:${item.id}:total`),
          ],
          `Like service already exists: ${item.id}`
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
    const userHash = await getViewerHash(c);
    const today = getTodayDateString();

    const data: Record<string, { id: string; total: number; liked: boolean }> = {};

    // 先に全 ID を 0 で初期化（存在しない ID も結果に含める）
    for (const id of uniqueIds) {
      data[id] = { id, total: 0, liked: false };
    }

    // D1 (SQLite) は 1 ステートメントあたり 100 バインド変数までしか許可しない。
    // likedQuery は IN(...N...) + 3 固定列で N+3 バインドになるため、ids を内部で
    // サブチャンクして各チャンクごとにクエリし、結果をマージする（直列実行で
    // Workers の subrequest 上限と D1 同時接続に対して安全側に倒す）。
    const idChunks = chunkArray(uniqueIds, BATCH_GET_CHUNK_SIZE);
    for (const chunk of idChunks) {
      // service_idのリストを構築
      const serviceIds = chunk.map((id) => `like:${id}:total`);
      const actionServiceIds = chunk.map((id) => `like:${id}`);

      // D1はIN句のプレースホルダを動的に構築する必要がある
      const placeholders = serviceIds.map(() => "?").join(",");
      const actionPlaceholders = actionServiceIds.map(() => "?").join(",");
      const totalsQuery = `SELECT service_id, total FROM likes WHERE service_id IN (${placeholders})`;
      const likedQuery = `SELECT service_id, value FROM daily_actions WHERE service_id IN (${actionPlaceholders}) AND user_hash = ? AND date = ? AND action_type = ?`;

      const [totalsResult, likedResult] = await Promise.all([
        db
          .prepare(totalsQuery)
          .bind(...serviceIds)
          .all<{ service_id: string; total: number }>(),
        db
          .prepare(likedQuery)
          .bind(...actionServiceIds, userHash, today, "like")
          .all<{ service_id: string; value: string }>(),
      ]);

      // 結果をIDでマップ
      for (const row of totalsResult.results || []) {
        // "like:xxx:total" から "xxx" を抽出
        const id = stripLikeTotalServiceId(row.service_id);
        data[id] = { id, total: row.total, liked: data[id]?.liked ?? false };
      }

      for (const row of likedResult.results || []) {
        const id = stripLikeServiceId(row.service_id);
        data[id] = { id, total: data[id]?.total ?? 0, liked: row.value === "liked" };
      }
    }

    return c.json({ success: true, data }, 200, PER_VIEWER_HEADERS);
  }

  return c.json(
    {
      error:
        "Invalid action. Use: get, lookup, sumByPrefix, create, toggle, update, delete (GET or POST), batchGet, batchCreate, batchLookup, batchSumByPrefix (POST only)",
    },
    400
  );
}

app.get("/", handleLikeAction);
app.post("/", handleLikeAction);

// === SVG Generator ===
// Shields.io風のバッジSVG生成（format=image用）
function generateLikeSVG(count: string): string {
  const label = "♥ likes";
  const labelWidth = 50;
  const valueWidth = Math.max(count.length * 7 + 10, 30);
  const totalWidth = labelWidth + valueWidth;
  const height = 20;
  const labelBg = "#555";
  const valueBg = "#e91e63"; // pink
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
    <rect x="${labelWidth}" width="${valueWidth}" height="${height}" fill="${valueBg}"/>
    <rect width="${totalWidth}" height="${height}" fill="url(#smooth)"/>
  </g>
  <g text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${labelWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${label}</text>
    <text x="${labelWidth / 2}" y="14" fill="${textColor}">${label}</text>
    <text x="${labelWidth + valueWidth / 2}" y="15" fill="#010101" fill-opacity=".3">${count}</text>
    <text x="${labelWidth + valueWidth / 2}" y="14" fill="${textColor}">${count}</text>
  </g>
</svg>`;
}

export default app;
