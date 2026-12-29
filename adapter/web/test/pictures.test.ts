import { beforeAll, describe, expect, spyOn, test } from "bun:test";
import app from "../src/server-app";
import { nativeToken } from "../src/server/native-sign-in";
import type { Session } from "../src/server/session";

const session: Session = {
  refreshToken: "refresh-made-up",
  accessToken: "access-made-up",
  idToken: "id-made-up",
  tokensExpireAt: Date.now() + 3_600_000,
  expiresAt: Date.now() + 86_400_000,
  person: { id: "usr_pictures", name: "Alex Rivera", email: "alex@example.test" },
  workspaces: [{ id: "wsp_sample", name: "Sample workspace", host: "feed.example.test" }],
};
const bytes = Buffer.from("made-up picture bytes");
const version = "0123456789abcdef0123456789abcdef";
const image = (type: string) => `data:${type};base64,${bytes.toString("base64")}`;

beforeAll(() => {
  process.env.ZO_FEED_SESSION_SECRET ??= "a-made-up-secret-for-tests-only-0123456789";
});

/** Asks for a picture while the Cloud's server gives each of `replies` in turn. */
async function get(replies: Response[], { v = version, studio = "wsp_sample", signedIn = true } = {}) {
  const asked: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = spyOn(globalThis, "fetch").mockImplementation((async (url: string, init?: RequestInit) => {
    if (!String(url).endsWith("/actions")) return Response.json({ result: { items: [], next_cursor: null } });
    asked.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return replies.shift()!;
  }) as typeof fetch);
  try {
    const response = await app.request(`/api/studio/avatars/spc_plans?studio=${studio}&v=${v}`, {
      headers: signedIn ? { authorization: `Bearer ${await nativeToken(session)}` } : {},
    });
    return { response, asked };
  } finally {
    fetcher.mockRestore();
  }
}
const held = (picture: string) => Response.json({ ok: true, value: { data: { image: picture, version } } });

describe("a Space's picture", () => {
  test("is served as an image its reader can keep", async () => {
    const { response, asked } = await get([held(image("image/png"))]);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      url: "https://feed.example.test/actions",
      body: { actionId: "cloud.space.avatar.read", input: { spaceId: "spc_plans" } },
    });
  });

  test("is not kept under the address of an earlier picture", async () => {
    const { response } = await get([held(image("image/webp"))], { v: "f".repeat(32) });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  test("is asked for once more when the Cloud's server fails, and a failure is never kept", async () => {
    const failed = () => Response.json({ ok: false }, { status: 502 });
    const second = await get([failed(), held(image("image/jpeg"))]);
    expect(second.response.status).toBe(200);
    expect(second.asked).toHaveLength(2);
    const never = await get([failed(), failed()]);
    expect(never.response.status).toBe(502);
    expect(never.response.headers.get("cache-control")).toBe("no-store");
  });

  test("needs a sign-in, a Cloud the person is in, and a real picture", async () => {
    const signedOut = await get([], { signedIn: false });
    expect(signedOut.response.status).toBe(401);
    expect(signedOut.asked).toEqual([]);
    const elsewhere = await get([], { studio: "wsp_other" });
    expect(elsewhere.response.status).toBe(404);
    expect(elsewhere.asked).toEqual([]);
    const refused = await get([Response.json({ ok: false, error: { code: "not_found" } }, { status: 404 })]);
    expect(refused.response.status).toBe(404);
    expect(refused.asked).toHaveLength(1);
    expect((await get([held(image("image/svg+xml"))])).response.status).toBe(404);
  });
});
