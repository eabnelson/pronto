import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";

/**
 * People's sockets on the live worker: what Zo Feed and the worker agree on.
 *
 * An open web or iOS app holds one hibernating WebSocket there. Zo Feed sends
 * it hints with no content ("this Chat changed"), and the app then reads
 * through its usual, authorized action. Push is a hint and pull is the truth
 * (ADR 0053), so a hint that is lost, late or repeated costs one read.
 *
 * The socket is opened with a short-lived token Zo Feed signs for a signed-in
 * session. The worker verifies it by itself, so connecting and staying
 * connected reach no database.
 */

/** How long a socket token lasts. The app renews it on the open socket while someone is using it. */
export const PEOPLE_SOCKET_TOKEN_SECONDS = 10 * 60;
/** The WebSocket subprotocol a browser offers, next to its token. */
export const PEOPLE_WEBSOCKET_PROTOCOL = "pronto-people-v1";
/** The keepalive the worker's runtime answers without waking the socket's object. */
export const PEOPLE_KEEPALIVE_REQUEST = "ping";
export const PEOPLE_KEEPALIVE_RESPONSE = "pong";

const TOKEN_TYPE = "pronto-people-socket+jwt";
const TOKEN_ISSUER = "pronto-control-plane";
const audience = (environment: string) => `pronto-people-socket:${environment}`;

const opaqueId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/u);
/** A Chat as its reader names it: the other member (`person:…`, `agent:…`), or a group Chat's id. */
const chatId = z
  .string()
  .min(1)
  .max(250)
  .regex(/^[A-Za-z0-9_:-]+$/u);

/**
 * What a hint says, and what a socket can say it is viewing. A `chat` hint
 * goes to every socket of each member. A `thread` hint goes only to sockets
 * viewing that thread. Neither carries content.
 */
export const liveHintSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("chat"), chatId }).strict(),
  z.object({ type: z.literal("thread"), rootId: opaqueId }).strict(),
]);
export type LiveHint = z.infer<typeof liveHintSchema>;

/**
 * The name a thread goes by in a hint and in a view: its root Post's id, with
 * anything a hint's id can't hold replaced. Most ids pass unchanged; a
 * generated entry's (`history:…`) has a colon. Zo Feed and both apps name a
 * thread the same way, so the hint finds the sockets viewing it. Two threads
 * that come out alike cost a viewer one extra read and tell nobody anything:
 * who hears of a thread is decided before it is named.
 */
export function threadHintId(rootId: string): string {
  return rootId.replace(/[^A-Za-z0-9_-]/gu, "-").slice(0, 200);
}

/** The most things one socket can be viewing at once. */
export const PEOPLE_SOCKET_VIEW_LIMIT = 8;
/** The most hints one announcement carries. Each recipient is one call inside the worker, well under its limit per request. */
export const PEOPLE_ANNOUNCEMENT_LIMIT = 40;

/**
 * What Zo Feed sends the worker after a commit: each hint with the one person
 * it is for. `viewers` narrows it to that person's sockets viewing the hint's
 * subject. Zo Feed decides who may hear of a change; a socket's own frames can
 * only narrow what it gets.
 */
export const peopleAnnouncementSchema = z
  .object({
    hints: z
      .array(z.object({ to: opaqueId, hint: liveHintSchema, viewers: z.literal(true).optional() }).strict())
      .min(1)
      .max(PEOPLE_ANNOUNCEMENT_LIMIT),
  })
  .strict();
export type PeopleAnnouncement = z.infer<typeof peopleAnnouncementSchema>;

/** Ends a person's sockets: all of them, or those opened by one session (sign-out). */
export const peopleCloseSchema = z.object({ principalId: opaqueId, sessionId: opaqueId.optional() }).strict();

/**
 * What an app sends on its socket: a renewed token, everything it is viewing
 * now (which replaces what it said before), or that its person is typing in
 * a Chat (platform plan ticket 25). A typing frame carries the Chat's id and
 * nothing else: no text, no draft, no name. Who is typing is the socket's
 * verified person, never something the app says.
 */
export const peopleClientFrameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("auth"), token: z.string().min(1).max(4_096) }).strict(),
  z.object({ type: z.literal("view"), views: z.array(liveHintSchema).max(PEOPLE_SOCKET_VIEW_LIMIT) }).strict(),
  z.object({ type: z.literal("typing"), chatId }).strict(),
]);
export type PeopleClientFrame = z.infer<typeof peopleClientFrameSchema>;

/** How often an app says its person is still typing in a Chat, at most. */
export const PEOPLE_TYPING_EVERY_MS = 3_000;
/** How long an app shows someone typing after the last frame. */
export const PEOPLE_TYPING_SHOWN_MS = 5_000;
/** The most other people one typing frame reaches. A direct Chat has one. */
export const PEOPLE_TYPING_RECIPIENT_LIMIT = 8;

/** A Chat member's id as every member knows it: `person:<principalId>`. */
const memberId = z
  .string()
  .max(207)
  .regex(/^person:[A-Za-z0-9_-]{1,200}$/u);

/**
 * What a receiving app gets: someone in one of its Chats is typing. `chatId`
 * is the Chat as the receiver knows it, `from` the member typing. The worker
 * writes both; nothing in it came from the typing app but the fact.
 */
export const peopleTypingFrameSchema = z.object({ type: z.literal("typing"), chatId, from: memberId }).strict();
export type PeopleTypingFrame = z.infer<typeof peopleTypingFrameSchema>;

/**
 * One typing frame passed from the typist's object to one receiver's object
 * inside the worker, signed with the coordination secret like Zo Feed's own
 * requests (path `/people/typing`).
 */
export const peopleTypingRelaySchema = z.object({ to: opaqueId, chatId, from: memberId }).strict();
export type PeopleTypingRelay = z.infer<typeof peopleTypingRelaySchema>;

/**
 * The worker asks Zo Feed who may see a person typing in a Chat, once per
 * Chat while that person's object is awake (`/api/coordination/chat-typing`,
 * signed). `chatId` is the Chat as the typist knows it.
 */
export const chatTypingLookupSchema = z.object({ environment: z.string(), principalId: opaqueId, chatId }).strict();
export type ChatTypingLookup = z.infer<typeof chatTypingLookupSchema>;

/**
 * Zo Feed's answer: the Chat's other people, each with the id they know the
 * Chat by. Empty when the typist isn't a member of it, or it has nobody else
 * with an app (a Chat with an Agent).
 */
export const chatTypingRecipientsSchema = z
  .object({
    recipients: z.array(z.object({ to: opaqueId, chatId }).strict()).max(PEOPLE_TYPING_RECIPIENT_LIMIT),
  })
  .strict();
export type ChatTypingRecipients = z.infer<typeof chatTypingRecipientsSchema>;

/** Whether two hints (or a hint and a view) name the same thing. */
export function sameLiveSubject(a: LiveHint, b: LiveHint): boolean {
  return a.type === "chat" ? b.type === "chat" && a.chatId === b.chatId : b.type === "thread" && a.rootId === b.rootId;
}

export interface PeopleSocketIdentity {
  readonly principalId: string;
  /** The signed-in session the token was issued to, so signing out can end its sockets. */
  readonly sessionId: string;
}

const derived = new Map<string, Promise<Uint8Array>>();

/**
 * The socket tokens' own key, derived from the coordination secret. A signed
 * service request is signed with the secret itself, so neither kind of token
 * can be made from, or taken for, the other.
 */
function signingKey(secret: string): Promise<Uint8Array> {
  const cached = derived.get(secret);
  if (cached) return cached;
  const raw = new TextEncoder().encode(secret);
  if (raw.length < 32) throw new Error("people_socket_signing_key_invalid");
  const key = crypto.subtle
    .importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
    .then((imported) => crypto.subtle.sign("HMAC", imported, new TextEncoder().encode("pronto:people-socket:v1")))
    .then((bytes) => new Uint8Array(bytes));
  if (derived.size >= 8) derived.clear();
  derived.set(secret, key);
  return key;
}

/**
 * A socket token for one person's session, signed with a key of its own
 * (`signingKey`) and marked by its type, issuer and audience, each of which
 * the verifier requires.
 */
export async function signPeopleSocketToken(
  environment: string,
  identity: PeopleSocketIdentity,
  secret: string,
  now: number = Date.now(),
): Promise<{ readonly token: string; readonly expiresAt: number }> {
  const issuedAt = Math.floor(now / 1_000);
  const expires = issuedAt + PEOPLE_SOCKET_TOKEN_SECONDS;
  const token = await new SignJWT({ sid: opaqueId.parse(identity.sessionId) })
    .setProtectedHeader({ alg: "HS256", typ: TOKEN_TYPE })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(audience(environment))
    .setSubject(opaqueId.parse(identity.principalId))
    .setIssuedAt(issuedAt)
    .setExpirationTime(expires)
    .sign(await signingKey(secret));
  return { token, expiresAt: expires * 1_000 };
}

/** Who a socket token is for and when it runs out (milliseconds). Throws for anything but a live token of this environment. */
export async function verifyPeopleSocketToken(
  token: string,
  environment: string,
  secret: string,
  now: number = Date.now(),
): Promise<PeopleSocketIdentity & { readonly expiresAt: number }> {
  const { payload } = await jwtVerify(token, await signingKey(secret), {
    algorithms: ["HS256"],
    typ: TOKEN_TYPE,
    issuer: TOKEN_ISSUER,
    audience: audience(environment),
    requiredClaims: ["sub", "sid", "exp", "iat"],
    maxTokenAge: `${PEOPLE_SOCKET_TOKEN_SECONDS}s`,
    clockTolerance: 0,
    currentDate: new Date(now),
  });
  const principalId = opaqueId.parse(payload.sub);
  const sessionId = opaqueId.parse(payload.sid);
  return { principalId, sessionId, expiresAt: payload.exp! * 1_000 };
}
