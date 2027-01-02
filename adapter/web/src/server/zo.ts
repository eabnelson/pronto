import { ZO_INVOKE_PATH, ZO_SESSION_PATH, zoInvocation } from "@zo-feed/contracts/zo";

/** Zo's sign-in and API, as the web app's own server routes call them. Nothing here logs a token. */
export const ZO_AUTH = "https://auth.zo.computer";
export const ZO_API = "https://api.zo.computer";
export const ZO_RESOURCE = `${ZO_API}/zo-system-api`;

const hosted =
  process.env.ZO_FEED_ORIGIN ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined);
/**
 * The one address a hosted deployment signs people in at: ZO_FEED_ORIGIN, or
 * the production address Vercel gives the project. Null on a computer.
 */
export const ORIGIN = hosted ? hosted.replace(/\/+$/u, "") : null;
export const CLIENT_METADATA_PATH = "/oauth/client-metadata.json";
export const CALLBACK_PATH = "/api/auth/callback";

/**
 * The sign-in client. A plain id with a loopback redirect is Zo's "app on this
 * computer". A hosted deployment is known by the https address of its client
 * metadata document, which Zo reads to learn the app's name and where a
 * sign-in may return.
 */
export const CLIENT_ID = process.env.ZO_FEED_CLIENT_ID ?? (ORIGIN ? `${ORIGIN}${CLIENT_METADATA_PATH}` : "zo-feed-dev");

export type TokenSet = { access_token: string; refresh_token: string; id_token: string; expires_in: number };

export type ZoWebsite = {
  id: string;
  slug: string;
  generated_hostname: string;
  custom_hostname: { hostname: string; state: "pending_dns" | "pending_ssl" | "active" | "released" } | null;
};

/** Only use a custom domain for visitor links once Zo has provisioned it. */
export function websiteHost(site: ZoWebsite): string {
  return site.custom_hostname?.state === "active" ? site.custom_hostname.hostname : site.generated_hostname;
}

/** Discovery can stop at the first match. A filtered page can be empty even with more sites to come. */
export async function* websites(accessToken: string, workspaceId: string) {
  let cursor: string | null = null;
  do {
    const page: { items: ZoWebsite[]; next_cursor: string | null } = await zoInvoke(
      accessToken,
      workspaceId,
      "zo.website.list",
      { workspace_id: workspaceId },
      { limit: 200, ...(cursor ? { cursor } : {}) },
    );
    yield* page.items;
    cursor = page.next_cursor;
  } while (cursor);
}

export class ZoError extends Error {
  override readonly name = "ZoError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function tokenRequest(fields: Record<string, string>): Promise<TokenSet> {
  const response = await fetch(`${ZO_AUTH}/zo-system-api/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ client_id: CLIENT_ID, resource: ZO_RESOURCE, ...fields }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json().catch(() => ({}))) as Partial<TokenSet> & { error?: string };
  if (!response.ok || !body.access_token || !body.refresh_token || !body.id_token)
    throw new ZoError(response.status, body.error ?? "token_failed", "Zo did not complete the sign-in.");
  return body as TokenSet;
}

export async function revoke(refreshToken: string): Promise<void> {
  await fetch(`${ZO_AUTH}/zo-system-api/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      token: refreshToken,
      token_type_hint: "refresh_token",
    }).toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

export type ZoSession = {
  credential_kind: string;
  approving_subject: { type: string; id: string } | null;
  expires_at: string;
  workspaces: { workspace_id: string; name: string; subject: { type: string; id: string } | null }[];
};

export async function zoSession(accessToken: string): Promise<ZoSession> {
  const response = await fetch(`${ZO_API}${ZO_SESSION_PATH}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new ZoError(response.status, "session_failed", "Zo did not return the sign-in's Clouds.");
  return (await response.json()) as ZoSession;
}

/** One Zo action as the signed-in person. */
export async function zoInvoke<T>(
  accessToken: string,
  workspaceId: string,
  action: string,
  input: unknown,
  query?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${ZO_API}${ZO_INVOKE_PATH}`, {
    method: "POST",
    signal: signal ?? null,
    headers: {
      authorization: `Bearer ${accessToken}`,
      "zo-workspace-id": workspaceId,
      "content-type": "application/json",
    },
    body: JSON.stringify(zoInvocation(action, input, query)),
    cache: "no-store",
  });
  const body = (await response.json().catch(() => ({}))) as {
    result?: T;
    error?: { code?: string; message?: string };
  };
  signal?.throwIfAborted();
  if (!response.ok)
    throw new ZoError(
      response.status,
      body.error?.code ?? "zo_failed",
      body.error?.message ?? "Zo refused the request.",
    );
  return body.result as T;
}

/** Reads a JWT's claims without checking it. Only for tokens this server just received from Zo over TLS. */
export function claims(jwt: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}
