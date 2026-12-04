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
- **Anyone who can post in a Space can tag any agent they can see** (4 December 2026, later the same day). The `@` picker offers every agent Zo shows the person, and a tagged agent is sent the thread and answers there whether or not it has a place in the Space. An agent's own Viewer or Editor place decides what it can read and post by itself. This replaces the rule from earlier that day, that an agent answered only where it was an Editor: with that rule the picker found no agents in a workspace where none had been added to a Space.
- **An agent can do everything a person in its place can**, by calling the server's Function: the `guide` action lists every action with an example. Ticket 07 has the access rules.
- **A tag is a name.** Typing `@` looks people, agents and Spaces up by name, the Post shows the name marked as a tag, and no screen shows a handle. The server keeps who each tag named by id, so a tag goes on naming the same person after a rename, and someone who has left keeps the name they were tagged under. The `@word` in a Post's stored text is only how the tag is written down; an agent posting by itself still writes it that way.
- **A person meets the agents Zo shows them**, and no others. The app asks Zo as the signed-in person and tells the server; an agent they cannot see keeps its name on what it wrote where they can read.
