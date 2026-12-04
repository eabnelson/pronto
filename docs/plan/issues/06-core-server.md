# Core server: feed, Posts, Spaces and tags on web

Status: ready-for-agent
Type: task
Blocked by: 01, 02, 03

Create `apps/workspace-server`, implementing the action contract from `packages/contracts` for the feed: bootstrap and state reads, Space create, update and delete, Post create, update, delete, move, replies and likes, and search. Posts belong to a Space and carry Zo tags, and the feed shows every Post the person can see, newest first, and can be narrowed to a Space, a Contact or a tag. Actions outside the fork's scope return the same unavailable error the demo returns.

Give the web app a `StudioClient` that points at a workspace's server, chosen after Zo sign-in, using the production components (no copied screens). Verify the feed in the test workspace next to the demo.

Build on the checks' answers. The server is one Function with a protected database (ticket 02): write each action as one statement set or stored function, since a call is one transaction. The web app's server routes hold the Zo sign-in in an encrypted cookie and forward each action to the workspace's public Website route with the person's ID token, which the Function verifies (ticket 03). The same Function is the Post tools for agents and Workflows, with the caller read from Zo's run record (ticket 15). Find the workspace's server with `zo.website.list`. Space access comes from Zo grant listings, cached for a minute (ticket 05). Post create takes a caller-chosen key. Add a `resource` Post part to the contract.

Every Post is in one Space (decided 3 December 2026). The composer shows which Space the Post is for and lets the person change it; it starts on the Space being viewed, and on Home from the main feed. Home is the catch-all Space every workspace gets at setup. Only an Editor of a Space can post, reply or like there; a Viewer can read.

From the member check (3 December 2026): a member with no workspace role is refused `zo.workspace.get`, so treat a refusal as "member". The server supplies people, agents and each Space's Viewers and Editors with its own identity, since a member cannot list them. A direct invocation's result can be read by anyone with use of the Function, so the Post tools must not return private content that way (see the spec).

Feeds (decided 3 December 2026): Latest is the one main feed. A Topic is a feed a person creates from a name and one or more tags; it shows the Posts in Spaces the person can see that carry any of those tags, newest first. The feed menu lists Latest and then the Topics, in the place today's app lists For you, Latest and the Space-category topic feeds (`feedChoices` in `apps/web/src/components/studio/ui/feed-column.tsx`); For you is out of scope, and the feed read already takes a `topic`. Add actions to create, rename, change the tags of, and delete a Topic. Topics are shared: everyone in the workspace sees the same list and anyone can create one (confirmed 3 December 2026, with matching on any of a Topic's tags).

Tags (decided 4 December 2026): a tag is one of the Zo workspace's tags, never a word of the feed's own.

- The server reads the workspace's tags with its own identity (`zo.tag.list`, which needs `policy_zo_tags_read`) and remembers them for a minute. `cloud.tag.list` gives each tag's id, name, the word that writes it in a Post, and how many Posts carry it. Everyone is offered the same list: a tag's name is not private (4 December decision in ticket 07).
- Typing `#` in the composer looks a tag up and writes `#` and its word. Zo tag names can hold spaces and punctuation and Zo cannot tag a Post, so the word is the name in lower case with `_` for anything else, and the Post keeps the tag by Zo's id beside its text, as it does for an `@` mention. The Post shows the tag's current name. A `#word` that is no workspace tag stays plain text. The maintainer has not been asked whether the composer should be able to make a new tag; today a tag is made in Zo.
- A Topic holds tag ids, chosen from the workspace's list, with the name each had when it was saved. A tag Zo no longer has stays on the Posts and Topics that carry it.
- A Post that points at a Zo resource carries that resource's tags without showing them. The app reads them as the person (`zo.tag.of`), because Zo shows a resource's tags only to someone who can see it; an agent posting by itself names them on the reference. A tag gives no access to anything (ticket 05), so a wrong one could do no more than a `#word` could. The tags are the ones the resource had when the Post was made: a later change to the resource in Zo does not reach the Post. An edit keeps them.

What a Post offers (decided 3 December 2026): reply and like. Repost and Send are left out of the fork: the server does not implement quoting a Post or sending one into a Chat, and the Post card hides those two buttons and their counts when the server says it does not support them. Do this with a capability the server reports, in the production Post card (`apps/web/src/components/studio/ui/post-card.tsx`), so the current app and the demo keep both buttons. Emoji reactions exist only on Chat messages and come with ticket 08.
