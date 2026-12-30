import { readBytesWithLimit } from "./validation";

const MAX_HTML_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 3500;
const TOTAL_PREVIEW_TIMEOUT_MS = 4500;

// Many social sites (YouTube, X, Instagram, TikTok) only emit early OGP tags
// for well-known link-preview crawlers. A custom UA often delays or omits them.
const LINK_PREVIEW_USER_AGENT =
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

const MAX_TITLE_LEN = 160;
const MAX_DESC_LEN = 240;
const MAX_SITE_LEN = 80;

const BLOCKED_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".localdomain",
  ".lan",
];

export type LinkPreviewResponse = {
  url: string;
  title: string;
  description?: string;
  siteName?: string;
  image?: {
    mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
    base64: string;
  };
};

function isIpLiteralHostname(hostname: string): boolean {
  if (hostname.startsWith("[") || hostname.includes(":")) return true;
  if (/^\d+$/.test(hostname)) return true;
  if (/^0x[0-9a-f]+$/i.test(hostname)) return true;
  // Dotted IPv4 (including octal/hex octets)
  const parts = hostname.split(".");
  if (
    parts.length === 4 &&
    parts.every((p) => /^(\d+|0x[0-9a-f]+)$/i.test(p))
  ) {
    return true;
  }
  return false;
}

/**
 * Strict SSRF guard for outbound OGP/image fetches:
 * - Only http: and https:
 * - No credentials, only default ports (80/443)
 * - No raw IP literals (IPv4/IPv6/decimal/hex)
 * - Must be a multi-label public domain name (no localhost/.local/.internal)
 */
export function isSafePublicUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 2048) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || !host.includes(".")) {
    return false;
  }
  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    return false;
  }
  if (isIpLiteralHostname(host)) {
    return false;
  }
  return true;
}

function decodeHtmlEntities(raw: string): string {
  // Single-pass decoding prevents double-unescaping (e.g. "&amp;lt;" -> "&lt;", not "<").
  return raw.replace(
    /&(amp|lt|gt|quot|apos|#39|#x[0-9a-f]{1,6}|#\d{1,7});/gi,
    (match, token: string) => {
      const lower = token.toLowerCase();
      switch (lower) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
        case "#39":
          return "'";
        default: {
          const code = lower.startsWith("#x")
            ? Number.parseInt(lower.slice(2), 16)
            : Number.parseInt(lower.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : match;
        }
      }
    },
  );
}

function cleanText(raw: string | undefined, maxLen: number): string | undefined {
  if (!raw) return undefined;
  const decoded = decodeHtmlEntities(raw)
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!decoded) return undefined;
  return decoded.length > maxLen ? `${decoded.slice(0, maxLen - 1)}…` : decoded;
}

function parseMetaAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(tag)) !== null) {
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = val;
  }
  return attrs;
}

export type ParsedOgp = {
  title?: string;
  description?: string;
  siteName?: string;
  imageUrl?: string;
};

export function parseOgpFromHtml(html: string, baseUrl: string): ParsedOgp {
  const headEnd = html.search(/<\/head>/i);
  // If </head> is missing (large SPA heads such as YouTube), parse the fetched
  // prefix instead of truncating to 64 KB and dropping late-but-still-buffered tags.
  const section = headEnd !== -1 ? html.slice(0, headEnd + 7) : html;

  const metaMap = new Map<string, string>();
  const metaRegex = /<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaRegex.exec(section)) !== null) {
    const attrs = parseMetaAttributes(metaMatch[0]);
    const key = (attrs.property || attrs.name || "").toLowerCase().trim();
    const content = attrs.content?.trim();
    if (key && content && !metaMap.has(key)) {
      metaMap.set(key, content);
    }
  }

  let titleTag: string | undefined;
  const titleMatch = section.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) {
    titleTag = titleMatch[1];
  }

  const title = cleanText(
    metaMap.get("og:title") || metaMap.get("twitter:title") || titleTag,
    MAX_TITLE_LEN,
  );
  const description = cleanText(
    metaMap.get("og:description") ||
      metaMap.get("twitter:description") ||
      metaMap.get("description"),
    MAX_DESC_LEN,
  );
  const siteName = cleanText(metaMap.get("og:site_name"), MAX_SITE_LEN);

  let imageUrl: string | undefined;
  const rawImage =
    metaMap.get("og:image:secure_url") ||
    metaMap.get("og:image") ||
    metaMap.get("twitter:image") ||
    metaMap.get("twitter:image:src");
  if (rawImage) {
    try {
      const decodedImg = decodeHtmlEntities(rawImage).trim();
      const resolved = new URL(decodedImg, baseUrl).href;
      if (isSafePublicUrl(resolved)) {
        imageUrl = resolved;
      }
    } catch {
      /* ignore invalid image URL */
    }
  }

  return { title, description, siteName, imageUrl };
}

export function detectImageMimeFromBytes(
  bytes: Uint8Array,
): "image/jpeg" | "image/png" | "image/webp" | "image/gif" | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  accept: string,
  deadlineMs: number,
): Promise<{ response: Response; finalUrl: string; cleanup: () => void } | null> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafePublicUrl(currentUrl)) return null;

    const remainingMs = Math.min(FETCH_TIMEOUT_MS, deadlineMs - Date.now());
    if (remainingMs <= 50) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remainingMs);
    const cleanup = () => clearTimeout(timer);
    let res: Response;
    try {
      res = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: accept,
          "Accept-Language": "ja,en;q=0.8",
          "User-Agent": LINK_PREVIEW_USER_AGENT,
        },
      });
    } catch {
      cleanup();
      return null;
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("Location");
      await res.body?.cancel().catch(() => undefined);
      cleanup();
      if (!loc || hop === MAX_REDIRECTS) return null;
      try {
        currentUrl = new URL(loc, currentUrl).href;
      } catch {
        return null;
      }
      continue;
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      cleanup();
      return null;
    }

    return { response: res, finalUrl: currentUrl, cleanup };
  }

  return null;
}

async function readHtmlPrefix(response: Response, maxBytes: number): Promise<string | null> {
  if (!response.body) return null;
  const reader = response.body.getReader();
  let total = 0;
  const decoder = new TextDecoder("utf-8");
  let html = "";

  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const take = Math.min(value.byteLength, maxBytes - total);
      const slice = take === value.byteLength ? value : value.subarray(0, take);
      total += slice.byteLength;
      html += decoder.decode(slice, { stream: true });
      if (/<\/head>/i.test(html)) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    html += decoder.decode();
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }

  return total > 0 ? html : null;
}

async function fetchOgpImage(
  imageUrl: string,
  deadlineMs: number,
): Promise<LinkPreviewResponse["image"] | undefined> {
  const fetched = await fetchWithSafeRedirects(
    imageUrl,
    "image/jpeg,image/png,image/webp,image/gif,*/*;q=0.5",
    deadlineMs,
  );
  if (!fetched) return undefined;

  try {
    const contentType = (fetched.response.headers.get("Content-Type") ?? "").toLowerCase();
    if (contentType.includes("svg") || contentType.includes("html")) {
      await fetched.response.body?.cancel().catch(() => undefined);
      return undefined;
    }

    const bodyResult = await readBytesWithLimit(fetched.response, MAX_IMAGE_BYTES);
    if (!bodyResult.ok || bodyResult.data.byteLength === 0) {
      return undefined;
    }

    const detectedMime = detectImageMimeFromBytes(bodyResult.data);
    if (!detectedMime) return undefined;

    return {
      mime: detectedMime,
      base64: bytesToBase64(bodyResult.data),
    };
  } finally {
    fetched.cleanup();
  }
}

export async function fetchLinkPreview(rawUrl: string): Promise<LinkPreviewResponse | null> {
  if (!isSafePublicUrl(rawUrl)) return null;

  const deadlineMs = Date.now() + TOTAL_PREVIEW_TIMEOUT_MS;
  const fetched = await fetchWithSafeRedirects(
    rawUrl,
    "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
    deadlineMs,
  );
  if (!fetched) return null;

  let html: string | null;
  try {
    const contentType = (fetched.response.headers.get("Content-Type") ?? "").toLowerCase();
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      await fetched.response.body?.cancel().catch(() => undefined);
      return null;
    }

    html = await readHtmlPrefix(fetched.response, MAX_HTML_BYTES);
  } finally {
    fetched.cleanup();
  }
  if (!html) return null;

  const ogp = parseOgpFromHtml(html, fetched.finalUrl);
  if (!ogp.title && !ogp.description && !ogp.imageUrl) {
    return null;
  }

  const hostFallback = new URL(fetched.finalUrl).hostname.replace(/^www\./i, "");
  const title = ogp.title ?? hostFallback;
  const image = ogp.imageUrl ? await fetchOgpImage(ogp.imageUrl, deadlineMs) : undefined;

  return {
    url: fetched.finalUrl,
    title,
    ...(ogp.description ? { description: ogp.description } : {}),
    ...(ogp.siteName ? { siteName: ogp.siteName } : {}),
    ...(image ? { image } : {}),
  };
}
