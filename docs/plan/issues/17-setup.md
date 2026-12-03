# Set up Pronto on sign-in

Status: needs-triage
Type: task
Blocked by: 06

When a workspace owner signs in to the client with Zo and picks a workspace that has no Pronto, the client offers to set it up and runs setup as that person: it creates what tickets 01, 02 and 15 settled on (server, database, Website route, Post tools, groups and grants), shows progress, and opens the feed when the server answers. Setup also creates the Home Space, with the built-in Workspace members group as its Editors, and the narrow member policy from ticket 05's second Answer: granted to Workspace members at workspace scope, with view on Pronto's Website, so that a member with no workspace role can approve the sign-in and find the server. A member who is not an owner is told to ask an owner. The same route repairs and removes an installation, leaving nothing behind. The installation record lives in the workspace, and compute is charged to it.

The client stores nothing, so setup must survive a closed tab: keep the steps few and idempotent so signing in again finishes a failed run, and record how long a first setup takes (the current Zo Agent install takes about seven minutes; aim well under that). Ship the same steps as a package an agent can run from a prompt: the owner's default agent or a local agent signed in to the Zo MCP as the owner, since an ordinary Zo agent cannot create protected resources.
