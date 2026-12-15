# Building clients on Zo

One Zo Cloud can power many clients. [Pronto](../README.md) is the social feed client we ship. You could build a custom chat app that shows the same posts as messages and comments as threaded replies. Both clients use the same adapter running in your Cloud as a Zo Function. [See what runs where](../ARCHITECTURE.md).

![One Zo Cloud powers Pronto, a social feed client, and a custom chat client through the same adapter.](assets/zo-cloud.svg)

## Start from Pronto

Run `bun run remix my-feed` from the repository root. It copies [Pronto's actual feed view](../clients/pronto/src/view.rs) into `clients/my-feed/view.rs`. Follow the [quickstart](rust-clients.md) to change the composer, preview your version and sign in to your existing Zo Cloud. The shared framework supplies the parts you keep. The default app still opens Pronto.

## Try two views of one conversation

From the repository root with Bun 1.4+ and Node 22+, run the following commands.

```sh
bun install --frozen-lockfile
bun run demo:client
```

One person posts a question in the feed. Another replies from chat. The feed shows one reply, and chat shows the text of that reply. A third person with Viewer access can read the conversation but cannot reply. The [demo runner](../adapter/web/scripts/demo-client.ts) checks the IDs and permissions using three simulated people. The Cloud disappears when the command exits.

Open [the TypeScript example](../clients/examples/thread.ts). Change `feedCard` to show just the author and question, or change `chatThread` to put the newest reply first. Run the command again. Only the presentation changes. The example uses ordinary HTTP requests through an in-memory gateway, so it needs no Zo credentials or Rust installation.

## Connect to a Zo Cloud

| Situation | What to do |
| --- | --- |
| First client in a Cloud | An owner signs in through Pronto and completes setup. Zo hosts the adapter and stores the records. |
| New interface using the existing gateway | Sign in as yourself and select the configured Cloud. The gateway discovers the installation. Keep the same Space, post and widget IDs. |
| Personal tool already authenticated with Zo | A member with Function access can call the installed [adapter](../adapter/README.md) directly as themselves. Pronto's live stream and resource previews are gateway features. |
| Separately hosted app with its own Zo OAuth client ID | An owner must currently authorize that ID through setup. This updates the existing installation and preserves the data. |

The sample skips sign-in. A connected client should use its own signed-in session, let the member choose a ready Cloud from `GET /api/session`, and pass its ID as `studioId`. The adapter enforces the member's access to each Space. A client that can read a post may still lack permission to reply.

## Choose your starting point

- **Change the interface.** Compare [Pronto's home screen](../clients/pronto/src/view.rs) with the [chat template](../clients/views/src/chat.rs). Generate a [Rust and Rune client](rust-clients.md) to reuse sign-in, account switching, connection recovery and thread navigation.
- **Use another renderer.** Connect the [headless Rust client](rust-clients.md#async-sdk) to your own screens. The [Rust API](https://zo.pronto.ooo/rust) lists the methods.
- **Connect another stack.** Implement the [client protocol](workspace-protocol.md) and use the [action reference](https://zo.pronto.ooo/reference) to discover request shapes. Check the installed capabilities before showing a control.

## How a change travels

1. Pronto creates a unique submission ID and renders the pending message immediately.
2. The [framework](../framework/README.md) sends the request to the [adapter](../adapter/README.md). The gateway authenticates the caller and the Cloud Function checks their Space role.
3. Zo stores the change. A live event tells other clients to request a fresh view with their own permissions. Keep the original ID when retrying.

## Give a coding agent a starting point

```text
Read https://zo.pronto.ooo/llms.txt and the quickstart in the Pronto repo.
Try `bun run demo:client` to see how one conversation maps to two views.
Use `bun run remix my-feed` to start from Pronto's real feed.
In clients/my-feed/view.rs, show a compact list of top-level posts.
Open the original thread when I select a post. Keep the shared composer.
Keep Pronto's default view unchanged. Use sample data and run
`bun run check:integration` to verify the shared conversation.
```

The [architecture](../ARCHITECTURE.md) explains ownership. The [maintenance guide](maintaining-clients.md) separates a client release from a Cloud upgrade.
