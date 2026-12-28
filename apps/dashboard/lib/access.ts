import { createRemoteJWKSet, jwtVerify } from "jose";
import { accessConfig } from "./storage";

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

/** Wrap a route handler so it only runs for the signed-in admin, and its answer is never cached. */
export const adminOnly =
  <Context>(handler: Handler<Context>): Handler<Context> =>
  async (request, context) => {
    if (!(await isAdmin(request))) return Response.json({ error: "Not signed in" }, { status: 401 });
    const response = await handler(request, context);
    response.headers.set("cache-control", "private, no-store");
    return response;
  };
