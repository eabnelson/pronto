import { describe, expect, test } from "bun:test";
import {
  appleDateToUnixMs,
  cleanMessageText,
  inferAttachmentMime,
  matchesTagLocally,
} from "../src/imessage";

describe("iMessage channel relay helpers", () => {
  test("cleanMessageText strips macOS object replacement characters and matches trigger tags", () => {
    const raw = "\uFFFC@cloud add this picture to my design space";
    expect(cleanMessageText(raw)).toBe("@cloud add this picture to my design space");
    expect(matchesTagLocally(raw, "@cloud", true, false)).toBe(true);
    expect(matchesTagLocally("@cloud\uFFFC", "@cloud", true, false)).toBe(true);
    expect(matchesTagLocally("\uFFFC", "@cloud", false, true)).toBe(false);
  });

  test("inferAttachmentMime resolves null chat.db mime_type via UTI and extension", () => {
    expect(inferAttachmentMime(null, "public.jpeg", "IMG_0001.JPG")).toBe("image/jpeg");
    expect(inferAttachmentMime(null, "public.heic", "IMG_0002.HEIC")).toBe("image/heic");
    expect(inferAttachmentMime("", "com.apple.quicktime-movie", "clip.mov")).toBe("video/quicktime");
    expect(inferAttachmentMime(null, null, "poster.png")).toBe("image/png");
    expect(inferAttachmentMime("application/octet-stream", null, "report.pdf")).toBe("application/pdf");
    expect(inferAttachmentMime("image/webp; charset=binary", null, "pic.bin")).toBe("image/webp");
  });

  test("appleDateToUnixMs handles nanosecond and second timestamps", () => {
    const ns = 700_000_000 * 1_000_000_000;
    expect(appleDateToUnixMs(ns)).toBe(978_307_200_000 + 700_000_000 * 1_000);
    expect(appleDateToUnixMs(700_000_000)).toBe(978_307_200_000 + 700_000_000 * 1_000);
  });
});
