export type MessageSegment =
  | { type: "text"; value: string }
  | { type: "link"; value: string; href: string };

// Match RFC 3986 ASCII URL characters so adjacent Japanese text (e.g. "https://example.com。行こう")
// is never swallowed into the link.
const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/gi;

const TRAILING_PUNCTUATION = /[.,!?;:'"]+$/;

function trimTrailingFromUrl(raw: string): string {
  let candidate = raw;
  while (candidate.length > 0) {
    const prev = candidate;
    candidate = candidate.replace(TRAILING_PUNCTUATION, "");

    // Strip unmatched closing brackets like ) or ] at the end of a URL,
    // while keeping balanced pairs such as Wikipedia links: /wiki/Foo_(bar).
    if (candidate.endsWith(")")) {
      const opens = (candidate.match(/\(/g) ?? []).length;
      const closes = (candidate.match(/\)/g) ?? []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      }
    }
    if (candidate.endsWith("]")) {
      const opens = (candidate.match(/\[/g) ?? []).length;
      const closes = (candidate.match(/\]/g) ?? []).length;
      if (closes > opens) {
        candidate = candidate.slice(0, -1);
      }
    }

    if (candidate === prev) break;
  }
  return candidate;
}

export function normalizeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const host = parsed.hostname;
    if (!host || !host.includes(".") || host.startsWith(".") || host.endsWith(".")) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function parseMessageSegments(text: string): MessageSegment[] {
  if (!text) return [];
  const segments: MessageSegment[] = [];
  let lastIndex = 0;

  URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_PATTERN.exec(text)) !== null) {
    const matchStart = match.index;
    const rawMatch = match[0];
    const trimmed = trimTrailingFromUrl(rawMatch);
    const href = trimmed ? normalizeHttpUrl(trimmed) : null;

    if (!href) {
      continue;
    }

    if (matchStart > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, matchStart) });
    }
    segments.push({ type: "link", value: trimmed, href });
    lastIndex = matchStart + trimmed.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }

  return segments;
}

export function extractFirstLinkUrl(text: string): string | null {
  for (const seg of parseMessageSegments(text)) {
    if (seg.type === "link") {
      return seg.href;
    }
  }
  return null;
}

/**
 * Fetching a preview reveals the URL to the Worker, outside the E2EE boundary.
 * Returns a URL only if the sender approved exactly this link; editing the link
 * afterwards withdraws the approval.
 */
export function resolvePreviewUrl(
  text: string,
  approvedUrl: string | null | undefined,
): string | null {
  if (!approvedUrl) return null;
  return extractFirstLinkUrl(text) === approvedUrl ? approvedUrl : null;
}

export function formatLinkHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}
