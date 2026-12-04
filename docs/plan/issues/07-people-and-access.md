# Contacts and Space access

Status: needs-triage
Type: task
Blocked by: 05, 06

Contacts are the workspace's members and agents, so there is no separate list to maintain. Everyone who uses Pronto is already a Zo user and a member of the workspace (decided 3 December 2026): there are no Contacts outside it, Pronto invites no one, and nobody is held to particular Spaces. The server reads Zo's member and agent lists with its own identity, because a member with no workspace role cannot list them (ticket 05, second Answer), and adds a picture and Space access. Contacts have no stored tag: typing `@` searches members and agents by name, and the Post or message records the tagged Contact's id, so two people with the same name stay distinct.

A Space has a list of Viewers and a list of Editors (decided 3 December 2026). A Viewer can only look; an Editor creates Posts and interacts (replies, likes, widgets, uploads, adding things to the Space). The lists are the Space's two Zo groups, shown and edited on the Space's profile; adding a person or agent to a list adds them to the group, as the signed-in person. Workspace owners are Editors of every Space. Home is the first Space, made at setup (what it is was settled on 4 December 2026, below).

Zo is the source of Space access for members and agents: View is read-only access to the Space's Knowledge folder and Edit is read, edit and create, granted to the Space's groups, in the way ticket 05 settles. The server reads Zo's answer and filters Posts, chats and files by it; sharing a Space from Pronto changes the group's members as the signed-in person, picking from people and agents already in the workspace, and a change made in Zo shows in Pronto. Keep the role names and checks of `packages/authorization` in front of that answer so the apps see the same Owner, Edit and View they do today.

## What shipped

Shipped on 3 December 2026: a Space has Viewers and Editors, kept as two Zo groups the server makes and changes. The Space's maker and workspace owners always see and edit it. Sharing is done from the Space's page. Everyone is a workspace member already, so there are no invitations.

Decided on 4 December 2026:

- **Every Space has Viewers and Editors**, and none is called private or public: they are just the Spaces in your workspace.
- **Workspace owners are Editors of every Space.** Nobody else is in a Space until they are added. A first attempt read Zo's six workspace roles as Editor or Viewer of every Space; the maintainer replaced it with this the same day, and that reading is gone.
- **Adding someone is easy from either side**, as two plain lists. A Space's People dialog lists its Editors and its Viewers, with a picker under each to add people and agents. The Spaces dialog on a person's or agent's profile lists what they edit and what they view, with a picker under each to add a Space and a switch on each for all Spaces. Whoever made a Space, or an owner, changes who is in it; anyone in a Space can see who else is.
- **All Spaces at once** (the Edit all Spaces and View all Spaces switches). An owner can make a person or an agent a Viewer or an Editor of every Space, the ones there are now and any made later. It is kept as two more Zo groups, made the first time they are needed, and is the owner-like standing an agent can be given.
- **Home is the first Space**, there so owners have somewhere to post from the start. It is shared like any other; only an owner changes it, and it cannot be deleted. Someone in no Space yet sees an empty feed that says so. A Post that names no Space goes to Home for whoever posts there, else to their first Space.
- **Agents hold the same roles as people**, by a Space's list or by every Space.
- **An agent can do everything through the server** that a person in its place can: make, change, share and delete Spaces, post, reply, edit, like, attach files, and make Topics. Only handing out every Space stays with owners. An agent given a place in a Space is added to the group that may call the server, when the install names one.
- **Names may show where access does not reach.** A reader sees the name of a tagged person, agent or Space they cannot open or tag, and the Topic editor lists every tag used in the workspace, since everyone is in the same system.
- **The `open` column is gone** (migration 0005, which also adds the table holding the two every-Space groups).
