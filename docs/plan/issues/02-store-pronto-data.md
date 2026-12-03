# Store Pronto data in the workspace

Status: completed
Type: prototype

Create a protected Zo database for Pronto and grant it only to the identity the server runs as. Confirm that another workspace member and an ordinary workspace agent cannot query it, and record whether a workspace owner can.

Port the Post tables needed for a feed (Spaces, Posts, revisions, reactions, tags) and run the feed read and a Post create through `zo.database.query` and `zo.database.execute`. Record latency awake and after idle, and where one transaction per call, the 4,000-row and 1 MiB result caps, and the 300-second idle stop get in the way. Compare with Postgres running on the machine from ticket 01 (latency, backup by machine snapshot, cost).

Answer: Zo database, machine Postgres, or a split, and which data belongs in Knowledge instead.

## Answer

Measured on 2 December 2026 in the test workspace, as its owner, with Zo's guides read from the latest main. The server and other callers were stood in for by service accounts called over HTTP with their own tokens, and by one Function. Everything created was deleted afterwards.

**Use one protected Zo database for everything structured, and Knowledge for media and App files. Postgres on the machine is not needed.** The database held the feed, kept everyone but its grantees out, and every limit had a workaround. Three things cost more than the spec assumes: each call takes about a quarter of a second however small the SQL is, one server address may make only 600 Zo calls a minute, and there are no backups.

The comparison with Postgres on the machine was deferred because the Zo database did not fail. Only its cost was worked out from the price list (see Costs).

### Who can reach it

A database created with `visibility: "protected"` and the smallest compute (1 GiB). Zo recorded the creating person as its owner and gave that person Full access on it; nobody else held a grant.

| Caller | Result |
| --- | --- |
| The creator (a person) | Everything: query, execute, migrate, change settings, delete. The only identity that can grant on it. |
| Server stand-in: a service account granted `policy_zo_database_execute` on this database only | `get`, `describe`, `query` and `execute` work. `migrate`, changing settings, delete, and granting to anyone are refused. It cannot list databases, so it must be told the database id. |
| The same, plus `policy_zo_database_migrate` | Schema changes work too. |
| Member stand-in: a service account with the Read, Use and Create roles on the whole workspace | Refused on every call. The database is missing from its database list and its grants are invisible. |
| Another owner's stand-in: a service account with Full access on the whole workspace | Refused on every call, including granting and delete. It cannot see the database either. |
| A Function, called by the owner | Refused until the Function itself was granted; then query worked. A Function never borrows its caller's access. |
| An ordinary workspace agent | Not created. Per the guides it starts with two event grants and reaches only databases granted to it. |

Builder could not be used for the member stand-in: the test workspace does not offer that role and refused the grant. Read, Use and Create together are what the role reference says Builder held (ticket 05 has the history).

Three conditions on "only the Pronto server can reach it":

1. **The creator can always reach it,** and so can that person's default agent and any client signed in as them (this test ran its first migration that way). The database must be created by a person or by something that person started, which fits setup on sign-in.
2. **The server's identity must be protected too.** The Full access stand-in could not touch the database, but it could create a credential for the workspace-visible server account, and that credential could query and execute on the database. On a protected service account the same call was refused and the account was hidden from it. The same reasoning applies to a Function that holds the grant, and to a machine that stores the credential (neither tested).
3. **One person owns it.** Per the guides, if that owner leaves or is suspended, all access pauses until they are back, and no other owner can grant, repair or delete it. Visibility cannot be changed later. The alternative, a workspace-visible database with a `forbid` for everyone but the server, survives the owner leaving but lets every workspace owner read it; it was not tested here.

Which identity the server uses: on a machine, a service account. Machines get no Zo token of their own, so the server keeps a client id and secret and exchanges them for five-minute tokens. As a Function, the Function's own identity, with the grant made to the Function.

### What was built

A simplified port of `space`, `cloud_post`, `cloud_post_revision`, `cloud_reaction` and tags: Spaces, Posts with a JSON body, a `space_id` and a parent id for replies, revisions, reactions and post tags, with the same kinds of constraints and indexes as today (checks, foreign keys, partial indexes, a generated `tsvector` column, default ids). Seeded with 5 Spaces, 3,000 Posts (600 of them replies), 11,300 reactions and 5,464 tags, all made up. The feed read is given the list of Space ids the person may see, as the spec has the server ask Zo for that.

### Latency

From a laptop outside Zo, 20 runs each, database awake, milliseconds.

| Operation | Median | Worst |
| --- | --- | --- |
| Smallest possible query (`select 1`) | 234 | 369 |
| Feed read: newest 50 Posts across 3 of 5 Spaces with like count, liked-by-me, reply count and tags | 302 | 460 |
| Next feed page (keyset cursor) | 266 | 1,256 |
| Thread read (a Post and its replies) | 272 | 667 |
| Post create: post, revision and tags as 3 statements in one call | 235 | 342 |
| Post create as one statement | 289 | 1,077 |
| Reaction toggle | 231 | 1,709 |
| Feed and Space list together in one call | 298 | 347 |
| Full-text search, ranked, with snippets | 227 | 338 |
| Feed read from inside a Zo Function | 402 | 478 |
| First call after the compute had stopped (4 real wakes) | 1,516 | 2,386 |

- Postgres itself spent 2.5 ms on the feed read and 0.14 ms on the thread read. The rest is Zo's API: a request with no token, which Zo rejects at once, already takes 130–220 ms from the same laptop. Reusing the connection made no difference (261 against 267 ms).
- The number of statements in a call hardly matters; the number of calls does. Three calls in a row is about a second.
- Under load: 8 writers incrementing one row gave the right total (80 of 80), median 234 ms. 25 clients reading the feed at once: median 392, worst 864, 46 reads a second, no failures.
- Wake: the four first calls after a real stop took 1,120, 1,207, 1,825 and 2,386 ms, and the next few calls ran a little slow.

### Idle stop

Whether the compute had really stopped was read from Postgres's own start time.

- With the idle timeout at 60 seconds (the minimum) it stopped between 75 and 100 seconds after the last call.
- With the default 300 seconds it was still running after 339, 396, 480 and 645 idle seconds, and was never seen to stop. The wake times above therefore come from the 60-second setting. Treat the 300-second stop as unconfirmed.
- Billing for the two other databases in the test workspace, both on the default, shows both outcomes: one was billed 328 GiB-seconds in the one hour it was used, the other 3,080–4,408 GiB-seconds in each of the nine hours looked at. Why the second stays awake was not looked into.

### Where the limits bite

- **One transaction per call.** A call takes 1–100 statements and commits all or none (checked: a failing second statement left nothing behind). A later statement can use an id made by an earlier one in five ways, all tested: ids made by the caller (simplest, and Pronto's ids are text already), one statement with `RETURNING` feeding further inserts, re-selecting by a natural key, a transaction-local setting, or a temp table. `DO` blocks and stored functions made by `migrate` also run from `execute`. What cannot be done is read, decide in server code, then write in the same transaction; the decision has to live in SQL, or be an optimistic revision check. A stored function that raises its own error code returned that code to the caller. `BEGIN` and two statements in one string are refused. The error never says which statement failed; use the constraint name.
- **Result caps.** At most 4,000 rows, and the default is 200: a query without `LIMIT` is cut silently with `truncated: true`. A result also stops at 10,000 JSON values, so 12 columns stop at 765 rows, and at 1 MiB, so rows of 100 kB stop at 10. A single value over 1 MiB comes back as no rows at all. A feed page is 50 rows and 27 kB, far inside. Exporting all 3,042 Posts took 4 calls and 2.3 seconds; each page was cut near 1,300 rows, so paging must continue from the last row received.
- **60 seconds.** The statement timeout is 55 seconds; a 63-second statement was cancelled with SQLSTATE `57014`.
- **Parameters and types.** Strings, numbers, booleans, null and arrays (nested, empty, with nulls) bind. JSON objects are refused: send JSON as a string with `$1::jsonb`, and a vector as its text form. Coming back, integers, booleans and arrays are native; `bigint` (so every `count(*)`), `numeric`, `jsonb` and timestamps are strings, with timestamps in Postgres form, not ISO. Each column names its type, so one small decoder covers it.
- **No connection string.** No driver, ORM, `LISTEN`, or dump. The server needs a thin client that sends statements over HTTP in place of today's SQL layer.
- **Rate limit.** 600 requests a minute per client address, and it is enforced: 900 quick queries from one address got 752 answers, then `rate_limited`, and the owner's own calls from that address were refused for the rest of the minute. A server on one machine has one address, so the whole Studio shares about 10 Zo calls a second, with Knowledge and permission calls counted too.
- **Concurrency.** Fine. Four simultaneous creates with one client id: one won, three got a unique violation. A call blocked by another call's row lock waited and then succeeded.
- **Migrations.** A numbered-SQL-file runner works: it splits a file into statements and sends them with the bookkeeping insert as one `migrate` call, so a file is one transaction. Three files applied, and a second run skipped all. It needs a statement splitter that understands dollar quotes, at most 1,000 statements a file, and `transaction: false` for `create index concurrently` (tested). The server needs the migrate grant, or the owner runs migrations at sign-in.
- **Backups.** None. Zo offers no backup, restore, branch or dump, and delete is immediate and final. A backup is Pronto's own export job paging rows into a Knowledge file.
- **Search.** The generated `tsvector` column with a GIN index, `pg_trgm` and `pgvector` 0.8 (with an HNSW index) all installed and worked. Postgres is version 18.

Plan quotas in the test workspace: 50 databases, 100 GiB per database, 500 GiB of Knowledge.

### Costs

- Compute is $0.02915 per GiB-hour, billed by the second while awake; the smallest size is 1 GiB. Awake around the clock that is $0.70 a day, about $21 a month. Storage is $0.385 per GB-month; the seeded database measured 49 MB on Zo's meter (23 MB by Postgres's own count), about 2 cents a month.
- One isolated use keeps the compute awake for at least the idle timeout: about $0.0024 at 300 seconds, $0.0005 at 60.
- **Polling defeats the idle stop.** Per the guides, anything that touches the database more often than the idle timeout keeps it awake, which is the $21 a month above. Live updates should come from the server's own writes, not from polling the database, and sweeps should run on writes or rarely. Given the idle result above, budget for the database being awake all month until a stop at the chosen timeout has been seen.
- No price for Knowledge storage or Function runs was found in the rate list (its first 400 entries were read; it is sorted by name and had passed both). Knowledge is bounded by the plan's quota instead.
- A machine that stays awake costs about $88 a month for 1 vCPU and 1 GiB, plus $0.09 per GiB-month of disk. If ticket 01's machine is awake anyway, Postgres on it adds only disk and skips the API round trip (the feed read took 2.5 ms inside Postgres), but its only backup is a machine snapshot and it is reachable only while the machine runs. Not measured.
- Credits: the balance was $62.43 before and $62.44 after. Database usage is recorded about two hours late and other work was running in the workspace, so the balance does not show this test. By the price list it used about 50 minutes of 1 GiB compute, roughly $0.03.

### Recommendation

- **In the database:** Spaces, Posts, revisions, replies, reactions, post tags (a copy of the Zo tag names, for feed filters), mentions, chats and messages, Contacts who are not members and their access list, notifications, device registrations, and the search column. Keep a Post body well under 1 MiB (a 256 kB cap leaves room for a page of them).
- **In Knowledge:** photos, video, files and App files, and the database export. Anything large, binary, or meant to be opened as a file.
- **For ticket 06:** one database call per client action, with several statements in it when needed; ids made by the Pronto server; always a `LIMIT` and a keyset cursor; cache the Space list and access answers in memory; no polling; run the migration runner at start; export nightly. Decide the idle timeout by how much a 1–2 second first load matters against about $21 a month.
- **Spec changes:** make the server's service account protected; say who owns the database and what happens when they leave; add the 600-a-minute limit and the missing backups to the Zo facts, and mark the 300-second idle stop as unconfirmed.

### Not verified

- Latency from a Zo machine (no machine was made). From a Function it was slower than from the laptop.
- A real second owner and a real invited member. Service accounts stood in; a service account cannot join the Workspace owners group.
- An ordinary agent, the owner leaving, and a protected Function or machine: from the guides or by reasoning, not tested.
- Larger data. 3,000 Posts say nothing about a million.
- The billed cost, because usage arrives late.
- That the compute stops at the default 300-second timeout. It did at 60 seconds.
