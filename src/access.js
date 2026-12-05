// Verifies a Cloudflare Access sign-in inside the Worker.
//
// Cloudflare Access sits in front of the site and attaches a signed token (a JWT) to every request it lets
// through. This module checks that token itself, so the site stays private even if Access is later
// misconfigured, bypassed, or removed: no valid token for an allowed person, no data.

const decodePart = (part) => Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const list = (value) => String(value ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

let keyCache = { team: "", at: 0, keys: [] };

async function signingKey(team, kid, fetchImpl) {
  const fresh = keyCache.team === team && Date.now() - keyCache.at < 3600_000;
  let jwk = fresh ? keyCache.keys.find((k) => k.kid === kid) : null;
  if (!jwk) {
    const response = await fetchImpl(`https://${team}/cdn-cgi/access/certs`);
    if (!response.ok) return null;
    keyCache = { team, at: Date.now(), keys: (await response.json()).keys ?? [] };
    jwk = keyCache.keys.find((k) => k.kid === kid);
  }
  return jwk ?? null;
}

/**
 * Who is signed in, or null. Fails closed: any missing setting, bad token or unlisted person gives null.
 *
 * Reads from `env`:
 *   ACCESS_TEAM_DOMAIN     your-team.cloudflareaccess.com
 *   ACCESS_AUD             the Access application's audience (AUD) tag
 *   ALLOWED_EMAILS         comma-separated emails            (at least one of these two)
 *   ALLOWED_EMAIL_DOMAINS  comma-separated domains, e.g. example.com
 *
 * @param {Request} request
 * @param {Record<string, string>} env
 * @param {{ fetch?: typeof fetch, now?: () => number }} [options]
 * @returns {Promise<{ email: string } | null>}
 */
export async function verifyAccess(request, env, { fetch: fetchImpl = fetch, now = Date.now } = {}) {
  const team = String(env.ACCESS_TEAM_DOMAIN ?? "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  const aud = env.ACCESS_AUD;
  const emails = list(env.ALLOWED_EMAILS);
  const domains = list(env.ALLOWED_EMAIL_DOMAINS).map((d) => d.replace(/^@/, ""));
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!team || !aud || !token || (emails.length === 0 && domains.length === 0)) return null;
  try {
    const [head, payload, signature, extra] = token.split(".");
    if (!head || !payload || !signature || extra !== undefined) return null;
    const header = JSON.parse(new TextDecoder().decode(decodePart(head)));
    const claims = JSON.parse(new TextDecoder().decode(decodePart(payload)));
    if (header.alg !== "RS256" || typeof header.kid !== "string") return null;
    const jwk = await signingKey(team, header.kid, fetchImpl);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, decodePart(signature), new TextEncoder().encode(`${head}.${payload}`));
    if (!valid) return null;
    const seconds = now() / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(aud) || claims.iss !== `https://${team}`) return null;
    if (typeof claims.exp !== "number" || claims.exp < seconds) return null;
    if (typeof claims.nbf === "number" && claims.nbf > seconds + 60) return null;
    const email = String(claims.email ?? "").toLowerCase();
    if (!email.includes("@")) return null;
    const allowed = emails.includes(email) || domains.includes(email.slice(email.lastIndexOf("@") + 1));
    return allowed ? { email } : null;
  } catch {
    return null;
  }
}

/** Only for tests. */
export function _resetKeyCache() {
  keyCache = { team: "", at: 0, keys: [] };
}
