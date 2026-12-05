#!/usr/bin/env node
// Checks a deployed site from the outside, as a stranger would see it. Changes nothing.
import { readFile } from "node:fs/promises";
import { loadConfig } from "./lib.mjs";

const loaded = await loadConfig();
if (loaded.problems) {
  console.error(`Fix site.config.json first:\n  - ${loaded.problems.join("\n  - ")}`);
  process.exit(1);
}
const { hostname, name } = loaded.config;
let team = "";
try {
  team = JSON.parse((await readFile("wrangler.jsonc", "utf8")).replace(/^\s*\/\/.*$/gm, "")).vars.ACCESS_TEAM_DOMAIN;
} catch {
  console.error(`There is no wrangler.jsonc yet. Run  npm run setup  first.`);
  process.exit(1);
}
let failed = 0;
const report = (ok, text) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${text}`);
  if (!ok) failed++;
};
const probe = async (url, init) => {
  try {
    const r = await fetch(url, { redirect: "manual", ...init });
    return { status: r.status, location: r.headers.get("location") ?? "" };
  } catch (error) {
    return { status: 0, location: "", error: error.cause?.code ?? error.message };
  }
};
const walled = (r) => r.status === 302 && r.location.startsWith(`https://${team}/`);

for (const path of ["/", "/api/me", "/site.js", "/does-not-exist"]) {
  const r = await probe(`https://${hostname}${path}`);
  report(walled(r), `${path} sends a signed-out visitor to the sign-in page${walled(r) ? "" : ` (got ${r.status || r.error} ${r.location.split("?")[0]})`}`);
}
const post = await probe(`https://${hostname}/api/me`, { method: "POST" });
report(walled(post) || post.status === 401 || post.status === 403, `a signed-out POST gets nothing (${post.status || post.error})`);
const forged = await probe(`https://${hostname}/api/me`, { headers: { "Cf-Access-Jwt-Assertion": "a.b.c", "Cf-Access-Authenticated-User-Email": "admin@example.com" } });
report(walled(forged) || forged.status === 401 || forged.status === 403, `made-up sign-in headers are not believed (${forged.status || forged.error})`);

console.log(`\nAlso check by hand: in the Cloudflare dashboard, Workers & Pages > ${name} > Settings > Domains & Routes should list only ${hostname}, with workers.dev and Preview URLs off.`);
console.log(failed ? `\n${failed} check(s) failed. The site may be open: do not put anything private on it until these pass.` : `\nAll checks passed.`);
process.exit(failed ? 1 : 0);
