import { describe, it, expect } from "vitest";
import { isAllowedOrigin } from "./origin";

describe("origin", () => {
  it("allows null origin", () => {
    expect(isAllowedOrigin(null, "https://example.com")).toBe(true);
  });

  it("allows listed origins", () => {
    const allowed = "https://example.com,http://localhost:5173";
    expect(isAllowedOrigin("https://example.com", allowed)).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173", allowed)).toBe(true);
  });

  it("rejects unlisted origins", () => {
    const allowed = "https://example.com";
    expect(isAllowedOrigin("https://evil.example", allowed)).toBe(false);
  });
});
