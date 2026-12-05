// A private site on Cloudflare: static pages from ./public plus your own /api routes.
// Every request, pages included, must carry a valid Cloudflare Access sign-in for an allowed person.

import { verifyAccess } from "./access.js";

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "X-Robots-Tag": "noindex, nofollow",
};
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store", ...SECURITY_HEADERS },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const user = await verifyAccess(request, env);
    if (!user) {
      // Never reached in normal use: Cloudflare Access shows its sign-in page first.
      // Reaching this means the request did not come through Access, so nothing is served.
      return url.pathname.startsWith("/api/")
        ? json(401, { error: "not_signed_in" })
        : new Response("Sign-in required. Open this site at its normal address and sign in.", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8", ...SECURITY_HEADERS } });
    }

    if (url.pathname.startsWith("/api/")) {
      // Requests that change something must come from this site's own pages.
      if (request.method !== "GET" && request.method !== "HEAD") {
        const origin = request.headers.get("origin");
        if (origin !== url.origin) return json(403, { error: "wrong_origin" });
      }

      // ---- your routes go here ----
      if (url.pathname === "/api/me") return json(200, { email: user.email });
      // if (url.pathname === "/api/notes" && request.method === "GET") return json(200, await listNotes(env, user));

      return json(404, { error: "not_found" });
    }

    // Everything else is a file from ./public. The page rules (Content-Security-Policy and caching) are in
    // public/_headers; the basic security headers are added here as well, so they hold even if that file is removed.
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!response.headers.has(name)) response.headers.set(name, value);
    return response;
  },
};
