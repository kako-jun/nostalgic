/**
 * リクエストしてきた利用者の識別
 *
 * 識別値（user hash）は Workers secret `USER_HASH_SECRET` を鍵にして生成し、サーバー内だけで使う。
 * 鍵がないときは null を返す（鍵なしの生成へは切り替えない）。
 * - 読み取り: 「自分ではない」扱いで応答を続ける（liked / isOwn は false）
 * - 識別が要る書き込み: 503 を返す
 */

import type { Context } from "hono";
import { generateUserHash } from "./crypto.ts";

export type ViewerBindings = { USER_HASH_SECRET?: string };

export const IDENTITY_UNAVAILABLE_ERROR = "User identification is not configured";

export function getClientIp(c: Context): string {
  return c.req.header("CF-Connecting-IP") || c.req.header("X-Forwarded-For") || "0.0.0.0";
}

/**
 * liked / isOwn / duplicate のように利用者ごとに内容が変わる応答に付ける（共有キャッシュ禁止）
 */
export const PER_VIEWER_HEADERS = { "Cache-Control": "private, no-store" };

/** 利用者の識別値を返す */
export async function getViewerHash<E extends { Bindings: ViewerBindings }>(
  c: Context<E>
): Promise<string | null> {
  const secret = c.env.USER_HASH_SECRET;
  if (!secret) {
    console.error("[nostalgic-api] USER_HASH_SECRET is not configured");
    return null;
  }
  return await generateUserHash(secret, getClientIp(c), c.req.header("User-Agent") || "");
}
