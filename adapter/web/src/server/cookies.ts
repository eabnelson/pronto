/**
 * Minimal Web-standard cookie jar for Hono / Fetch handlers.
 * Parses incoming `Cookie` headers and queues `Set-Cookie` headers to attach to any `Response`.
 */
export type CookieOptions = {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
  path?: string;
  expires?: Date;
  maxAge?: number;
};

export class CookieJar {
  private readonly values = new Map<string, string>();
  private readonly outgoing = new Map<string, string>();

  constructor(request: Request) {
    const header = request.headers.get("cookie");
    if (!header) return;
    for (const part of header.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const raw = part.slice(idx + 1).trim();
      if (!name) continue;
      try {
        this.values.set(name, decodeURIComponent(raw));
      } catch {
        this.values.set(name, raw);
      }
    }
  }

  get(name: string): string | undefined {
    return this.values.get(name);
  }

  set(name: string, value: string, opts: CookieOptions = {}): void {
    this.values.set(name, value);
    this.outgoing.set(name, serializeCookie(name, value, opts));
  }

  delete(name: string, opts: CookieOptions = {}): void {
    this.values.delete(name);
    this.outgoing.set(
      name,
      serializeCookie(name, "", {
        ...opts,
        expires: new Date(0),
        maxAge: 0,
      }),
    );
  }

  headers(): string[] {
    return [...this.outgoing.values()];
  }

  apply(response: Response): Response {
    const setCookies = this.headers();
    if (setCookies.length === 0) return response;
    const headers = new Headers(response.headers);
    for (const cookie of setCookies) headers.append("set-cookie", cookie);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

function serializeCookie(name: string, value: string, opts: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (opts.path) parts.push(`Path=${opts.path}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${Math.trunc(opts.maxAge)}`);
  if (opts.expires) parts.push(`Expires=${opts.expires.toUTCString()}`);
  if (opts.httpOnly) parts.push("HttpOnly");
  if (opts.secure) parts.push("Secure");
  if (opts.sameSite) {
    const label = opts.sameSite === "strict" ? "Strict" : opts.sameSite === "none" ? "None" : "Lax";
    parts.push(`SameSite=${label}`);
  }
  return parts.join("; ");
}
