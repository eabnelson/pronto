import { describe, expect, test } from "bun:test";
import { parseFxTwitterPost, parseSyndicationTweet, parseXOembed } from "../src/server/link-preview";
import { linkPreviewFallback, xPost } from "../src/shared/link-preview";

describe("X / Twitter link previews", () => {
  test("xPost recognizes x.com, twitter.com, mobile, alt embed hosts, and /i/status paths", () => {
    expect(xPost(new URL("https://x.com/alex_rivera/status/1900000000000000001?s=46"))).toEqual({
      handle: "alex_rivera",
      id: "1900000000000000001",
    });
    expect(xPost(new URL("https://twitter.com/alex_rivera/statuses/1900000000000000002/photo/1"))).toEqual({
      handle: "alex_rivera",
      id: "1900000000000000002",
    });
    expect(xPost(new URL("https://mobile.x.com/i/status/1900000000000000003"))).toEqual({
      handle: undefined,
      id: "1900000000000000003",
    });
    expect(xPost(new URL("https://fxtwitter.com/sam_okafor/status/1900000000000000004"))).toEqual({
      handle: "sam_okafor",
      id: "1900000000000000004",
    });
    expect(xPost(new URL("https://vxtwitter.com/i/web/status/1900000000000000005"))).toEqual({
      handle: undefined,
      id: "1900000000000000005",
    });
    expect(xPost(new URL("https://x.com/alex_rivera"))).toBeUndefined();

    const fallback = linkPreviewFallback("https://x.com/alex_rivera/status/1900000000000000001");
    expect(fallback.kind).toBe("post");
    expect(fallback.authorHandle).toBe("@alex_rivera");
  });

  test("parseFxTwitterPost extracts rich text, photos, avatar, links, and strips media t.co", () => {
    const parsed = parseFxTwitterPost({
      code: 200,
      tweet: {
        id: "1900000000000000001",
        text: "First paragraph.\n\nRead more at https://t.co/abc123 https://t.co/med999",
        raw_text: {
          text: "First paragraph.\n\nRead more at https://t.co/abc123 https://t.co/med999",
          facets: [
            { type: "url", original: "https://t.co/abc123", display: "example.test/roadmap" },
            { type: "media", original: "https://t.co/med999", display: "pic.x.com/med999" },
          ],
        },
        author: {
          name: "Alex Rivera",
          screen_name: "alex_rivera",
          avatar_url: "https://pbs.twimg.com/profile_images/123/avatar_normal.jpg",
        },
        created_timestamp: 1700000000,
        media: {
          photos: [{ url: "https://pbs.twimg.com/media/AbCdEf.jpg?name=orig", width: 1600, height: 900 }],
        },
      },
    });

    expect(parsed).toBeDefined();
    expect(parsed?.author).toBe("Alex Rivera");
    expect(parsed?.authorHandle).toBe("@alex_rivera");
    expect(parsed?.description).toBe("First paragraph.\n\nRead more at example.test/roadmap");
    expect(parsed?.mediaKind).toBe("photo");
    expect(parsed?.publishedAt).toBe("Nov 14, 2023");
    expect(parsed?.imageUrls?.[0]).toBe("https://pbs.twimg.com/media/AbCdEf.jpg?name=large");
    expect(parsed?.imageUrls?.[1]).toBe("https://pbs.twimg.com/media/AbCdEf.jpg?name=medium");
    expect(parsed?.avatarUrls?.[0]).toBe("https://pbs.twimg.com/profile_images/123/avatar_200x200.jpg");
  });

  test("parseFxTwitterPost handles videos, quote tweets, and X Articles", () => {
    const video = parseFxTwitterPost({
      tweet: {
        text: "Demo clip",
        author: { name: "Sam Okafor", screen_name: "sam_okafor" },
        media: {
          videos: [{ thumbnail_url: "https://pbs.twimg.com/ext_tw_video_thumb/1/img/thumb.jpg" }],
        },
        quote: {
          text: "Original thread note",
          author: { name: "Jo Park", screen_name: "jo_park" },
        },
      },
    });
    expect(video?.mediaKind).toBe("video");
    expect(video?.imageUrls).toEqual(["https://pbs.twimg.com/ext_tw_video_thumb/1/img/thumb.jpg"]);
    expect(video?.quoteAuthor).toBe("Jo Park @jo_park");
    expect(video?.quoteText).toBe("Original thread note");

    const article = parseFxTwitterPost({
      tweet: {
        text: "",
        author: { name: "Alex Rivera", screen_name: "alex_rivera" },
        article: {
          title: "How We Built a Native GPU Feed",
          preview_text: "Notes on layout passes, caching, and latency.",
          cover_media: {
            media_info: { original_img_url: "https://pbs.twimg.com/media/ArticleCover.jpg?name=orig" },
          },
        },
      },
    });
    expect(article?.title).toBe("How We Built a Native GPU Feed");
    expect(article?.description).toBe("Notes on layout passes, caching, and latency.");
    expect(article?.imageUrls?.[0]).toBe("https://pbs.twimg.com/media/ArticleCover.jpg?name=large");
  });

  test("parseSyndicationTweet extracts author, cleaned text, video poster, and quoted tweet", () => {
    const parsed = parseSyndicationTweet({
      text: "Check out https://t.co/doc1 https://t.co/vid1",
      entities: {
        urls: [{ url: "https://t.co/doc1", display_url: "docs.example.test/v2" }],
        media: [{ url: "https://t.co/vid1" }],
      },
      created_at: "2026-03-10T18:00:00.000Z",
      user: {
        name: "Alex Rivera",
        screen_name: "alex_rivera",
        profile_image_url_https: "https://pbs.twimg.com/profile_images/99/pic_normal.jpg",
      },
      mediaDetails: [
        { type: "video", media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/42/img/poster.jpg" },
      ],
      quoted_tweet: {
        text: "Earlier update",
        user: { name: "Sam Okafor", screen_name: "sam_okafor" },
      },
    });

    expect(parsed?.author).toBe("Alex Rivera");
    expect(parsed?.authorHandle).toBe("@alex_rivera");
    expect(parsed?.description).toBe("Check out docs.example.test/v2");
    expect(parsed?.mediaKind).toBe("video");
    expect(parsed?.publishedAt).toBe("Mar 10, 2026");
    expect(parsed?.quoteAuthor).toBe("Sam Okafor @sam_okafor");
    expect(parsed?.quoteText).toBe("Earlier update");
    expect(parsed?.avatarUrls?.[0]).toBe("https://pbs.twimg.com/profile_images/99/pic_200x200.jpg");
  });

  test("parseXOembed preserves line breaks, extracts handle, and strips pic.twitter.com", () => {
    const parsed = parseXOembed({
      author_name: "Alex Rivera",
      author_url: "https://x.com/alex_rivera",
      html: '<blockquote class="twitter-tweet"><p lang="en">Line one<br><br>Line two <a href="https://t.co/x">pic.twitter.com/abc123</a></p></blockquote>',
    });
    expect(parsed?.author).toBe("Alex Rivera");
    expect(parsed?.authorHandle).toBe("@alex_rivera");
    expect(parsed?.description).toBe("Line one\n\nLine two");
  });
});
