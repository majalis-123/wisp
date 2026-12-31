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

  it("ignores tags inside comments, scripts and look-alike elements", () => {
    const html = `<html><head>
      <!-- <meta property="og:title" content="commented out" /> -->
      <script>const s = '<meta property="og:title" content="from script">';</script>
      <metadata property="og:title" content="not a meta tag"></metadata>
      <META content='Real > Title' PROPERTY=og:title>
      <meta name=description content=unquoted/value>
      <title data-x="1">First</title><title>Second</title>
    </head><body><meta property="og:site_name" content="after head"></body></html>`;

    const ogp = parseOgpFromHtml(html, "https://example.com/");
    expect(ogp.title).toBe("Real > Title");
    expect(ogp.description).toBe("unquoted/value");
    expect(ogp.siteName).toBeUndefined();
  });

  it.each([
    ["<meta ", "<meta "],
    ["<meta with an endless attribute name", "<meta a", "a"],
    ["<meta with many bare attributes", "<meta ", "a "],
    ["<meta with unbalanced quotes", '<meta a="', "<meta a='"],
    ["<title>", "<title>"],
    ["<title> pairs", "<title></title>"],
    ["comments", "<!--"],
    ["<script>", "<script>"],
    ["entities", '<title>', "&#x"],
  ])("parses 256 KB of hostile markup in linear time: %s", (_name, first, repeated = first) => {
    const html = `${first}${repeated.repeat(Math.ceil((256 * 1024) / repeated.length))}>`;
    const started = performance.now();
    parseOgpFromHtml(html, "https://example.com/");
    // The regex version needed seconds here. The margin is for slow CI machines.
    expect(performance.now() - started).toBeLessThan(250);
  });

  it("finds </head> even when it is split across network chunks", async () => {
    const chunks = [
      '<html><head><meta property="og:title" content="Split"></he',
      'ad><body><meta property="og:description" content="body">',
      "never read",
    ];
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (pulled < chunks.length) controller.enqueue(new TextEncoder().encode(chunks[pulled++]));
          else controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(body, { headers: { "Content-Type": "text/html" } }));
    try {
      const preview = await fetchLinkPreview("https://example.com/");
      expect(preview?.title).toBe("Split");
      expect(preview?.description).toBeUndefined();
      expect(pulled).toBe(2);
    } finally {
      fetchSpy.mockRestore();
    }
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
