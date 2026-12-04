# Contacts and Space access

Status: needs-triage
Type: task
Blocked by: 05, 06

Contacts are the workspace's members and agents, so there is no separate list to maintain. Everyone who uses Pronto is already a Zo user and a member of the workspace (decided 3 December 2026): there are no Contacts outside it, Pronto invites no one, and nobody is held to particular Spaces. The server reads Zo's member and agent lists with its own identity, because a member with no workspace role cannot list them (ticket 05, second Answer), and adds a picture and Space access. Contacts have no stored tag: typing `@` searches members and agents by name, and the Post or message records the tagged Contact's id, so two people with the same name stay distinct.

A Space has a list of Viewers and a list of Editors (decided 3 December 2026). A Viewer can only look; an Editor creates Posts and interacts (replies, likes, widgets, uploads, adding things to the Space). The lists are the Space's two Zo groups, shown and edited on the Space's profile; adding a person or agent to a list adds them to the group, as the signed-in person. Workspace owners are Editors of every Space. Home, the catch-all Space made at setup, has the built-in Workspace members group as its Editors.

Zo is the source of Space access for members and agents: View is read-only access to the Space's Knowledge folder and Edit is read, edit and create, granted to the Space's groups, in the way ticket 05 settles. The server reads Zo's answer and filters Posts, chats and files by it; sharing a Space from Pronto changes the group's members as the signed-in person, picking from people and agents already in the workspace, and a change made in Zo shows in Pronto. Keep the role names and checks of `packages/authorization` in front of that answer so the apps see the same Owner, Edit and View they do today.

## What shipped

Shipped on 3 December 2026: a Space has Viewers and Editors, kept as two Zo groups the server makes and changes. The Space's maker and workspace owners always see and edit it. Sharing is done from the Space's page. Everyone is a workspace member already, so there are no invitations.

Decided on 4 December 2026:

- **Every Space has Viewers and Editors.** There are no Spaces open to the whole workspace apart from Home, which everyone, person or agent, is an Editor of and which is not shared from the app.
- **A role across the workspace puts someone in every Space.** The server reads Zo's grants at the workspace and maps the role: Full access, Edit or Create makes an Editor of every Space; Read, View or Use makes a Viewer. A grant to a group counts for its members. The Share dialog lists these people as there by their role in the workspace, and they are changed in Zo, not in the app. A Space's own list can raise such a Viewer to Editor. The mapping of Zo's six roles onto two is the builder's reading of the decision and awaits the maintainer's confirmation.
- **Agents hold the same roles as people.** An agent can be a Viewer or an Editor of a Space, by the Space's list or by a role across the workspace.
- **Names may show where access does not reach.** A reader sees the name of a tagged person, agent or Space they cannot open or tag, and the Topic editor lists every tag used in the workspace, since everyone is in the same system.
- **The `open` column is unused.** It stays in the schema so the earlier server keeps working if a deploy is rolled back; drop it with the next schema change.
