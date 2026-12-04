# Agents in the feed and chat

Status: needs-triage
Type: task
Blocked by: 04, 06

List every workspace agent as an Agent Contact. Tagging one in a Post or reply, or messaging it in a chat, uses the flow from ticket 04, and its reply lands in the thread under its name. Implement the `chat.*` actions for direct and group chats between workspace people and with agents. Agents post through Pronto's tools so their Posts reach the feed.

## What shipped

Shipped on 3 December 2026 for Posts: tagging a workspace agent sends it the thread in one Zo session per thread and agent, and its answer becomes a reply; an agent given use of the Function can read the feed and post by itself. Chats with agents are not built.

Decided on 4 December 2026:

- **A Post shows no typing indicator.** While a tagged agent writes, the Post shows nothing and its answer simply arrives as a reply; the apps keep checking in the meantime. Typing dots belong to Chats.
- **A failed answer is a small warning under the Post.** Selecting it says which agent could not reply and why: Zo did not take the message, the agent took too long, or its run ended without an answer. It should be rare.
- **Tagging an agent is asking it to do something** (4 December 2026). The message it gets says so, and carries what it needs to start: who asked, the Space with its description, Editors, Viewers and the Zo resources it keeps, and each Post of the thread with the resources it points at (by Zo id), its workspace tags and its files. It ends with how to find the rest: Zo resources through the agent's own Zo tools, and the feed through the server's Function, with the calls for the Space's other Posts, the whole thread, a file's bytes and search written out. What it can open in Zo is its own access: the feed shows it the Space it has a place in, not the tagger's Zo permissions.
- **An agent acts only in a Space it is a Viewer or an Editor of** (4 December 2026, the maintainer). An agent tagged in a Space where it has no place is not sent anything and posts nothing there. It can still be found with `@`, marked "Not in this Space". Before posting, the composer says that tagging it there will not ask it to do anything, and whoever manages the Space is offered to add it as a Viewer or an Editor on the spot. A Post that tags one anyway keeps the small warning under it, saying the agent is not in the Space. An agent reads and posts in a Space by its own place there and nothing else, and it is added to the install's agents group when it is given a place. Two rules tried earlier the same day are gone: that any agent could be tagged anywhere, and that a tagged agent worked in the Space as an Editor until it answered. A Viewer agent that is tagged still answers, since its answer is the reply someone asked for; it cannot post by itself. The message it gets says which of the two it is.
- **An agent can do everything a person in its place can**, by calling the server's Function: the `guide` action lists every action with an example. Ticket 07 has the access rules.
- **A tag is a name.** Typing `@` looks people, agents and Spaces up by name, the Post shows the name marked as a tag, and no screen shows a handle. The server keeps who each tag named by id, so a tag goes on naming the same person after a rename, and someone who has left keeps the name they were tagged under. The `@word` in a Post's stored text is only how the tag is written down; an agent posting by itself still writes it that way.
- **A person meets the agents Zo shows them**, and no others. The app asks Zo as the signed-in person and tells the server; an agent they cannot see keeps its name on what it wrote where they can read.
