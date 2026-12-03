# Live updates and push

Status: needs-triage
Type: task
Blocked by: 06

Push feed and chat changes to open web clients over the server's WebSocket, with the existing change tokens as the fallback. Forward Zo's built-in events (agent turn ended, task changes) to the server through a Function. For phone push, add a stateless relay the server calls (device registrations are stored in the workspace), since the app's push key stays with the publisher; define how a workspace server proves it may push to a device.

Ticket 01 found a machine costs about $0.12 per hour awake and fails requests for about a minute after an idle stop, so do not start with one. Order to try: (1) change tokens, already in the apps; (2) a relay outside the workspace that stores nothing: after a write the Function sends it a small "this Space changed" signal and it fans that out to connected apps over a WebSocket, as the Live Worker's people sockets do today, and the apps then read the change from the workspace. The same relay can carry phone push. Define how an app proves to the relay which Spaces it may hear about (a short-lived ticket the workspace's server signs). (3) A machine in the workspace only if a relay is not acceptable.
