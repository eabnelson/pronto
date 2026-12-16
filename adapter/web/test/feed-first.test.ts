import { expect, spyOn, test } from "bun:test";
import { cachedAgents, seenAgents } from "../src/server/agents";
import type { Session } from "../src/server/session";
import { act } from "../src/server/workspace";

const session: Session = {
  person: { id: "usr_reader", name: "Alex Rivera", email: null },
  workspaces: [{ id: "wsp_launch", name: "Launch", host: "feed.example.test" }],
  refreshToken: "", accessToken: "example", idToken: "example", tokensExpireAt: 0, expiresAt: 0,
};
const request = { actionId: "studio.state.read", knownPosts: [], input: { mode: "latest" } };

test("first paint needs only the feed, then an ordinary read fills authorized previews", async () => {
  const ref = {
    kind: "resource", id: "task_example", resourceType: "task", label: "Launch",
    href: "https://example.test/launch", description: "old", detail: "private", items: ["old"], size: 5,
  };
  const page = () => Response.json({ ok: true, value: { data: {
    actors: [{ resources: [{ ...ref, addedBy: "usr_reader" }] }],
    posts: [{ text: "Plan", references: [ref] }],
  } } });
  const fetcher = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(Response.json({ result: { agents: [{ id: "agent_test" }] } }))
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(Response.json({ result: { body: "Confirmed" } }))
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(Response.json({ result: { agents: [] } }))
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(Response.json({ error: { code: "forbidden" } }, { status: 403 }));
  try {
    const first = await act(session, "wsp_launch", { ...request, feedFirst: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://feed.example.test/actions");
    const body = (n: number) => JSON.parse(String(fetcher.mock.calls[n]?.[1]?.body));
    expect(body(0).agentIds).toEqual([]);
    expect(first.body).toEqual({ ok: true, value: { data: {
      previewsPending: true, actors: [{ resources: [] }],
      posts: [{ text: "Plan", references: [{
        kind: "resource", id: "task_example", resourceType: "task", label: "Launch", href: null, available: false,
      }] }],
    } } });
    const complete = await act(session, "wsp_launch", request);
    expect(body(2).agentIds).toEqual(["agent_test"]);
    expect(JSON.stringify(complete.body)).toContain("Confirmed");
    expect(JSON.stringify(complete.body)).not.toContain("previewsPending");
    const other = { ...session, person: { ...session.person, id: "usr_other" } };
    const preview = await act(other, "wsp_launch", { ...request, feedFirst: true, preload: true });
    expect(body(4).agentIds).toEqual([]);
    expect(preview.body).toEqual(first.body);
    expect(cachedAgents("usr_reader", "wsp_other")).toBeUndefined();
    expect(cachedAgents("usr_other", "wsp_launch")).toBeUndefined();
    const denied = await act(other, "wsp_launch", request);
    expect(JSON.stringify(denied.body)).not.toContain("Confirmed");
    expect(JSON.stringify(denied.body)).not.toContain("https://example.test/launch");
    expect(JSON.stringify(denied.body)).toContain('"available":false');
  } finally {
    fetcher.mockRestore();
  }
});

test("simultaneous directory requests share one lookup for the same person and Cloud", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetcher = spyOn(globalThis, "fetch").mockReturnValue(pending.promise);
  try {
    const get = () => seenAgents("example", "usr_sample", "wsp_sample");
    const both = Promise.all([get(), get()]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    pending.resolve(Response.json({ result: { agents: [{ id: "agent_sample" }] } }));
    expect(await both).toEqual([["agent_sample"], ["agent_sample"]]);
  } finally {
    fetcher.mockRestore();
  }
});
