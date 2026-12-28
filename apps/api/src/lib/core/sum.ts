/**
 * ID prefix ごとの合計（visit / like の sumByPrefix・batchSumByPrefix 共通）
 */

import { chunkArray, D1_BIND_LIMIT } from "./batch.ts";

export const PREFIX_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const MAX_SUM_PREFIX_BATCH_SIZE = 1000;
/** batch で受ける prefix の最大長（公開 ID の上限に合わせる） */
export const MAX_SUM_PREFIX_LENGTH = 128;

/** 1 prefix あたり範囲の下限・上限の 2 bind を使う */
export const SUM_PREFIX_CHUNK_SIZE = D1_BIND_LIMIT / 2;

const SUM_TARGETS = {
  counter: "counters",
  like: "likes",
} as const;

/**
 * 一方が他方で始まる（入れ子の）prefix の組があるか。同じ文字列の重複は数えない。
 *
 * 辞書順に並べると、ある prefix で始まる文字列はその直後に連続するので、隣どうしの比較で足りる。
 */
export function hasNestedPrefix(prefixes: readonly string[]): boolean {
  const sorted = [...new Set(prefixes)].sort();
  return sorted.some((prefix, i) => i > 0 && prefix.startsWith(sorted[i - 1]));
}

/**
 * 複数 prefix の合計をまとめて返す。
 *
 * 1 statement に SUM_PREFIX_CHUNK_SIZE 件ずつ詰め、db.batch() で 1 往復にする。
 * LIKE + ESCAPE はD1で "pattern too complex" エラーになるため範囲検索を使用。
 *
 * @param prefixes PREFIX_PATTERN を満たす文字列（呼び出し側で検査する）
 */
export async function sumByPrefixes(
  db: D1Database,
  type: keyof typeof SUM_TARGETS,
  prefixes: readonly string[]
): Promise<Record<string, number>> {
  const uniquePrefixes = [...new Set(prefixes)];
  const chunks = chunkArray(uniquePrefixes, SUM_PREFIX_CHUNK_SIZE);

  const statements = chunks.map((chunk) => {
    // i は配列の添字（整数）なので SQL に直接埋め込み、bind を節約する
    const rows = chunk.map((_, i) => `(${i}, ?, ?)`).join(",");
    const binds = chunk.flatMap((prefix) => {
      const lower = `${type}:${prefix}`;
      const upper =
        lower.slice(0, -1) + String.fromCharCode(lower.charCodeAt(lower.length - 1) + 1);
      return [lower, upper];
    });
    return db
      .prepare(
        `WITH p(i, lower, upper) AS (VALUES ${rows})
         SELECT p.i AS i, (
           SELECT COALESCE(SUM(total), 0) FROM ${SUM_TARGETS[type]}
           WHERE service_id >= p.lower AND service_id < p.upper AND service_id LIKE '%:total'
         ) AS total
         FROM p`
      )
      .bind(...binds);
  });

  const results = await db.batch<{ i: number; total: number }>(statements);

  // fromEntries は "__proto__" のような prefix も通常のキーとして持つ
  return Object.fromEntries(
    results.flatMap(({ results: rows }, chunkIndex) =>
      rows.map((row) => [chunks[chunkIndex][row.i], row.total] as const)
    )
  );
}
