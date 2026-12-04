# Agents in the feed and chat

Status: needs-triage
Type: task
Blocked by: 04, 06

List every workspace agent as an Agent Contact. Tagging one in a Post or reply, or messaging it in a chat, uses the flow from ticket 04, and its reply lands in the thread under its name. Implement the `chat.*` actions for direct and group chats between workspace people and with agents. Agents post through Pronto's tools so their Posts reach the feed.

## What shipped

Shipped on 3 December 2026 for Posts: tagging a workspace agent sends it the thread in one Zo session per thread and agent, and its answer becomes a reply; an agent given use of the Function can read the feed and post by itself. Chats with agents are not built.
