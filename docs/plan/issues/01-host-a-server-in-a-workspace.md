# Host a server in a workspace

Status: completed
Type: prototype

Run a small Node server on a managed machine in the maintainer's test workspace and publish it through a Zo Website route with authenticated access. It needs one HTTP endpoint that echoes the verified visitor headers and one WebSocket endpoint that sends a message every few seconds.

Measure and record: time to first response when the machine is stopped (`auto_wake`), whether the WebSocket stays open for an hour, what happens to open sockets when the machine stops, and the daily cost of keeping the machine awake versus letting it stop. Also try the same HTTP endpoint as a Zo Function and record its cold start, to decide between a machine, Functions, or both (Functions for actions, a machine only for the socket).

Answer: which hosting the server uses, with the numbers. Remove the test resources afterwards unless ticket 06 will reuse them.

## Answer

Measured on 2 December 2026 in the test workspace, from a laptop on the US east coast. The machine was the smallest Zo offers (1 vCPU, 1 GiB) booted from the public `node:22-slim` image. It ran a Node server with no dependencies: `GET /echo` returns the request headers and a WebSocket sends a frame every 5 seconds. The same echo ran as a Node 22 HTTP Function on a second route of the same Website. Timing used public routes. Signed-in visitor headers were not tested; ticket 03 covers them.

**Hosting: split it.** Actions run as an HTTP Function on a Website route. A 1 vCPU / 1 GiB machine runs only the live WebSocket.

- A Function answers at any time in about 0.7 s, or 1.3–2.2 s after it has scaled to zero, and no charge for its compute appeared.
- A machine takes 2–7 s to wake, answers `404` for about a minute after every stop it was not asked to make, restarts at least once a day, and costs $0.12 per hour awake.
- Only a machine can hold a WebSocket. The app must work without the socket and treat it as a way to learn about changes sooner.

The split costs two deployables and a way for the Function to tell the machine that something changed. That path was not tested and belongs to ticket 10.

### Timings

| | Machine route | Function route |
| --- | --- | --- |
| Awake, time to first byte | Median 543 ms over 20 new connections (396–1,233 ms). Median 574 ms over 20 requests on one connection | Median 676 ms over 20 new connections (325–1,777 ms). Median 671 ms on one connection |
| From stopped or scaled to zero | 7.2 s, 4.7 s and 6.2 s in the three planned runs. Eight more wakes during other tests took 2.0–7.4 s. Median of all eleven: 4.7 s | 1.3 s, 2.2 s and 1.8 s, after 25, 21 and 21 minutes idle |
| When it goes away | After the idle timeout you set (60–3,600 s), and after `max_run_seconds` (at most 24 hours) | Somewhere between 12.5 and 21 minutes idle. It was still warm after 5 and after 12.5 minutes |
| WebSocket | Yes | No. The upgrade request got `403` |
| Limits (Zo docs) | One forced restart per 24 hours | 60 s per response, 1 MiB request and response bodies, 1,000 requests per minute per route |

About half a second of every request is spent inside Zo on both routes. Zo's own request records show 0.36–0.60 s per request while the test handlers took under 1 ms. Every action will carry that floor, so screens should fetch what they need in few calls.

### How a machine behaves

- **Starting the server.** The machine's `command` (`["node", "/srv/…/server.js"]`) starts the server on every boot, including automatic wakes. Every wake is a fresh boot: a new process, memory gone, files on disk kept. A log file the server appended to at each start kept all of its entries across 14 boots. The process never received `SIGTERM`, whether the stop was idle, requested or `max_run_seconds`, so nothing can be saved at shutdown.
- **A crash stops the machine.** Killing the server process stopped the machine. Requests then got `404`, and once `503`, for about a minute before one woke it again. Nothing restarts the process on its own.
- **An open socket keeps the machine awake.** With the idle timeout at its 60 s minimum, a socket carrying only server-to-client frames stayed open for 12.5 minutes: 150 of 150 frames arrived, the longest gap was 5.7 s, and the machine did not stop. The hour-long hold the ticket asked for was not run. The machine is billed for as long as any socket is open.
- **A silent socket is cut.** A socket with no frames in either direction was closed after 125 s with close code 1006, and the server was not told. The server needs a heartbeat and has to drop peers that stop answering.
- **A socket the server has not closed also keeps the machine awake.** The first test server left two half-closed sockets behind, and the machine was still running four minutes past a 60 s idle timeout with no client connected. Once the server closed its side when the peer closed, the machine stopped normally.
- **What the client sees when the machine stops.** On a requested stop and on `max_run_seconds` (set to 90 s for the test) the client got a clean close: code 1000, empty reason.
- **Connecting wakes it.** A WebSocket connect to a stopped machine opened after 3.9–7.0 s (five connects).
- **Requests fail for about a minute after an automatic stop.** After an idle stop, a `max_run_seconds` stop or a crash, requests do not wake the machine at first. They get `404 Sandbox not found` within about 0.5 s and WebSocket connects fail. About a minute later the next request wakes it normally.
  - Idle timeout 60 s: `404` from 76 s to 112 s after the last request, woke at 116 s. An earlier run got `404` at 90 s and woke at 97 s.
  - Idle timeout 300 s: `404` from 312 s to 357 s, woke at 362 s.
  - After `max_run_seconds`: a connect 20 s later failed, a request 111 s later woke it.
  - After a requested stop (`zo.machine.stop`) the next request woke it every time, eight times out of eight, seven of them 5–20 s after the stop.
  - Billing shows the machine really stopped 40–50 s after the last request, while `zo.machine.get` kept reporting `running` until the window closed. Clients have to retry a failed connect for at least 90 seconds. This is the main reason actions should not live on the machine.
- **Who can wake it.** On a public route every request wakes the machine, so anyone with the address can keep it awake and billed. On an authenticated route a request without sign-in did not wake it.

### What an authenticated route does without sign-in

- A plain request gets `401 Unauthorized` as text.
- A browser navigation (`Accept: text/html`) gets `302` to `/.zo/sign-in?return_to=…`.
- A WebSocket upgrade gets `403`.
- A CORS preflight (`OPTIONS`) gets the same `401` with no CORS headers. A page served from another host therefore cannot send a JSON `POST` to an authenticated route. The fork's frontend runs on another host, so ticket 03 has to settle this. On public routes `OPTIONS`, `Authorization`, `Cookie` and `Origin` reached both the machine and the Function unchanged, which leaves room for a public route where the server checks a bearer token itself.
- Zo's docs say a Function does not yet receive the signed-in visitor, while a machine gets `x-zo-visitor-*` headers. If ticket 03 finds the fork must rely on those headers, actions have to move to the machine and accept the one-minute failure window.

### Cost per day

List prices from `zo.machine.list_configurations` and `zo.billing.list_rates`: $0.000024934 per vCPU-second, $0.000008438 per GiB-second of memory, $0.09 per GiB-month of disk, $1 per million log spans.

| Case | Per day | Per 30 days |
| --- | --- | --- |
| Machine awake 24 hours (1 vCPU, 1 GiB) | $2.88 | $86.50 |
| Machine awake 2 hours | $0.24 | $7.21 |
| Function, 2,000 requests | $0.004 | $0.12 |

- Each wake also bills the idle timeout that follows the last request: $0.002 at 60 s, $0.03 at the default 900 s.
- No price is listed for Function compute, and about 50 test requests produced no billing entry for the Function. Each Function request writes two log spans and each machine request writes one; the $0.004 is those spans.
- The test machine's disk held 0.23 GiB, about $0.02 per month.
- The whole check cost $0.09 of credit: $0.087 for 44 minutes of machine time, the rest log spans. The figure comes from the usage entries for the test machine. The credit balance could not confirm it: it read $0.04 higher after the check than before.

### Not verified

- Signed-in visitor headers, and whether a client on another host can use an authenticated route at all (ticket 03).
- A socket held for a full hour, and a real 24-hour `max_run_seconds` stop. The test used 12.5 minutes and a 90 s limit.
- Whether Function compute stays free. No rate is listed today.
- Starting the server with `init: "image"` and systemd instead of `command`.
- How a server on a machine signs its own calls to Zo (ticket 02), and how a Function tells the machine about a change (ticket 10).
- The one-minute failure window was not reported to Zo. All numbers are from one location on one evening.

### Test resources left in the test workspace

A stopped test machine, the image it boots from, a test Website and its one route to the machine. Their ids are in the handoff for this ticket, not in this file. The route was public for the timing runs and is now authenticated, so nobody can wake the machine without signing in. The idle timeout is back at 900 s. Ticket 03 can reuse them for the signed-in check; destroy them after that. The test Function and its route were deleted.
