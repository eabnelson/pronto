# Scope a person to one Space

Status: completed
Type: research

A person who joins a Space should be in the workspace for that Space only. Zo invitations add people to Workspace members with the Builder role. Find out, by reading Zo's guides and testing in the test workspace, whether a member can be held to one Space's resources: a group per Space plus a boundary or `forbid` on the member, a custom role in place of Builder, or a member-level arrangement Pronto's server enforces while Zo access stays minimal.

Also confirm how a Space maps to Zo: a tag for finding things, a group for access, and a Knowledge folder shared with that group for files agents read directly.

Zo's permissions are the source of Space access (decided 2 December 2026). Settle how: a Knowledge folder per Space, with `role_zo_read_only` for View and Knowledge full access for Edit granted to people, agents or the Space's group. Zo has no action that answers "may this person do this", so try both ways for the server to learn the answer: listing the folder's grants and group members, and reading the folder as the signed-in person. Record how a private Space is kept from other members (a protected folder, which only its one owner can share, or a workspace folder with a `forbid` that workspace owners are exempt from), and how long a change in Zo takes to show in Pronto.

A Space can hold any tagged workspace resource, and the tag gives no access by itself. Settle what adding a resource to a Space does: tag it, and grant the Space's group on it so the Space's people and agents can use it, or tag only and leave access as it is.

Answer: the recommended mapping for members and Space-scoped members, with what each can see in Zo outside Pronto.

## Answer

Researched and tested on 2 December 2026 in the test workspace, as its owner, with Zo's guides and source read from the latest main. Other members were stood in for by three service accounts called over HTTP with their own tokens, and by one test agent. Everything created was deleted afterwards.

It works. A member can be held to their Spaces, and the server can read View and Edit from Zo. Three things in the spec and tickets need to change first.

### What changes in the spec

1. **Members no longer get Builder.** Zo stopped granting it on 24 November 2026 and removed existing grants; the guides still mention it in places. In the test workspace the Workspace members group holds no workspace role. It holds Knowledge full access on `/workspace`, plus whatever an owner has shared with it (there, the right to use several connections). A person is also let through to Knowledge Home and file search, which show only what they can read, and has their own private folder and default agent. So a new member starts close to scoped already; what remains to close is `/workspace` and anything shared with Workspace members.
2. **A Space needs two groups, not one.** A grant to a group applies to every member, so one group cannot hold both View and Edit.
3. **A tag gives no authority and can be forged.** Anyone who may use tags and edit an object can put any Space's tag on it. Checked: a stand-in tagged its own file with the tag of a Space it was not in. The server must not treat the tag as proof.

### Recommended mapping

| Pronto | In Zo |
| --- | --- |
| Space | A row in the Pronto database holding the ids below; a folder under one Pronto folder at the Knowledge root, outside `/workspace`; a tag `space:<name>`; a people group and an editors group |
| View | `policy_zo_knowledge_read` on the Space folder for the people group |
| Edit | `policy_zo_knowledge_read`, `policy_zo_knowledge_edit` and `policy_zo_knowledge_create` on the folder for the editors group |
| Owner | Member of Workspace owners (Full access on everything that is not protected) |
| Everyone in the Studio | The same View or Edit grant made to Workspace members (not tested; built-in groups were left alone) |
| Anyone taking part | One "Pronto participants" group with the gate policy below at workspace scope |
| Held to their Spaces | Also in a "Pronto Space-only" group that carries a boundary at workspace scope |
| Agent in a Space | Member of the Space's groups, and of Pronto participants |
| Contact who is not a member | A Pronto record and a Pronto access list; nothing in Zo |

Store the folder id, tag id and group ids, never names or paths. Checked: after `zo.tag.rename`, `zo.folder.update` and `zo.group.update` the ids stay, tagged items and grants follow, and the old tag name and old path return `resource_not_found`. Policies name groups by id, so they are unaffected.

Space mapping checks: Zo accepts a colon in a tag name (the test workspace already had such tags). Folders can be created at the Knowledge root, under `/workspace`, under `/shared`, and a protected folder can sit inside a workspace folder. Tag names are at most 64 characters, and folders cannot be tagged.

### Why the folder sits outside `/workspace`

The members' only Knowledge grant is on `/workspace`. A folder outside it is reachable only through its own grants, and by owners. Checked: a stand-in with no grant got `permission_denied` on a file there and `resource_not_found` on the folder; once its group was granted, it could read. No `forbid` and no protected folder is needed.

The two ways Zo offers for a private folder were both tested and are not recommended:

- **Protected folder shared with the group.** Works for reading and editing. It has one personal owner: other workspace owners cannot reach it, and access pauses for everyone if the owner leaves or is suspended (both from the guides, not tested). Its grants are invisible to any identity that holds no grant on that folder, so the server cannot read the access list unless it is granted on every Space folder. The guide says only the owner can share it, but a stand-in holding full access on the folder shared it with another stand-in and that share worked. A service account's key counts as started by the person who made it, here the folder's owner, so this may not hold for a second real person.
- **Workspace folder plus a `forbid` "unless principal in the group".** Works: the stand-in in the group could read and edit, the one outside got `permission_denied`, the folder vanished from its listings, search and tag results, and a direct read grant did not override it. An owner placed in the forbidden group could still read, so owners are exempt. The costs: a `forbid` must list every action by name (a wildcard is refused), it needs one policy per Space, and View needs a second one. Inside `/workspace` every member already holds full access including sharing, so a Space member could grant the folder to someone else (checked) or revoke grants. The server also cannot work out effective access from grants when forbids are in play.

Workspace owners can read every Space in the recommended layout, as they can with a `forbid`. Hiding a Space from owners needs a protected folder and is left out.

### Edit needs a gate, and so do agents

A folder grant alone cannot create a file or folder: Zo checks the create at the workspace first, then at the folder. Checked: a stand-in with full access on a folder got `permission_denied` on `zo.file.create` until it also held a workspace-scope permit. Listing a folder (`zo.kb.list`) and file search have the same first check. People pass it for listing and search without a grant; agents and service accounts do not (the test agent read a file by id but got `resource_not_found` listing its folder).

One custom policy fixes all three without widening access. It permits `zo.file.create`, `zo.file.prepare_create`, `zo.folder.create`, `zo.kb.list` and `zo.kb.search` unless the resource is a folder or a file, so it passes the workspace check and nothing else. Granted at workspace scope, the stand-in could then create and list only in folders it was granted, search returned only those files, Home was empty, and `/workspace` stayed `resource_not_found`. Granting the built-in `policy_zo_knowledge_create` at workspace scope instead would allow adding files to every workspace folder.

Use read, edit and create for Edit rather than `policy_zo_knowledge_full_access`: full access includes creating and revoking grants on the folder, which makes every editor a manager of the Space's access. When full access, `role_zo_edit` or `role_zo_full_access` is found on the folder, treat it as Edit.

### How the server learns the answer

Use grant listings, with the server's own identity. It needs `policy_zo_permissions_read` at workspace scope; a role on the folder alone is refused.

- **One person, one Space:** `zo.grant.list` filtered by `applies_to` the person and `scope` the Space folder. One call, 0.4 to 1.5 seconds. It returns every grant on that folder that reaches the person, directly or through any group, with its roles and policies. That gives View or Edit.
- **Whole Space:** `zo.grant.list` filtered by `scope` (about 1 second) plus `zo.group.list_members` for each group named (0.2 to 0.3 seconds each). This also returns members' email addresses.
- **One person, every Space:** `applies_to` alone. It took three pages and 3.5 to 6 seconds; pages can be short or empty, so follow the cursor to the end.

The listing covers that exact folder only. Access that comes from higher up does not appear, so the server adds two rules: a member of Workspace owners is Owner of every Space, and a workspace-scope grant that includes Knowledge read (found with the `applies_to` listing) is View of every Space. Forbids and boundaries are not evaluated; the recommended layout uses none on Space folders.

Reading the folder as the person was also tested. Allowed returns the file or listing in 0.2 to 0.5 seconds. Denied is `permission_denied` (HTTP 403) for a file by id, taking 0.5 to 3 seconds, and `resource_not_found` (HTTP 404) for a folder by id or path. It answers only yes or no, since no harmless call tells View from Edit, and it needs the person's token, which the server does not have when it builds a feed or sends a push in the background. Use it as a cross-check when a signed-in person opens a Space, and let a denial win.

Zo applies a change on the next call: a stand-in removed from its group was denied seconds later, and a new grant worked at once. Staleness is therefore only the server's cache. Cache per person and Space for 60 seconds for reads, clear the entry whenever Pronto itself writes a grant or membership, and check live before any write (posting, sharing, uploading). A change made in Zo then shows in Pronto within a minute. There are no events for grant changes. `zo.group.get` returns a revision that rises with every membership change and takes about 0.3 seconds, so it can serve as a cheap probe.

### Holding a member to their Spaces

- Workspace members cannot be edited. Writing the group returns `conflict` (from the action reference, not tested), and an invitation can name only the two built-in groups. Joining a Space is therefore two steps: invite, then add the person to the Space's groups once they accept.
- A boundary on a group works. A stand-in holding Read, Use and Create on the whole workspace was added to a group carrying a boundary: a permit list of Knowledge and tag actions, "unless the resource is in" one named folder. It lost task, agent, member and group listings and everything under that folder, and kept the rest. For the fork the boundary lists what a Space-only person needs and excludes `/workspace`. It also caps anything shared with Workspace members later, which a `forbid` on `/workspace` would not.
- A custom role in place of Builder is no longer needed, since there is no Builder to replace.

What a Space-only person could still see in Zo outside Pronto, under this arrangement:

- The workspace by name, when they sign in to Zo.
- In Knowledge: the folders of their Spaces with the same files Pronto shows, their own private folder, and search over those.
- The names of every tag, including `space:<name>` for Spaces they are not in, if they are given tag read. Checked with a stand-in.
- Their default agent, which acts with their permissions, and the feedback and support actions every member has.
- Not: other members, agents, tasks, machines, databases, Functions, connections, files in `/workspace`, or other Spaces. Posts live in the Pronto database and are never visible in Zo.

An ordinary member who is not held to Spaces also has everything in `/workspace` and whatever is shared with Workspace members.

### Adding a resource to a Space

Tag it, grant the Space's groups on it, and record it in the Pronto database.

- `zo.tag.items` returned the tagged file, task and agent, narrowed by kind when asked, and only what the caller could read: the stand-in under a `forbid` did not get the forbidden file, and a Space-only stand-in got an item only after its group was granted on it.
- Grants to the Space group on an agent and on a single task both worked; the stand-in could then `zo.agent.get` and `zo.task.get` them. `zo.agent.list` and `zo.task.list` stayed refused, so the server finds a Space's resources through the tag or its own table.
- Give the people group the kind's read policy, plus use where the Space should run the thing (agents, Functions, Workflows, databases), and the editors group the kind's edit policy. For files, prefer putting them in the Space folder, which needs no grant.
- The grant can be made by the resource's creator, by a workspace owner for a workspace resource, or by the personal owner for a protected one (from the guides; tested as an owner). Run it as the signed-in person. If they cannot grant, tag only and say that the Space's people will see it only if they already have access.
- Because tags can be forged, show a tagged item as part of a Space only when the Pronto table lists it or a Space group holds a grant on it.
- Tasks are always visible to anyone with task read on the workspace, whatever Space they are tagged with. Renaming or deleting a tag needs Full access.

### What each kind of Contact sees in Zo outside Pronto

| Contact | Sees |
| --- | --- |
| Owner | Everything except other people's protected resources |
| Member | `/workspace`, what is shared with Workspace members, and their Spaces |
| Space-only member | Their Spaces' folders and granted resources, as listed above |
| Agent | Only what it is granted: files in its Spaces by id or path, and listing and search once it holds the gate |
| Contact who is not a member | Nothing; they have no Zo identity |

### Tested live, and not

Tested with stand-ins: both private-folder methods, the owner exemption, View against Edit, the gate policy, the group boundary, grant and member listings with timings, reads as the caller, tags, resource grants, renames, and the agent.

Read from guides or source only: what a second workspace owner sees of a protected folder, an owner leaving, editing Workspace members, invitations, and that people pass the listing and search check without a grant.

A service account differs from an invited member in ways that limit this. It is not in Workspace members, so that group was imitated with a test group. It has no private folder or default agent. It does not pass the listing and search check that people pass. Its calls count as started by the person who made its key. Nothing here was seen through the Zo web app as a capped person.

### Open risks

1. No real invited member was tested. Before ticket 07 is built, invite one test person and repeat the Space-only checks, including what the Zo app shows them.
2. Zo's member defaults changed days ago and the guides disagree with each other. They may change again.
3. Between accepting an invitation and being added to the Space-only group, a new member holds full access on `/workspace`. The server should add them as soon as they appear in the member list. Putting the cap on Workspace members itself would close the gap; it was not tested.
4. To create groups, add members and write grants, the server's identity needs permission administration, which is close to full control. The alternative is to run every share as the signed-in owner. Decide in ticket 07.
5. Custom policies name folders and files by a generated Cedar type name. Read it from a built-in policy during setup; do not hard-code it.
6. Space names leak through the tag list, and tasks cannot be private to a Space.
7. Access changes made in Zo reach Pronto only when the cache expires; there is no change feed.
8. Workspace owners can read every Space.

## Answer, part two: a real member (3 December 2026)

Open risk 1 is closed. A second person in the test workspace, an ordinary member with no workspace role, signed in to Zo through the local development client, and the checks ran with that person's own sign-in. The maintainer approved Zo's screen. Everything created was removed afterwards.

### A member with no workspace role can do almost nothing in Zo

This is how Zo now leaves a newly invited member. With their own sign-in the member was refused (`permission_denied`) for `zo.workspace.get` and for listing members, agents, resources, Websites, Functions, databases, groups, tags, tasks, machines, connections, Workflows, schedules, policies, roles and grants. What worked: the session (it names the workspace, with no role), Knowledge home (their private folder and `/workspace`), and search over files they can read.

Three consequences for Pronto:

1. **They cannot sign in to any outside app.** Zo's approval screen first lists the service accounts the person may act as. That list is refused, so the screen shows "Couldn't load the service accounts" and Allow stays off. Seen live, then fixed two ways: `policy_zo_identities_view` at the workspace (it works, and shows the member the names of every service account), or the narrow policy below (it works and shows none).
2. **`zo.workspace.get` cannot tell an owner from a member**, as ticket 03 assumed. An owner gets `caller.workspace_membership: "owner"`; a plain member gets `permission_denied`. Treat a refusal as "member".
3. **A member cannot find Pronto's Website.** `zo.website.list` is refused. With view granted on that one Website, `zo.website.get` by id works, but neither the list nor search finds it. The narrow policy fixes this too.

### One narrow policy for people who use Pronto

A custom policy that permits list actions only at Zo's workspace-level check, written as `permit(... action in [...], resource in ?resource) when { resource is Zo::Workspace }`. Zo checks a list at the workspace first and then filters each row, so the caller gets only the rows they already hold a grant on. Tested with `zo.service_account.list`, `zo.website.list` and `zo.agent.list`, granted to the member at workspace scope:

- the approval screen's call returns an empty list, so sign-in works and no service account name is shown;
- `zo.website.list` returns exactly the one Website the member was granted view on;
- `zo.agent.list` returns only the member's own default agent;
- lists not named in the policy stay refused.

Setup should create this policy, grant it to the built-in Workspace members group at workspace scope, and grant that group view on Pronto's Website. The gate policy from part one (create, list and search in Knowledge) can be the same policy. A Website's generated address is `<website slug>-<workspace slug>.zo.site`, which the session does not reveal, so discovery still goes through `zo.website.list`.

### View, Edit and Home hold for a real person

Two test Spaces and a Home folder under one folder outside `/workspace`; a Viewers group and an Editors group on the first Space; Home granted to the built-in Workspace members group (read, edit and create). That grant to the built-in group was accepted and worked.

| As | Result |
| --- | --- |
| Viewer of Space A | Lists and reads Space A and Home. Space B is `resource_not_found` (folder) and `permission_denied` (file by id). Cannot create anywhere. Search returns only files in Space A and Home, with paths cut to the part they may see. |
| Editor of Space A, no gate | Still cannot create, in Space A or in Home: Zo's workspace-level check refuses first. |
| Editor of Space A, with the gate | Creates, edits and deletes files in Space A, and creates in Home. Space B stays refused. Edit includes moving a file to Trash. |
| Any of the above | Cannot list the Space folder's grants or the groups' members, cannot add themselves to the Editors group, cannot grant themselves Space B, cannot re-share Space A. |

So the member cannot read a Space's Viewers and Editors from Zo. The server reads them with its own identity and shows them.

A member's calls took 0.3–0.9 s when allowed and about 1 s when refused; a file create took 3–4 s.

### Held to one Space

The member was added to a group that carries a boundary at workspace scope: a permit list, "unless the resource is in" `/workspace` or the Home folder. Then `/workspace` and Home were `resource_not_found`, search outside Space A returned nothing, Knowledge home showed only the private folder, and creating in Space A still worked. The sign-in refresh kept working.

A boundary caps everything, so it must name every action Pronto needs for such a person, including the list actions in the narrow policy above. `zo.sign_in.revoke` was not in the list and was refused, so that person could not end their own sign-in through the API. Add it (`policy_zo_sign_ins_use` covers it), and check sign-out through Zo's OAuth revoke address. Whether a plain member with no boundary may call `zo.sign_in.revoke` was not tested.

### Not tested

The Zo web app as this member. An invitation and the gap before a new member is added to the Space-only group (risk 3). A member acting as an agent's sender.
