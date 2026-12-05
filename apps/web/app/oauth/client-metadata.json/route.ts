import { CALLBACK_PATH, CLIENT_ID, ORIGIN } from "@/src/server/zo";

/**
 * This app's OAuth client metadata document. Its address is the app's sign-in
 * client id: Zo fetches it, with no redirects and no session, to learn the
 * app's name and where a sign-in may return. It holds nothing private. An app
 * running on a computer has no such address and signs in as a local app.
 */
export const dynamic = "force-static";

export function GET(): Response {
  if (!ORIGIN) return new Response("Not found.", { status: 404 });
  return Response.json(
    {
      client_id: CLIENT_ID,
      client_name: "Zo Feed",
      client_uri: ORIGIN,
      redirect_uris: [`${ORIGIN}${CALLBACK_PATH}`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // A public client: PKCE proves each sign-in, and there is no secret to keep.
      token_endpoint_auth_methods_supported: ["none"],
    },
    { headers: { "cache-control": "public, max-age=300" } },
  );
}
