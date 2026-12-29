import { createRemoteJWKSet, jwtVerify } from "jose";
import { Refusal } from "./refusal";
import { DEMO_NOW } from "./now";
import { accessConfig, isDemo } from "./storage";

let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/**
 * Verify the token Cloudflare Access adds to each request. Access already
 * guards the hostname; this stops a routing mistake from exposing data.
 */
async function isAdmin(request: Request): Promise<boolean> {
  const { issuer, audience } = accessConfig();
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!issuer || !audience || !token) return false;

  jwks ??= createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
  try {
    await jwtVerify(token, jwks, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    });
    return true;
  } catch {
    return false;
  }
}

/** `Context` holds the values in a route's path, for routes that have any. */
type Handler<Context> = (request: Request, context: Context) => Promise<Response>;

const isRead = (request: Request) => request.method === "GET" || request.method === "HEAD";

/**
 * Whether a request that changes something comes from the dashboard's own pages.
 * Browsers set this header themselves, so another site cannot send a false one.
 */
const isOwnRequest = (request: Request) => isRead(request) || request.headers.get("sec-fetch-site") === "same-origin";

/** Why a request may not go on, if so. The demo is open only if both the build and the Worker's settings say that it is one. */
async function refusalOf(request: Request): Promise<[number, string] | null> {
  if (isDemo() && DEMO_NOW !== null) return isRead(request) ? null : [403, "This is a demo, so nothing can be changed"];
  if (!(await isAdmin(request))) return [401, "Not signed in"];
  return isOwnRequest(request) ? null : [403, "Not allowed from another site"];
}

/**
 * Wrap a route handler so it only runs for the signed-in admin, and its answer
 * is never cached. In the demo it runs for everyone, but only to read.
 */
export const adminOnly =
  <Context>(handler: Handler<Context>): Handler<Context> =>
  async (request, context) => {
    const refused = await refusalOf(request);
    if (refused) return Response.json({ error: refused[1] }, { status: refused[0] });
    const response = await handler(request, context).catch((error: unknown) => {
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ error: error.message, fields: error.fields }, { status: error.status });
    });
    response.headers.set("cache-control", "private, no-store");
    return response;
  };
