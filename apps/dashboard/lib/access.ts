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

type Handler = (request: Request) => Promise<Response>;

/** Wrap a route handler so it only runs for the signed-in admin. */
export const adminOnly =
  (handler: Handler): Handler =>
  async (request) =>
    (await isAdmin(request))
      ? handler(request)
      : Response.json({ error: "Not signed in" }, { status: 401 });
