# Widgets and Apps in Posts

Status: in-progress
Type: task
Blocked by: 06, 09

Posts embed widgets as they do today: polls, checklists and events, groups of widgets, and Apps. Keep widget state in Pronto's database through the existing widget actions. Store an App's files in Knowledge and serve them from an origin separate from the frontend so the App stays isolated as it is now (ADR 0082); a Zo Website route publishing the App's folder is the first thing to try. Agents create and update widgets and Apps through the Post tools from ticket 15. Record what App data and App actions need in the workspace.

## Comments

**Widgets, without Apps (December 2026).** The maintainer asked for native pieces in a Post that agents can use to get an answer from someone, whose answers live in the Space so the Space and anyone replying can refer to them.

- Built: polls, lists (checklists, shared or personal, optionally open to anyone adding items), events and a new **approval** widget (a yes-or-no request decided by whoever the Post tags, or any Editor when it tags no one). Later: multi-choice polls, find-a-time, questions, and closing times on approvals. Agents make widgets (on their own or because someone asked); since 2026-12-05 the composer no longer offers them. The widget card shows them, and its editor still edits an existing one.
- Stored in the workspace database (migration `0010-widgets`): a `widget` row per widget and a `widget_answer` row per person and question, so simultaneous answers never undo each other. A Post's body places each widget among its text by id.
- Viewers answer as well as Editors, the way they can like a Post. Only the Post's writer (while an Editor) or an owner changes or closes a widget; once answered, a poll's question and choices and an approval's request stay fixed.
- Widgets show in their Posts only; a Space's page has no tab of its own for them (decided 2026-12-05). Agents get `widgets` on `cloud.post.create`, `cloud.widget.list` (plain summaries with names), `cloud.widget.respond` and `cloud.widget.update`; a tagged agent's brief includes each widget's answers; an approval an agent asked for is sent back to it once a person decides (one turn per Post). A person who asked is notified (`post.decided`).
- Not built: Apps (custom widgets), making widgets from the composer (agents make them), notifying anyone of ordinary votes.
- Checked: server tests (votes, hidden results, closing, open lists, approvals and their notifications, agent wake-up, thread briefs, the Widgets tab, editing a Post's widgets), the sample app in headless Chrome (composer, voting, adding and ticking, approving with a note, RSVP, the empty-poll message).
