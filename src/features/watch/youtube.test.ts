import { describe, expect, it } from "vitest";
import { parseYoutubeVideoId, youtubeEmbedUrl } from "./youtube";

describe("parseYoutubeVideoId", () => {
  it("reads watch, share, shorts, and embed URLs", () => {
    expect(parseYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(parseYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(parseYoutubeVideoId("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(
      parseYoutubeVideoId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"),
    ).toBe("dQw4w9WgXcQ");
    expect(parseYoutubeVideoId("dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
  });

  it("rejects non-YouTube URLs and malformed ids", () => {
    expect(parseYoutubeVideoId("https://example.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseYoutubeVideoId("https://www.youtube.com/watch?v=short")).toBeNull();
    expect(parseYoutubeVideoId("not a url")).toBeNull();
  });
});

describe("youtubeEmbedUrl", () => {
  it("uses the nocookie embed host and JS API flags", () => {
    const url = youtubeEmbedUrl("dQw4w9WgXcQ", "https://secret-room.example", {
      allowFullscreen: true,
    });
    expect(url.startsWith("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?")).toBe(
      true,
    );
    expect(url).toContain("enablejsapi=1");
    expect(url).toContain("origin=https%3A%2F%2Fsecret-room.example");
    expect(url).not.toContain("fs=0");
  });

  it("hides the fullscreen button where fullscreen cannot be detected", () => {
    const url = youtubeEmbedUrl("dQw4w9WgXcQ", "https://secret-room.example", {
      allowFullscreen: false,
    });
    expect(url).toContain("fs=0");
  });
});
