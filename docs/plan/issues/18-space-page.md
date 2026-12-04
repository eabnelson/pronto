# The Space page: Posts, Websites, Media, Files and resources

Status: needs-triage
Type: task
Blocked by: 06, 07, 09

A Space is a collection of Posts and the place to see and work on everything that belongs to it (decided 3 December 2026). Its page has four tabs and a profile.

- **Posts:** the Space's Posts, newest first.
- **Websites:** the Zo Websites that belong to the Space, including Apps published from its Posts (ticket 16). This takes the place of today's Apps tab (`spaceTabs` in `apps/web/src/components/studio/ui/primitives.tsx`); settle whether the fork renames the tab or the product does, since the screens are shared with the current app and the demo.
- **Media:** photos and video in the Space's Posts.
- **Files:** other files in the Space's Posts, and anything else in the Space's Knowledge folder.
- **Profile:** the Space's Viewers and Editors, and its other resources grouped by kind (agents, databases, machines, Functions, Workflows, schedules, tasks, connections). Each opens in Zo.

What belongs to a Space is what an Editor added: by tagging it with `@` in one of the Space's Posts, or with an "Add to Space" action on the page. The server records it and the web app's server puts the Space's `space:<name>` tag on it in Zo as the signed-in person, when they may. A Zo tag with no record is not shown (ticket 05: tags can be forged). Adding a resource gives the Space's two groups view on it (decided 3 December 2026), so the Space's people can see that it exists and open it; using or changing it still needs their own Zo access. The grant is made as the signed-in person; when they may not grant, say so and do not add the resource. The server keeps the list and serves it, since a member with no workspace role cannot list resources in Zo.

The `@` picker in the composer searches people, agents and resources together, grouped. People and agents come from the server (ticket 07). Resources are the ones the signed-in person can see in Zo: `zo.workspace.list_resources` when they may call it, file search always, and the resources of the Spaces they are in. A picked resource becomes a `resource` part in the Post (ticket 06).

Check the same flow on iOS in ticket 11.

## What shipped

Decided on 4 December 2026: a Post can point at any kind of thing the person can see in Zo, tasks, folders, schedules, connections, machine images, events and event subscriptions included. Zo's search finds files, tasks and named resources; folders are listed from Knowledge, two levels down, and matched by name. The `@` list floats under the text being typed, outside the layout, with people, agents and Spaces first and what Zo holds under a "Zo" heading when it arrives, so the composer does not change size during a lookup.

Decided later on 4 December 2026, by the maintainer: a Space tracks every resource its Posts point at, of any kind. They are listed on its page for as long as a Post points at them. Nothing is added to a Space by hand any more: the "Add from Zo" action, its Remove buttons and the grants it made for the Space's groups are gone, so Zo Feed never changes who can see a resource in Zo. A resource a Post points at shows under the Post as a card with its kind, name, description and a line about it now, read from Zo as the person looking. Someone Zo does not let read a resource is not shown its card or its row on the Space's page: members list what their own permissions allow, are added to Spaces by hand, and a Space gives them nothing more in Zo. Links in a Post show the page's title, description and picture, fetched by the app's server from public addresses only.

Shipped on 3 and 4 December 2026: a Space's page has Posts, Websites, Media and Files. Websites and Files list the Zo resources the Space's Posts point at; Media and Files also show the Posts that carry photos, videos and other files.
