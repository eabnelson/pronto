// A small client for an already signed-in gateway. Run with `bun run demo:client`.
// The demo supplies an in-memory request handler. A same-origin web app can use fetch.
type Requester = (path: string, init?: RequestInit) => Promise<Response>;
type Actor = { id: string; name: string; kind: string; canPost?: boolean };
type Post = { id: string; text: string; author: Actor; destination: Actor; replies: number };

export function workspace(studioId: string, request: Requester) {
  async function action<T>(actionId: string, input: object): Promise<T> {
    const response = await request("/api/studio/actions", {
      method: "POST",
      headers: { "content-type": "application/json", "x-studio-four-content": "1" },
      body: JSON.stringify({ studioId, actionId, input }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      throw new Error(result.message ?? `${actionId} returned HTTP ${response.status}`, { cause: result.error?.code });
    }
    return result.value.data;
  }

  return {
    feed: () => action<{ actors: Actor[]; posts: Post[] }>("studio.state.read", { mode: "latest" }),
    post: (destinationId: string, text: string) =>
      action<{ id: string }>("studio.post.create", { destinationId, text, clientId: crypto.randomUUID() }),
    reply: (parentId: string, text: string) =>
      action<{ id: string }>("studio.post.create", { parentId, text, clientId: crypto.randomUUID() }),
    thread: (postId: string) =>
      action<{ root: Post; replies: Post[] }>("studio.post.thread.read", { postId, conversation: true }),
  };
}

// Customize these two views without changing how the conversation is stored.
export function feedCard(post: Post) {
  return `${post.author.name} in ${post.destination.name}\n${post.text}\n${post.replies} ${post.replies === 1 ? "reply" : "replies"}`;
}

export function chatThread(root: Post, replies: Post[]) {
  return [
    `# ${root.destination.name}`,
    root.text,
    ...replies.map((reply) => `  ↳ ${reply.author.name} · ${reply.text}`),
  ].join("\n");
}
