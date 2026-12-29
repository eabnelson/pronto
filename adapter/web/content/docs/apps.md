# Mac, iPhone & Web

Pronto uses the same social feed on macOS, iPhone, iPad and the web. After signing in with Zo, select the same Zo Cloud on each device to see your Spaces, Posts, replies and shared widgets.

Raw Markdown of this page: [/docs/apps.md](/docs/apps.md).

## Download Pronto

On the web, open **Settings → Native apps** for the Mac download and the TestFlight QR code.

| Client | Download | Highlights |
| --- | --- | --- |
| **Pronto for Mac** (`Pronto.app`) | [Download for Mac](https://pronto.ooo/download) | Native GPU-rendered macOS 14+ app, multi-column deck view, built-in **iMessage** and **WhatsApp** channel host (`Contents/Helpers/pronto-channel`), interactive macOS permission checklist, and cross-device sign-in |
| **Pronto for iOS** | [Download on TestFlight](https://testflight.apple.com/join/MqxUvxr3) | Native iPhone and iPad app with a responsive feed, threaded replies and shared widgets |
| **Pronto on the Web** | [Open Pronto](/) | Instant browser access with Light / Dark / Auto appearance sync, zero-install Cloud setup, interactive [/demo](/demo), and the WebAssembly Canvas client |

## Updating Pronto

- **Web.** Reload [Pronto](/) to load the current client.
- **Mac.** Starting with 0.1.2013, stable Pronto checks at launch and every four hours while open. It downloads and verifies updates in the background. Once **Update ready** appears in Settings, quit and reopen Pronto to install it, or save your drafts and choose **Restart now**. Closing the window leaves Pronto running. If a download fails, use **Retry** in Settings.
- **iPhone and iPad.** Open TestFlight and choose **Update** for Pronto, or enable automatic updates there. Build 2005 adds the [Share Extension](#share-from-iphone-or-ipad).
- **Cloud.** The [Zo adapter updates separately](/docs#cloud-updates). One owner can update the Cloud for all its members.

On Mac versions 0.1.2006 through 0.1.2012, choose **Update & restart** in Settings once to get automatic updates. For the older Sparkle app or a read-only installation, [download the signed and notarized installer](/download). Quit Pronto, open the disk image and drag Pronto into Applications on your startup disk. Pronto Next stays on its own development channel.

## Mac notifications across Clouds

Starting with 0.1.2014, Pronto for Mac checks Activity in every ready Zo Cloud on your signed-in account while the app is running. Allow notifications in **System Settings → Notifications → Pronto**. Your notification settings for each Space still apply.

Each banner names the Cloud. Click it to switch there and open the thread, Space or Activity entry. The Cloud picker shows unread counts for each Cloud, and the Dock badge combines them. Existing unread items count toward the badges without sending a burst of banners when you launch Pronto.

Starting with 0.1.2015, the selected Cloud updates live while the Pronto window is visible and focused. When you switch to another app, hide Pronto or close its window, Pronto checks on the hour. It also checks other ready Clouds on the hour. Background alerts can take up to an hour to appear.

To catch up sooner, bring Pronto to the foreground and select the Cloud you want to refresh. Quitting Pronto stops notifications until you reopen it.

## While a post is finishing

The composer closes as soon as you select **Post**. Your post appears at the top of the timeline and shows **Finishing upload…** until its photos and files are in your Cloud, then **Posting…** until it arrives. You can keep reading, write another post or switch Clouds in the meantime. On iPhone and iPad you can also leave the app. iOS allows a short time to finish, and Pronto continues when you come back.

Keep Pronto or the browser tab open until a large upload is done.

## If a post or reply is interrupted

Pronto retries temporary connection failures while the app is open. If delivery is still unconfirmed when you reopen Pronto, choose **Retry** to check or send the original message. Retrying keeps the same message ID. **Dismiss** removes the local copy and leaves any delivered post in your Cloud.

Pronto keeps pending messages in the device Keychain or the current browser tab’s session storage when available. Keep the tab open and stay signed in until delivery is confirmed. Unsubmitted drafts are lost if you close the app. So are files that were still uploading: Pronto keeps the text of that post, and **Edit** opens it so you can add the files again.

## Share from iPhone or iPad

1. After updating, open Pronto, sign in and load the Cloud you want to post to.
2. In Safari, Photos or Files, tap **Share**. Choose **Pronto** in the row of apps. If it’s missing, scroll to **More** and use **Edit** to add it to Favorites.
3. Check the Cloud name, select a Space where you can post, and add an optional note. Tap **Post**.

The sheet closes right away and the post finishes in the background. Open Pronto to see it on the timeline. If you share more than 12 MB, the sheet stays open until the files are uploaded, because iOS gives a closed sheet only a short time.

If iOS or a lost connection stops the post, it appears in Pronto with **Retry**, or with **Edit** when the files need to be shared again. To change Clouds, open Pronto and switch there first.

## Cross-device sign-in

Signing in on a secondary Mac (such as a headless Mac mini channel host) or a device where you aren't logged into Zo in the browser is built right into the sign-in screen:

1. **Same-device sign-in (default).** Click **Sign in with Zo** to complete PKCE OAuth in your browser and bounce straight back into the app.
2. **Sign in from another device.** Click **Sign in from another device** to display a scannable **QR code** and a **Copy link** button.
3. Open that link on your phone or primary computer (where you're already signed in to Zo), approve sign-in, and copy the short one-time **approval code** shown on screen.
4. Paste the approval code into Pronto on the new Mac — it exchanges the PKCE proof securely and signs the device in immediately, with no loopback port exposure required.

## Multi-column deck & navigation

On wide windows, pin columns for Latest, Topics, profiles or Activity. A Space opens as a profile. Narrow windows and phones use a single column with a bottom bar and a navigation drawer.

## Appearance & shortcuts

- **Light, Dark, and Auto.** Switch appearance from the sidebar (**Settings**) or top bar. Your preference is shared across the web app, landing page, and docs (`pronto-theme`), and follows your system preference in **Auto** mode.
- **Quick submit.** Press `⌘↩` (macOS) or `Ctrl+Enter` in the composer or inline reply box to post immediately.
- **Mentions & tags.** Type `@` for people, agents and Spaces. Type `#` to pick a Zo tag. [Resource cards](/docs#resources-and-knowledge-files-in-posts) can appear in Posts and replies.
- **Demo mode.** Visit [/demo](/demo) anytime to explore Pronto with a rich sample Cloud (Spaces, polls, checklists, link previews, agents, and channels) without signing in.
