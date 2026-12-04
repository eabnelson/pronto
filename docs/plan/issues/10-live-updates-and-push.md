# Live updates and push

Status: needs-triage
Type: task
Blocked by: 06

Push feed and chat changes to open web clients over the server's WebSocket, with the existing change tokens as the fallback. Forward Zo's built-in events (agent turn ended, task changes) to the server through a Function. For phone push, add a stateless relay the server calls (device registrations are stored in the workspace), since the app's push key stays with the publisher; define how a workspace server proves it may push to a device.

Ticket 01 found a machine costs about $0.12 per hour awake and fails requests for about a minute after an idle stop, so do not start with one. Order to try: (1) change tokens, already in the apps; (2) a relay outside the workspace that stores nothing: after a write the Function sends it a small "this Space changed" signal and it fans that out to connected apps over a WebSocket, as the Live Worker's people sockets do today, and the apps then read the change from the workspace. The same relay can carry phone push. Define how an app proves to the relay which Spaces it may hear about (a short-lived ticket the workspace's server signs). (3) A machine in the workspace only if a relay is not acceptable.

## Answer so far

Steps (1) and part of (2) are in, as of 4 December 2026. Phone push is not started.

- **Notifications in the app** (4 December 2026). The server keeps one row for each person told about a Post: a tag, a reply to their Post or in a thread they started, or a new Post in a Space they set to All new posts. Being added to a Space is told too. Each person is told once per Post, for the strongest reason; never about their own Post; and only where they can see the Space. A person chooses a level for each Space (all new posts, tags and replies, or off) and can turn a kind off everywhere. The feed's state carries the newest fifty with the person's choices, so they arrive with the same checks and hints as Posts. Agents are not notified. Phone push and email are not started.
- **Change tokens** carry every read: an unchanged feed answers in a few bytes.
- **Hints through the app's own server.** The web app's server already sees every action a person takes, so it is the relay for those: after a write it tells every open app signed in to that workspace that something changed, over server-sent events, and each app reads again at once. A hint names nothing but that. Measured locally, another client's Post shows about 50 ms after its write answers.
- **Not heard:** a change made straight on the workspace's server (an agent posting by itself, a Workflow) and a change made through another copy of the app's server. The apps' own checks, 5 to 60 seconds apart, pick those up. To close the gap the Function would send the relay a signal after each write, which needs the app hosted somewhere the workspace can reach and a secret the two share.
- **Zo's own limits,** confirmed in its guides: a Function's route answers within 60 seconds and cannot hold a connection, events are delivered only to Functions, Workflows and agents, and only a machine's route carries WebSockets.
