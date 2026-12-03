# Widgets and Apps in Posts

Status: needs-triage
Type: task
Blocked by: 06, 09

Posts embed widgets as they do today: polls, checklists and events, groups of widgets, and Apps. Keep widget state in Pronto's database through the existing widget actions. Store an App's files in Knowledge and serve them from an origin separate from the frontend so the App stays isolated as it is now (ADR 0082); a Zo Website route publishing the App's folder is the first thing to try. Agents create and update widgets and Apps through the Post tools from ticket 15. Record what App data and App actions need in the workspace.
