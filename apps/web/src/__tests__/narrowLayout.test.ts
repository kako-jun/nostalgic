/**
 * 幅390で枠からはみ出さないための手当（Issue #40）
 *
 * - 埋め込みコード等の <pre> は枠内で折り返す
 * - タイトルバーはモバイルでメニューボタンと重ならず、折り返せる
 * - ランキング部品の読み込み中表示は固定の最小幅を持たない
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const css = readFileSync(resolve(__dirname, "../nostalgic.css"), "utf8");
const rankingJs = readFileSync(resolve(__dirname, "../../public/components/ranking.js"), "utf8");
const rankingPage = readFileSync(resolve(__dirname, "../pages/Ranking.tsx"), "utf8");

describe("幅390でのはみ出し対策", () => {
  test("セクション内の pre は折り返して枠に収まる", () => {
    expect(css).toContain(".nostalgic-section pre");
    expect(css).toContain("white-space: pre-wrap");
    expect(css).toContain("overflow-wrap: anywhere");
  });

  test("タイトルバーは折り返し可能で、モバイルでは左右余白と小さめの文字になる", () => {
    expect(css).toContain(".nostalgic-title-bar");
    expect(css).toContain("overflow-wrap: anywhere");
    const mobile = css.slice(css.indexOf("@media screen and (max-width: 768px)"));
    expect(mobile).toContain(".nostalgic-title-bar");
    expect(mobile).toContain("padding-left: 44px");
  });

  test("ランキング部品の読み込み中表示に固定の最小幅がない", () => {
    const loadingStyle = rankingJs.slice(
      rankingJs.indexOf("if (!this.rankingData)"),
      rankingJs.indexOf("if (!this.rankingData)") + 1200
    );
    expect(loadingStyle).not.toContain("min-width: 300px");
    expect(loadingStyle).toContain("min-width: 0");
    expect(loadingStyle).toContain("max-width: 100%");
  });

  test("ランキングの言語切り替えデモの各枠は縮小できる", () => {
    // Light / Dark / Retro の3枠すべてに付いていること
    const count = rankingPage.split('minWidth: 0, maxWidth: "100%"').length - 1;
    expect(count).toBe(3);
  });
});
