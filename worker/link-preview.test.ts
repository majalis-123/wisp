import { describe, it, expect, vi } from "vitest";
import {
  detectImageMimeFromBytes,
  fetchLinkPreview,
  isSafePublicUrl,
  parseOgpFromHtml,
} from "./link-preview";

describe("worker link-preview SSRF and OGP parsing", () => {
  it("allows standard public http/https domains and blocks SSRF targets", () => {
    expect(isSafePublicUrl("https://example.com/article")).toBe(true);
    expect(isSafePublicUrl("http://sub.example.co.jp/path?q=1")).toBe(true);

    // Blocked protocols, credentials, non-standard ports, localhost, internal & IP literals
    expect(isSafePublicUrl("javascript:alert(1)")).toBe(false);
    expect(isSafePublicUrl("file:///etc/passwd")).toBe(false);
    expect(isSafePublicUrl("https://user:pass@example.com/")).toBe(false);
    expect(isSafePublicUrl("https://example.com:8443/admin")).toBe(false);
    expect(isSafePublicUrl("http://localhost/secret")).toBe(false);
    expect(isSafePublicUrl("http://api.localhost/secret")).toBe(false);
    expect(isSafePublicUrl("http://printer.local/")).toBe(false);
    expect(isSafePublicUrl("http://metadata.internal/")).toBe(false);
    expect(isSafePublicUrl("http://127.0.0.1/")).toBe(false);
    expect(isSafePublicUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafePublicUrl("http://10.0.0.1/")).toBe(false);
    expect(isSafePublicUrl("http://[::1]/")).toBe(false);
    expect(isSafePublicUrl("http://2130706433/")).toBe(false);
    expect(isSafePublicUrl("http://intranet/")).toBe(false);
  });

  it("extracts OGP metadata, decodes HTML entities, and resolves relative image URLs", () => {
    const html = `<!doctype html><html><head>
      <title>Fallback &amp; Title</title>
      <meta property="og:title" content="Wisp &amp; Friends &#39;26" />
      <meta property="og:description" content="A &quot;quiet&quot; chat room." />
      <meta property="og:site_name" content="Example Site" />
      <meta property="og:image" content="/assets/og.jpg" />
    </head><body></body></html>`;

    const ogp = parseOgpFromHtml(html, "https://example.com/posts/hello");
    expect(ogp).toEqual({
      title: "Wisp & Friends '26",
      description: 'A "quiet" chat room.',
      siteName: "Example Site",
      imageUrl: "https://example.com/assets/og.jpg",
    });
  });

  it("falls back to <title> and ignores unsafe og:image targets", () => {
    const html = `<html><head>
      <title>Plain Page</title>
      <meta property="og:image" content="http://169.254.169.254/secret.png" />
    </head></html>`;

    const ogp = parseOgpFromHtml(html, "https://example.com/");
    expect(ogp.title).toBe("Plain Page");
    expect(ogp.imageUrl).toBeUndefined();
  });

  it("detects valid raster image magic bytes and rejects SVG/HTML", () => {
    expect(
      detectImageMimeFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    ).toBe("image/jpeg");
    expect(
      detectImageMimeFromBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      ),
    ).toBe("image/png");
    expect(detectImageMimeFromBytes(new TextEncoder().encode("<svg xmlns=''></svg>"))).toBeNull();
  });

  it("does not double-unescape HTML entities and handles > inside quoted meta attributes", () => {
    const html = `<html><head>
      <meta property="og:title" content="A &gt; B &amp;lt;tag&amp;gt;" />
      <meta property="og:description" content="Score 3 > 1 &amp;quot;ok&amp;quot;" />
    </head></html>`;

    const ogp = parseOgpFromHtml(html, "https://example.com/");
    expect(ogp.title).toBe("A > B &lt;tag&gt;");
    expect(ogp.description).toBe('Score 3 > 1 &quot;ok&quot;');
  });

  it("parses OGP tags beyond 64 KB when </head> is missing from the fetched prefix", () => {
    const padding = "<!-- pad -->".repeat(6000);
    const html = `<html><head>${padding}
      <meta property="og:title" content="Late Social Title" />
      <meta property="og:description" content="Found after 64KB" />
      <meta property="og:image" content="https://cdn.example.com/og.jpg" />
    `;

    expect(html.length).toBeGreaterThan(64 * 1024);
    const ogp = parseOgpFromHtml(html, "https://example.com/watch");
    expect(ogp.title).toBe("Late Social Title");
    expect(ogp.description).toBe("Found after 64KB");
    expect(ogp.imageUrl).toBe("https://cdn.example.com/og.jpg");
  });

  it("blocks redirects to unsafe private hosts during fetchLinkPreview", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      }),
    );

    try {
      const preview = await fetchLinkPreview("https://example.com/redirect");
      expect(preview).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [, init] = fetchSpy.mock.calls[0];
      expect(init?.redirect).toBe("manual");
      expect((init?.headers as Record<string, string>)["User-Agent"]).toContain(
        "facebookexternalhit/1.1",
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
