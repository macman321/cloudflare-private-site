import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/worker.js";
import { _resetKeyCache } from "../src/access.js";

const alg = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
const pair = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k1" };
const b64 = (x) => Buffer.from(x).toString("base64url");
const head = b64(JSON.stringify({ alg: "RS256", kid: "k1" }));
const body = b64(JSON.stringify({ aud: ["aud-1"], iss: "https://team.cloudflareaccess.com", exp: Date.now() / 1000 + 600, email: "ok@example.org" }));
const jwt = `${head}.${body}.${b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${head}.${body}`))))}`;

test("pages and API are closed without a sign-in, open with one, and writes must come from the site itself", async (t) => {
  _resetKeyCache();
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ keys: [jwk] });
  t.after(() => (globalThis.fetch = real));
  let served = 0;
  const env = {
    ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "aud-1", ALLOWED_EMAILS: "ok@example.org",
    ASSETS: { fetch: async () => (served++, new Response("page")) },
  };
  const call = (path, init = {}) => worker.fetch(new Request(`https://site.test${path}`, init), env);
  const signedIn = { "cf-access-jwt-assertion": jwt };

  assert.equal((await call("/")).status, 401);
  assert.equal((await call("/api/me")).status, 401);
  assert.equal(served, 0, "no file is served to a signed-out visitor");

  assert.equal(await (await call("/", { headers: signedIn })).text(), "page");
  assert.deepEqual(await (await call("/api/me", { headers: signedIn })).json(), { email: "ok@example.org" });
  assert.equal((await call("/api/unknown", { headers: signedIn })).status, 404);

  assert.equal((await call("/api/me", { method: "POST", headers: { ...signedIn, origin: "https://evil.test" } })).status, 403);
  assert.equal((await call("/api/me", { method: "POST", headers: signedIn })).status, 403, "a write with no Origin header is refused too");
  assert.notEqual((await call("/api/me", { method: "POST", headers: { ...signedIn, origin: "https://site.test" } })).status, 403);
});
