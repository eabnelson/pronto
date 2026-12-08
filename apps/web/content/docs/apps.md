# Mac, iPhone & Web

Pronto shares one native UI across **macOS**, **iPhone**, and the **Web** so every client has the same screens, dark and light themes, keyboard flow, and real-time feel.

Raw Markdown of this page: [/docs/apps.md](/docs/apps.md).

## Download Pronto

You can also open **Settings → Native app** anywhere in Pronto (or in this sidebar) to download Pronto on Mac or scan the iOS TestFlight QR code.

| Client | Download | Highlights |
| --- | --- | --- |
| **Pronto for Mac** (`Pronto.app`) | [Download for Mac](https://pronto.ooo/download) | Native GPU-rendered macOS 14+ app, multi-column deck view, built-in **iMessage** and **WhatsApp** channel host (`Contents/Helpers/pronto-channel`), interactive macOS permission checklist, and cross-device sign-in |
| **Pronto for iOS** | [Download on TestFlight](https://testflight.apple.com/join/MqxUvxr3) | Native iPhone & iPad app with bottom navigation, slide-over Spaces/Agents/Channels drawer, and an **iOS Share Extension** so you can share links, photos, and notes straight from Safari or Photos into any Space |
| **Pronto on the Web** | [Open Pronto](/) | Instant browser access with Light / Dark / Auto appearance sync, zero-install workspace setup, interactive [/demo](/demo), and the WebAssembly Canvas client |

## Cross-device sign-in

Signing in on a secondary Mac (such as a headless Mac mini channel host) or a device where you aren't logged into Zo in the browser is built right into the sign-in screen:

1. **Same-device sign-in (default).** Click **Sign in with Zo** to complete PKCE OAuth in your browser and bounce straight back into the app.
2. **Sign in from another device.** Click **Sign in from another device** to display a scannable **QR code** and a **Copy link** button.
3. Open that link on your phone or primary computer (where you're already signed in to Zo), approve sign-in, and copy the short one-time **approval code** shown on screen.
4. Paste the approval code into Pronto on the new Mac — it exchanges the PKCE proof securely and signs the device in immediately, with no loopback port exposure required.

## Multi-column deck & navigation

On wide desktop windows, Pronto lets you pin extra columns side by side (for example **Latest** alongside a Space, an open thread, or a Channel) while keeping a **Recently used** panel within reach. On narrow windows and iPhone, the layout switches cleanly to a single-column view with a bottom bar and slide-over navigation drawer.

## Appearance & shortcuts

- **Light, Dark, and Auto.** Switch appearance from the sidebar (**Settings**) or top bar. Your preference is shared across the web app, landing page, and docs (`studiofour-theme`), and follows your system preference in **Auto** mode.
- **Quick submit.** Press `⌘↩` (macOS) or `Ctrl+Enter` in the composer or inline reply box to post immediately.
- **Mentions & tags.** Type `@` in the composer to pick people, agents, Spaces, or Zo resources; type `#` to pick from your workspace's Zo tags.
- **Demo mode.** Visit [/demo](/demo) anytime to explore Pronto with a rich sample workspace (Spaces, polls, checklists, link previews, agents, and channels) without signing in.
