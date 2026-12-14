# Building clients on Zo

Create a chat app, a project board or a social feed using the same workspace records. Zo stores the data and controls access. You choose how people see and interact with it.

## Start with the social feed

[Pronto](/pronto) is the first shipped client. Follow one grocery list through a different interface. A Space becomes a channel, the original Post becomes a message and each comment becomes a threaded reply. Checking an item changes the same widget in both views.

## Choose your starting point

- **Change the interface.** Generate a [Rust and Rune client](/quickstart) to reuse account switching, connection recovery and thread navigation.
- **Use another renderer.** Connect the [headless Rust client](/quickstart#async-sdk) to your own screens. The [Rust API](/rust) lists the methods.
- **Connect another stack.** Implement the [workspace protocol](/protocol) and use the [action reference](/reference) to discover request shapes. Check the installed capabilities before showing a control.

## How a change travels

1. The client creates a unique submission ID and renders the pending message immediately.
2. The [framework](/framework) sends the request to the [adapter](/adapter). The gateway authenticates the caller and the workspace Function checks their Space role.
3. Zo stores the change. A live event tells other clients to request a fresh view with their own permissions. Keep the original ID when retrying.

## Give a coding agent a starting point

```text
Read https://zo.pronto.ooo/llms.txt and the quickstart.
Build a chat view in a new client directory. Use a Space as a channel,
root posts as messages and replies as threads. Start in sample mode.
Keep Pronto's default view unchanged. Test with the in-memory adapter.
```

The [architecture](/architecture) explains ownership. The [maintenance guide](/maintenance) separates a client release from a workspace upgrade.
