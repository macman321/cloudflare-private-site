import test from "node:test";
import assert from "node:assert/strict";
import { verifyAccess, _resetKeyCache } from "../src/access.js";

const alg = { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
const team = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const stranger = await crypto.subtle.generateKey(alg, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", team.publicKey)), kid: "k1" };
const b64 = (x) => Buffer.from(x).toString("base64url");
async function token(claims, { key = team.privateKey, header = { alg: "RS256", kid: "k1" } } = {}) {
  const head = b64(JSON.stringify(header));
  const body = b64(JSON.stringify(claims));
  const signature = b64(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(`${head}.${body}`))));
  return `${head}.${body}.${signature}`;
}
const now = Date.parse("2026-06-01T12:00:00Z");
const seconds = now / 1000;
const env = { ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "aud-1", ALLOWED_EMAILS: "Ok@Example.org", ALLOWED_EMAIL_DOMAINS: "" };
const good = { aud: ["aud-1"], iss: "https://team.cloudflareaccess.com", exp: seconds + 600, email: "ok@example.org" };
let certFetches = 0;
const options = {
  now: () => now,
  fetch: async (url) => {
    certFetches++;
    assert.equal(String(url), "https://team.cloudflareaccess.com/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  },
};
const check = async (jwt, e = env, headers = {}) =>
  verifyAccess(new Request("https://site.test/", { headers: { ...(jwt ? { "cf-access-jwt-assertion": jwt } : {}), ...headers } }), e, options);

test("a valid token for an allowed email is accepted", async () => {
  _resetKeyCache();
  assert.deepEqual(await check(await token(good)), { email: "ok@example.org" });
  assert.deepEqual(await check(await token({ ...good, aud: "aud-1" })), { email: "ok@example.org" }, "aud may be a string");
  assert.equal(certFetches, 1, "signing keys are fetched once and reused");
});

test("everything else is refused", async () => {
  const cases = {
    "no token": null,
    "not a token": "hello",
    "signed by someone else": await token(good, { key: stranger.privateKey }),
    "for a different application": await token({ ...good, aud: ["other"] }),
    "from a different team": await token({ ...good, iss: "https://evil.cloudflareaccess.com" }),
    "expired": await token({ ...good, exp: seconds - 1 }),
    "no expiry": await token({ ...good, exp: undefined }),
    "not valid yet": await token({ ...good, nbf: seconds + 3600 }),
    "email not on the list": await token({ ...good, email: "other@example.org" }),
    "no email (a service token)": await token({ ...good, email: undefined }),
    "unsigned 'none' algorithm": `${b64(JSON.stringify({ alg: "none", kid: "k1" }))}.${b64(JSON.stringify(good))}.`,
    "unknown key id": await token(good, { header: { alg: "RS256", kid: "nope" } }),
    "payload swapped after signing": (await token(good)).replace(/\.[^.]+\./, `.${b64(JSON.stringify({ ...good, email: "ok@example.org", aud: ["aud-1"], extra: 1 }))}.`),
  };
  for (const [name, jwt] of Object.entries(cases)) assert.equal(await check(jwt), null, name);
});

test("the email header alone is never trusted", async () => {
  assert.equal(await check(null, env, { "cf-access-authenticated-user-email": "ok@example.org" }), null);
});

test("fails closed when a setting is missing", async () => {
  const jwt = await token(good);
  assert.equal(await check(jwt, { ...env, ACCESS_AUD: "" }), null);
  assert.equal(await check(jwt, { ...env, ACCESS_TEAM_DOMAIN: "" }), null);
  assert.equal(await check(jwt, { ...env, ALLOWED_EMAILS: "", ALLOWED_EMAIL_DOMAINS: "" }), null, "an empty allow-list lets nobody in");
});

test("a whole email domain can be allowed, without matching look-alikes", async () => {
  const byDomain = { ...env, ALLOWED_EMAILS: "", ALLOWED_EMAIL_DOMAINS: "example.org" };
  assert.deepEqual(await check(await token({ ...good, email: "anyone@example.org" }), byDomain), { email: "anyone@example.org" });
  assert.equal(await check(await token({ ...good, email: "anyone@notexample.org" }), byDomain), null);
  assert.equal(await check(await token({ ...good, email: "anyone@example.org.evil.test" }), byDomain), null);
  assert.equal(await check(await token({ ...good, email: "example.org@evil.test" }), byDomain), null);
});
