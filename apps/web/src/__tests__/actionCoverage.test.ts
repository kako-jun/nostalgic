/**
 * 公開 action の掲載漏れガード (Issue #38)
 *
 * apps/api のルートが受ける action が、すべて usage ページの欄に載っていることを守る。
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { StepConfig } from "../config/commonSteps";
import { counterSteps } from "../config/services/counterSteps";
import { likeSteps } from "../config/services/likeSteps";
import { rankingSteps } from "../config/services/rankingSteps";
import { bbsSteps } from "../config/services/bbsSteps";
import { yokosoSteps } from "../config/services/yokosoSteps";

const SERVICES: [string, StepConfig[], string][] = [
  ["visit", counterSteps, "Counter"],
  ["like", likeSteps, "Like"],
  ["ranking", rankingSteps, "Ranking"],
  ["bbs", bbsSteps, "BBS"],
  ["yokoso", yokosoSteps, "Yokoso"],
];

const read = (path: string) => readFileSync(resolve(__dirname, path), "utf8");

const batchFactories = read("../config/services/batchConfigs.tsx")
  .split("export function ")
  .slice(1)
  .map((block) => ({
    name: block.slice(0, block.indexOf("(")),
    action: block.match(/action: "(\w+)"/)![1],
  }));

describe.each(SERVICES)("%s の action がサイトに載っている", (route, steps, page) => {
  const apiActions = [
    ...read(`../../../api/src/routes/${route}.ts`).matchAll(/action === "(\w+)"/g),
  ].map((m) => m[1]);
  const pageSource = read(`../pages/${page}.tsx`);
  const listed = new Set([
    ...steps.map((s) => s.buildApiUrl({}).match(/[?&]action=(\w+)/)![1]),
    ...batchFactories
      .filter((f) => pageSource.includes(`${f.name}("/${route}"`))
      .map((f) => f.action),
  ]);

  test("全 action", () => {
    expect(apiActions.length).toBeGreaterThan(0);
    expect(apiActions.filter((a) => !listed.has(a))).toEqual([]);
  });

  const handlers = pageSource.match(/const handlers = \{([^}]*)\}/)![1].match(/\w+/g)!;
  // ハンドラ1つ分のソース（次の宣言まで）
  const handlerSource = (key: string) =>
    pageSource.split(`const ${key} = async`)[1].split("\n  };")[0];

  test.each(steps.map((s) => [s.id, s] as const))(
    "step '%s' のフォームは表示 URL と同じ action・引数を送る",
    (_id, step) => {
      expect(handlers).toContain(step.handlerKey);
      // 全項目を埋めて、表示 URL に出る引数を洗い出す
      const filled = Object.fromEntries(step.fields.map((f) => [f.name, "x"]));
      const query = new URL(step.buildApiUrl(filled)).searchParams;
      const source = handlerSource(step.handlerKey);
      expect(source).toContain(`?action=${query.get("action")}`);
      const missing = [...query.keys()].filter(
        (key) => key !== "action" && !source.includes(`&${key}=`)
      );
      expect(missing).toEqual([]);
    }
  );

  test("オーナーモードの get（url + token）", () => {
    expect(steps.map((s) => s.id)).toContain("ownerGet");
  });
});
