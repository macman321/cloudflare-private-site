import test from "node:test";
import assert from "node:assert/strict";
import { validateConfig, accessApplication, wranglerConfig, zoneCandidates, parseCf } from "../scripts/lib.mjs";

const ok = { name: "my-site", hostname: "Notes.Mydomain.org", allowedEmails: ["Me@Mydomain.org"], allowedEmailDomains: ["@team.org"], sessionDuration: "720h" };

test("a good config is cleaned up", () => {
  assert.deepEqual(validateConfig(ok).config, { name: "my-site", hostname: "notes.mydomain.org", allowedEmails: ["me@mydomain.org"], allowedEmailDomains: ["team.org"], sessionDuration: "720h" });
});

test("the example file as shipped is refused with fixes named", () => {
  const { problems } = validateConfig({ name: "my-private-site", hostname: "notes.example.com", allowedEmails: ["you@example.com"], allowedEmailDomains: [], sessionDuration: "24h" });
  assert.equal(problems.length, 2);
  assert.match(problems.join(" "), /still the example value/);
});

test("nobody allowed, bad names and bad values are refused", () => {
  assert.match(validateConfig({ ...ok, allowedEmails: [], allowedEmailDomains: [] }).problems[0], /Nobody is allowed in/);
  assert.ok(validateConfig({ ...ok, name: "My Site" }).problems);
  assert.ok(validateConfig({ ...ok, hostname: "localhost" }).problems);
  assert.ok(validateConfig({ ...ok, allowedEmails: ["not-an-email"] }).problems);
  assert.ok(validateConfig({ ...ok, sessionDuration: "forever" }).problems);
  assert.ok(validateConfig(null).problems);
});

test("the plan: sign-in wall for exactly these people, and no side doors on the Worker", () => {
  const config = validateConfig(ok).config;
  const app = accessApplication(config);
  assert.equal(app.domain, "notes.mydomain.org");
  assert.deepEqual(app.policies[0].include, [{ email: { email: "me@mydomain.org" } }, { email_domain: { domain: "team.org" } }]);
  assert.equal(app.policies[0].decision, "allow");
  const w = wranglerConfig(config, { teamDomain: "t.cloudflareaccess.com", aud: "A", compatibilityDate: "2026-01-01" });
  assert.equal(w.workers_dev, false);
  assert.equal(w.preview_urls, false);
  assert.deepEqual(w.routes, [{ pattern: "notes.mydomain.org", custom_domain: true }]);
  assert.equal(w.assets.run_worker_first, true, "pages go through the sign-in check too");
  assert.equal(w.vars.ALLOWED_EMAILS, "me@mydomain.org");
});

test("helpers", () => {
  assert.deepEqual(zoneCandidates("a.b.example.co.uk"), ["a.b.example.co.uk", "b.example.co.uk", "example.co.uk", "co.uk"]);
  assert.deepEqual(parseCf('result_info: {"page":1}\n[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(parseCf('{"result":{"aud":"x"}}'), { aud: "x" });
  assert.deepEqual(parseCf('{"aud":"x"}'), { aud: "x" });
});
