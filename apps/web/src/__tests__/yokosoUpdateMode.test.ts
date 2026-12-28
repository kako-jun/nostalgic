/**
 * Yokoso の更新は、選ばない限り mode を送らない（カードがバッジに変わらないように）
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { yokosoSteps } from "../config/services/yokosoSteps";

const step = yokosoSteps.find((s) => s.id === "updateMessage")!;
const page = readFileSync(resolve(__dirname, "../pages/Yokoso.tsx"), "utf8");

describe("Yokoso 更新の mode", () => {
  test("選択肢の先頭は「変更しない」（空値）", () => {
    const field = step.fields.find((f) => f.name === "updateMode")!;
    expect(field.options![0]).toEqual({ value: "", label: "変更しない" });
  });

  test("未選択なら、作成用の mode があっても表示 URL に付かない", () => {
    expect(step.buildApiUrl({ mode: "badge", updateMode: "" })).not.toContain("mode=");
    expect(step.buildApiUrl({ updateMode: "card" })).toContain("&mode=card");
  });

  test("ハンドラは updateMode を初期値空で持ち、空なら送らない", () => {
    expect(page).toContain('const [updateMode, setUpdateMode] = useState("");');
    expect(page).toContain("if (updateMode) apiUrl += `&mode=${updateMode}`;");
  });
});
