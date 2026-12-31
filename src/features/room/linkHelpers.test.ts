import { describe, it, expect } from "vitest";
import {
  extractFirstLinkUrl,
  formatLinkHost,
  parseMessageSegments,
  resolvePreviewUrl,
} from "./linkHelpers";

describe("linkHelpers", () => {
  it("parses http and https links while keeping surrounding Japanese text intact", () => {
    const segs = parseMessageSegments("ここおすすめ！https://example.com/shop?id=12。行こう");
    expect(segs).toEqual([
      { type: "text", value: "ここおすすめ！" },
      {
        type: "link",
        value: "https://example.com/shop?id=12",
        href: "https://example.com/shop?id=12",
      },
      { type: "text", value: "。行こう" },
    ]);
  });

  it("keeps balanced parentheses in URLs and strips unmatched trailing ones", () => {
    const wiki = parseMessageSegments("(https://en.wikipedia.org/wiki/Foo_(bar))");
    expect(wiki).toEqual([
      { type: "text", value: "(" },
      {
        type: "link",
        value: "https://en.wikipedia.org/wiki/Foo_(bar)",
        href: "https://en.wikipedia.org/wiki/Foo_(bar)",
      },
      { type: "text", value: ")" },
    ]);
  });

  it("never linkifies javascript:, data:, or degenerate/single-label URLs", () => {
    const segs = parseMessageSegments(
      "javascript:alert(1) data:text/html,hi https://. http://intranet",
    );
    expect(segs).toEqual([
      {
        type: "text",
        value: "javascript:alert(1) data:text/html,hi https://. http://intranet",
      },
    ]);
    expect(extractFirstLinkUrl("javascript:alert(1)")).toBeNull();
    expect(extractFirstLinkUrl("https://.")).toBeNull();
    expect(extractFirstLinkUrl("http://intranet")).toBeNull();
  });

  it("extracts the first valid link URL and formats display host", () => {
    expect(
      extractFirstLinkUrl("1つ目 https://www.example.org/a と 2つ目 https://other.test/b"),
    ).toBe("https://www.example.org/a");
    expect(formatLinkHost("https://www.example.org/a")).toBe("example.org");
  });

  it("releases a URL for a preview only if the sender approved exactly that link", () => {
    const text = "見て https://example.com/reset?token=abc";
    expect(resolvePreviewUrl(text, undefined)).toBeNull();
    expect(resolvePreviewUrl(text, null)).toBeNull();
    expect(resolvePreviewUrl(text, "https://example.com/")).toBeNull();
    expect(resolvePreviewUrl(`https://other.test/ ${text}`, extractFirstLinkUrl(text))).toBeNull();
    expect(resolvePreviewUrl(text, extractFirstLinkUrl(text))).toBe(
      "https://example.com/reset?token=abc",
    );
  });
});
