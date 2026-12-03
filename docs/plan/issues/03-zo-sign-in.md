# Sign in with Zo and list workspaces as Studios

Status: completed
Type: prototype
Blocked by: 01

From the web app running locally (the existing `pronto-dev` loopback client of ADR 0069) and as a Vercel preview, sign in to Zo, read the session's workspaces, and show them as Studios. Then call the ticket 01 server in one of those workspaces as the signed-in person.

The server is reached from another origin, so Zo's visitor headers may not apply. Find the way that works: a Zo access token the server verifies, a route with public access plus the server's own check, or a redirect through the workspace's Website sign-in. Record how the server learns which member is calling, how tokens refresh (access tokens last 300 seconds; refreshes must not run in parallel), and how a workspace without Pronto installed is shown.

The frontend stores nothing: record where the Zo sign-in is kept in the browser and how it is protected.

Answer: the sign-in and request flow for web, and what differs for iOS.

## Answer

Measured on the night of 2–3 December 2026 in the test workspace, signed in as its owner, from a laptop on the US east coast. Zo's guides were read from the latest main. A page on a loopback address ran the sign-in as the local development client (`pronto-dev`). A Node 22 Function with an HTTP entrypoint and a direct-invoke entrypoint stood in for the Pronto server. The approval on Zo's consent page was clicked in a real browser. Everything created was deleted and both test sign-ins were revoked.

**Web: the sign-in lives in the frontend's own server routes, in an encrypted httpOnly cookie. Those routes call the workspace's Pronto server on a public Website route and prove who is calling with the person's Zo ID token. Everything that needs the person's own Zo rights (listing workspaces, finding the server, sharing, setup) is a call from those same routes straight to Zo.** The Zo access token never reaches code running in a workspace.

Three findings decide this:

- **A browser on another origin cannot call Zo's API.** A preflight to `/zo-system-api/v1/invoke` or `/v1/session` gets `400` with no allow-origin header for every origin tried (loopback, `localhost:3000`, the production domain, a made-up Vercel host, a `zo.site` host); only Zo's own app origins are allowed. In a real browser every such call failed, including the cacheable `GET` form. So the browser cannot even list the person's workspaces, and "tokens in the browser only" is out. Zo's token, revocation and metadata endpoints do allow any origin.
- **A public route plus the server's own check works and adds no measurable time.** Verifying a Zo token inside the Function with Zo's published key took 1 ms once the key was in memory; fetching the key on a new instance took 0.34 s.
- **A Zo access token is not tied to a workspace.** It names the person and the sign-in, and one sign-in can cover up to 10 workspaces. Handing it to one workspace's server lets whoever controls that server's code act as the person in every workspace the sign-in covers, for up to 300 seconds at a time. The ID token cannot call Zo at all.

### What signing in returns

- **Consent page.** "Authorize pronto-dev", described as "An app on this computer". It lists every workspace the person belongs to (three here), none ticked, each with an "acts as" picker: You, or one of the workspace's service accounts. Nothing was preselected and Allow stayed disabled until an identity was chosen. Choosing You ticked that workspace. It says the app "also sees your name and email". Approval returned `code`, `state` and `iss` to the loopback callback.
- **Token response** (exchange 0.59 s): `access_token`, `refresh_token`, `id_token`, `expires_in: 300`. No `scope` field came back; the request asked for `openid profile email offline_access`.
- **Access token.** A JWT (`typ: at+jwt`, ES256) with `iss`, `aud` (the System API resource, the same for every app), `sub` (`user:<user id>`), `client_id`, the sign-in's id, `iat`, `exp`, `jti`. No workspace.
- **ID token.** ES256, `aud` exactly the client id, `sub` the user id, `name`, `email`, 300 seconds. A new one comes with every refresh.
- **Keys.** One ES256 key at the issuer's `jwks_uri`. That endpoint answers `403` to a request carrying another site's `Origin`, so servers can fetch it and browsers cannot.
- **`GET /v1/session`** (0.3–0.5 s): `credential_kind: sign_in`, `approving_subject` (the person), `expires_at` (30 days after approval), `access_token_expires_at`, and one entry per approved workspace with `workspace_id`, `name` and `subject` (`type`, `id`: who the client acts as there). Only the workspace ticked at consent appeared. There is no role, owner flag, slug or picture, so **the session does not tell owners from members**.
- **Owner or member.** `zo.workspace.get` with the person's token returns a `caller` block: the principal, the client (`client_id`, `client_kind: local_app`, `access: act_as_identity`) and `workspace_membership` (`owner` here). One call per workspace, 0.8–0.9 s.
- A workspace the sign-in does not cover answers `403 insufficient_scope`. A call with no `Zo-Workspace-Id` answers `400`.
- The person can pick a service account on the consent page. Pronto must require `subject.type` to be `user` and equal to `approving_subject`, and ask the person to sign in again otherwise.

### Ways to reach the workspace's server

Medians of 20 warm calls from the laptop, in milliseconds. "Inside" is the part spent on the identity check within the Function.

| Way in | Total | Inside |
| --- | --- | --- |
| Public route, no check | 635 | — |
| Public route, ID token checked with Zo's key (recommended) | 734 | 1 |
| Public route, access token checked with Zo's key | 568 | 1 |
| Public route, access token checked by calling Zo's session endpoint every time | 988 | 409 |
| The same, answer cached for the token's life | 589 | 0 |
| Public route, `zo.workspace.get` with the forwarded token every time | 1,712 | 966 |
| `zo.function.invoke` through Zo's API, no caller lookup | 983 | — |
| `zo.function.invoke`, Function reads its own run to learn the caller | 1,771 | 846 |

The spread between the first three rows is noise; a second run gave 657, 640 and 530 for the unchecked, key-checked and cached cases. Zo's API was slower this night than ticket 02 saw: `zo.workspace.get` took 0.8–0.9 s from the laptop.

**Public route with a bearer token.**
- CORS is the handler's job and works: the Function answered the preflight and a JSON `POST` with `Authorization` from the loopback page succeeded in a real browser. The first call took about 2.2 s, preflight included. With the recommended flow the browser never calls the route, so this stops mattering.
- Zo appears to drop request headers that start with `x-zo-`: an ID token sent as `x-zo-id-token` never arrived, and the same token arrived under another header name.
- The check for an ID token: ES256 signature against the issuer's key (cache the key for an hour), `iss` is Zo's issuer, `aud` is one of Pronto's own client ids, `exp` in the future. A token whose `aud` is another app's client id was refused, which is what stops a token minted for another app being replayed. `pronto-dev` must be accepted only by a server set up for development, because any program on a computer can sign in under that id.
- The check for an access token would be the same plus `typ: at+jwt`, `aud` is the System API resource, `client_id` is Pronto's, `sub` starts with `user:`, and one session call per sign-in to prove the sign-in covers this workspace. A tampered token got `401` from Zo in 0.07–0.17 s.
- The token says who the person is, not that they belong here. The server checks membership and Space access itself, as ticket 05 describes, and caches it.

**`zo.function.invoke` with the person's token.**
- Not possible from the browser (CORS). From the frontend's server it works, and Zo checks the caller's permission to invoke.
- The handler is told nothing about its caller: its context holds a run id, a deadline, credentials and a Zo client. Zo's run record has `started_by` with the person's verified user id. The Function can read its own run, which needs Read on itself (View was refused) and costs one more Zo call, 0.85 s. That is the same lookup ticket 15 uses for agents.
- Whatever is put in the input is stored with the run and returned by `zo.function.get_run`, so a token must never travel that way.
- Slower by about 0.35 s without the lookup and 1.1 s with it. Its strength: nothing is public, and no credential of the person reaches workspace code.

**A route with authenticated access (Zo's own Website sign-in).**
- Opened in the browser it showed "Sign in to <Website>… It can't take any actions as you", already set to the Website's own workspace. After approval the Function's context carried `visitor` with `userId`, `displayName` and `email`. Zo's guide says this is not populated yet; it is.
- It only works for a page served from the same Website. From another origin the call fails, and a bearer token (access or ID) gets `401`: the route accepts its own cookie only. The sign-in is login-only, so it cannot make Zo calls as the person. It fits a frontend hosted inside the workspace, which the fork is not.

**One Function can serve both entrypoints**, as the test Function did: HTTP for the apps, direct invoke for agents, Workflows and schedules, each ending in a verified user or agent id.

### Acting as the person

- With a forwarded access token the Function called `zo.workspace.get`, `zo.workspace.member.list` and `zo.group.list` as the person: all `200`, 0.7–1.3 s each.
- With the same sign-in, from outside, `zo.grant.create` and `zo.grant.revoke` on a test resource and `zo.workspace.invitation.list` all succeeded. A sign-in that acts as the person can change permissions, which is what sharing needs.
- The Function's own identity can do none of this without grants: `zo.workspace.get` and the member list were refused.
- So sharing does not need the token inside the workspace. The frontend's server route makes the Zo calls as the person, then tells the Pronto server what changed.
- The narrower route is the ID token. What remains: a hostile workspace's server could replay a person's ID token against another workspace's Pronto server for up to 300 seconds. Before real use, bind each request to one workspace, for example with a short assertion the frontend signs with a key derived per workspace and installed at setup. Accepted for the test fork.

### Tokens and where the sign-in lives

- **Refresh** (0.33–0.59 s) returned a new access token, a new ID token and a rotated refresh token. The old access token kept working until its own expiry. The sign-in's 30-day expiry did not move.
- **Parallel refreshes are tolerated.** A second refresh with the superseded token, a moment later, returned the same replacement refresh token. Two refreshes sent at the same instant both got `200` with the same replacement. Zo documents this for 60 seconds, as long as the replacement has not been used; later reuse revokes the sign-in. Reuse after 60 seconds was not tested.
- **Cookie.** Refresh token, access token, ID token and their expiry, encrypted, `httpOnly`, `Secure`, `SameSite=Lax`, host-only, an estimated 1.5 kB. Set its lifetime to the sign-in's `expires_at`. The PKCE verifier and state wait in a second short-lived encrypted cookie during sign-in. No database is needed.
- **Avoiding double refresh.** The page asks one route to refresh shortly before expiry, behind one shared promise and a cross-tab lock, and every other route uses the access token from the cookie. A route that still meets an expired token refreshes on the spot; Zo's 60-second window covers the overlap. The worst case is that the person signs in again.
- **30 days.** Once every 30 days the person goes through Zo's consent page again and picks the workspaces again. Refreshing does not extend it. On `invalid_grant` the app clears the cookie and shows sign-in.
- **Sign-out.** `zo.sign_in.revoke` with the sign-in's own token returned `changed: true`. Zo refused the same access token 0.2 s later and the refresh token got `invalid_grant`. A server that only checks the token's signature kept accepting it for its remaining life (255 s in the test), so sign-out also clears the cookie. The revocation endpoint with the refresh token does the same and can be called from a browser.

### Finding the workspace's server

Medians of 10 calls with the person's token.

| Lookup | Time | Returns |
| --- | --- | --- |
| `zo.website.list`, pick by slug | 0.76–1.2 s | Hostname, access, creator, and each route's path, access and target Function |
| `zo.tag.items` for a tag on the server | 0.83 s | Kind, id, display name, who tagged it. No hostname |
| `zo.tag.items` for a tag that does not exist | 0.29 s | `404 resource_not_found` |
| `zo.function.list`, match the name in the client | 0.75 s | Id, active deployment, visibility, creator. No hostname |
| `GET` on the server's public health path | 0.65 s | Whatever the server says. Needs the hostname |

- **Use one `zo.website.list` call from the frontend's server**, find the Website with Pronto's fixed slug, then `GET` its public health path, which names Pronto, its version and its workspace. No such Website, or no such answer, means "not set up", and an owner is offered setup (ticket 17). Keep the hostname in the cookie or in browser storage; it is not a secret.
- The hostname cannot be worked out without the call: it is `<website slug>-<workspace slug>.zo.site`, and neither the session nor `zo.workspace.get` returns the workspace's slug.
- A name, slug or tag is not proof. Any member who can create a Website could claim the slug first and receive ID tokens. Before real use the frontend should accept only a Website created by an owner; whether a member can read enough to check that was not tested.

### Vercel previews (from the code and Zo's guides, nothing deployed)

- Two kinds of client apply here: a plain id with a loopback redirect (local development, tested), or an `https` URL that serves a metadata document naming itself and listing the exact `https` redirect. There are no wildcards and the port must match.
- A preview can serve its own document at its own address and use that address as its client id. Zo fetches the document when the consent page opens, so it must be readable without Vercel's deployment protection. A protected preview cannot sign in, as ADR 0069 already says.
- The practical choice is one fixed address for the fork: a second Vercel project whose production branch is the fork, or a fixed domain such as the planned `zo.pronto.ooo`, serving its own document and callback. Per-commit preview addresses then need no sign-in of their own. Until that exists, test locally.
- Zo's guide states no rule that the document and the callback share a host, so a public document could list a fixed preview alias (not tested). The callback page would still sit behind Vercel's protection for anyone but the maintainer.

### iOS (from Zo's guides and the existing app)

- A native app has no CORS limit. It can keep the tokens in the Keychain, call Zo's API itself, and call the workspace's route with the ID token exactly as the frontend's server does. It needs no server routes.
- Zo accepts an `https` redirect or a loopback one, never a custom scheme. Today's app (`ZoAgentSetupView`, `ZoSetup.swift`) runs `ASWebAuthenticationSession` with an `https` callback on the production host, which needs the `webcredentials` associated domain, then posts the caught address to Pronto's server, which holds the verifier and makes the exchange.
- In the fork there is no such server, so the app creates the PKCE verifier and exchanges the code itself. With a fixed frontend host it keeps the `https` callback and adds that host to its associated domains. Without one it needs a listener on `127.0.0.1` inside the app and a client that lists a loopback redirect, which ADR 0069 keeps out of the production document. Refreshes are serialised in the app.

### For ticket 06

- The Function exposes an HTTP entrypoint behind a public route and reads the caller from the ID token in `Authorization`. It keeps Zo's signing key in memory, rejects any `aud` not in its configured client ids, and never receives an access token.
- The frontend gets server routes for sign-in start, callback, refresh, sign-out, the Studio list (session plus `zo.workspace.get` for the owner flag), discovery, and a proxy to the workspace's route. The browser talks only to its own origin.
- Sharing and setup run in the frontend's server routes as the person.
- Expect about 0.6–0.75 s per action at the route, plus the hop from the frontend's server, which was not measured.

### Not verified

Needs the second, non-owner member's own sign-in:

- What the session and `workspace_membership` show for a member and for a Space-only member, and whether the consent page offers them the workspace.
- Whether a member can list the Pronto Website, Function or tag, and so find the server; whether a Space-only member needs the address handed to them, for example in the invitation.
- Whether a member may invoke a workspace-visible Function by default, and whether they pass an authenticated route's access check.
- Whether a member's sign-in can make the sharing changes ticket 07 needs.
- That the server's membership check refuses a signed-in Zo person who is not in the workspace.

Other gaps:

- A sign-in covering several workspaces. Only one was approved.
- Whether an ID token is returned without the `openid` scope; today's code asks for no scope.
- The consent page for the hosted client, a preview deployment, and anything on iOS.
- Reuse of a superseded refresh token after 60 seconds, and a refresh whose answer is lost.
- Latency from the frontend's hosting region, and under load.
- All numbers are from one location on one night.

### Test resources

None remain. This check's Function, routes, grants, tag and two sign-ins were removed, along with the machine, machine image, Website and route ticket 01 left behind. The old test machine woke for about two minutes when the browser signed in to the test Website, before it was destroyed. By the price list the check cost under $0.01; the credit balance fell $0.07 over the same time with other checks running, so it does not isolate this one.
