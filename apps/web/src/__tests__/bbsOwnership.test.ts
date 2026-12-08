/**
 * bbs.js が編集・削除の操作を出す条件（Issue #34）
 *
 * bbs.js は素のブラウザ JS なので、最小のスタブを与えた vm で実行し、
 * 描画された shadowRoot の HTML を調べる。
 */

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

const source = readFileSync(resolve(__dirname, "../../public/components/bbs.js"), "utf8");

function renderMessages(data: Record<string, unknown>): string {
  let Component: (new () => Record<string, unknown>) | undefined;
  const element = () => ({
    textContent: "",
    get innerHTML() {
      return this.textContent;
    },
  });
  class HTMLElement {
    shadowRoot = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
    attachShadow() {
      return this.shadowRoot;
    }
    getAttribute() {
      return null;
    }
    hasAttribute() {
      return false;
    }
  }
  vm.runInNewContext(source, {
    HTMLElement,
    customElements: {
      get: () => undefined,
      define: (_name: string, ctor: typeof Component) => {
        Component = ctor;
      },
    },
    document: { createElement: element, currentScript: null, addEventListener: () => {} },
    navigator: { language: "en" },
    window: {},
    console,
    URL,
    setTimeout,
    clearTimeout,
  });
  const component = new Component!();
  component.bbsData = { ...data, pagination: { page: 1, perPage: 20, totalPages: 1 } };
  (component.render as () => void).call(component);
  return (component.shadowRoot as { innerHTML: string }).innerHTML;
}

const message = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  author: id,
  message: "hi",
  timestamp: "2026-01-01T00:00:00Z",
  ...extra,
});

describe("bbs.js: 編集・削除の操作", () => {
  test("isOwn が true の投稿にだけ出る", () => {
    const html = renderMessages({
      messages: [message("mine", { isOwn: true }), message("theirs", { isOwn: false })],
      currentUserHash: null,
    });
    expect(html).toContain("editMessage('mine')");
    expect(html).toContain("deleteMessage('mine')");
    expect(html).not.toContain("editMessage('theirs')");
    expect(html).not.toContain("deleteMessage('theirs')");
  });

  test("isOwn がない応答では出さない", () => {
    const html = renderMessages({ messages: [message("unknown")] });
    expect(html).not.toContain("editMessage('unknown')");
    expect(html).not.toContain("deleteMessage('unknown')");
  });
});
