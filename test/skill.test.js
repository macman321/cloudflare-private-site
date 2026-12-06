// The agent skill in openclaw-skill/: its header, the copy at the repository root, what SKILL.md
// tells an agent to run, and the helper script against stand-ins for cf and npx. Nothing here
// talks to Cloudflare.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COPIES, drift } from "../scripts/sync-skill.mjs";
import { validateConfig } from "../scripts/lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const skill = readFileSync(join(root, "openclaw-skill/SKILL.md"), "utf8");
const helper = join(root, "openclaw-skill/scripts/private-site.sh");
const helperText = readFileSync(helper, "utf8");
const hasBash = spawnSync("bash", ["--version"]).status === 0;
const TEMPLATE = /TEMPLATE_FILES=\(([^)]*)\)/.exec(helperText)[1].trim().split(/\s+/);

test("SKILL.md header: name, a short description, homepage and one-line metadata", () => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(match, "SKILL.md must start with a --- header");
  const fields = {};
  for (const line of match[1].split("\n")) {
    const colon = line.indexOf(":");
    assert.ok(colon > 0 && !/^\s/.test(line), `every header line is "key: value" on one line, got: ${line}`);
    fields[line.slice(0, colon)] = line.slice(colon + 1).trim();
  }
  assert.deepEqual(Object.keys(fields), ["name", "description", "homepage", "metadata"]);
  assert.equal(fields.name, "private-site");
  assert.ok(fields.description.length > 20 && fields.description.length < 160, `description is ${fields.description.length} characters`);
  assert.equal(fields.homepage, "https://github.com/macman321/cloudflare-private-site");
  const { openclaw } = JSON.parse(fields.metadata);
  assert.ok(openclaw.emoji);
  assert.deepEqual(openclaw.requires.bins, ["node", "git", "cf"]);
  assert.deepEqual(openclaw.os, ["darwin", "linux"]);
});

test("the copies at the repository root match openclaw-skill/", () => {
  assert.deepEqual(drift(), [], 'run "npm run skill:sync"');
  for (const [, path] of skill.matchAll(/\{baseDir\}\/(scripts\/[\w.-]+)/g)) assert.ok(COPIES.some(([, to]) => to === path), `${path} is not copied to the root`);
});

test("SKILL.md only names npm scripts that exist, and its example config is valid", () => {
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const named = new Set([...skill.matchAll(/npm run ([\w:-]+)/g)].map(([, name]) => name));
  assert.deepEqual([...named].sort(), ["check", "deploy", "doctor", "setup"]);
  for (const name of named) assert.ok(scripts[name], `package.json has no "${name}" script`);
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(skill)[1]);
  assert.deepEqual(validateConfig(example).problems, undefined);
});

test("SKILL.md keeps its promises in writing: ask first, never guess, prove before saying private", () => {
  for (const rule of [
    /Never run `npm run setup` until the user has seen the plan/,
    /Never guess or add an email address/,
    /Never tell the user the site is private until `npm run doctor` has passed/,
    /Never weaken the Worker's check/,
    /Never switch on the `workers\.dev` address or preview links/,
    /Never put secrets in `public\/`/,
    /Never commit `site\.config\.json` or `wrangler\.jsonc`/,
    /Never edit an existing Access application or its policies/,
    /Site can't be found/,
  ]) assert.match(skill, rule);
  // Setup is only ever shown after the step that asks for the user's yes.
  assert.ok(skill.indexOf("&& npm run setup") > skill.indexOf("Shall I set it up?"));
});

test("the helper is careful shell and cannot change anything on Cloudflare", { skip: !hasBash }, () => {
  execFileSync("bash", ["-n", helper]);
  assert.match(helperText, /^set -euo pipefail$/m);
  assert.match(helperText, /^COMMIT="[0-9a-f]{40}"$/m);
  assert.doesNotMatch(helperText, /\beval\b|\bpkill\b|\bkillall\b/);
  const code = helperText.split("\n").filter((line) => !/^\s*(#|say |fail )/.test(line)).join("\n");
  assert.doesNotMatch(code, /npm run|wrangler (deploy|delete|secret|login)|\b(create|delete|update|put|deploy)\b/);
  assert.deepEqual([...code.matchAll(/\bcf ([a-z-]+(?: [a-z-]+)*)/g)].map(([, command]) => command).sort(), ["auth whoami", "zero-trust organization get"]);
  // The template list never includes the files that name real people, and every file in it exists.
  for (const file of TEMPLATE) assert.ok(existsSync(join(root, file)), `${file} is in TEMPLATE_FILES but not in the repository`);
  for (const file of ["site.config.json", "wrangler.jsonc", ".dev.vars", ".env"]) assert.ok(!TEMPLATE.includes(file));
});

// A copy of the skill outside the repository (as installed from ClawHub) with a stand-in template in
// its cache folder, and stand-ins for cf and npx that record how they were called.
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "private-site-skill-"));
  cpSync(join(root, "openclaw-skill"), join(dir, "skill"), { recursive: true });
  const script = join(dir, "skill/scripts/private-site.sh");
  chmodSync(script, 0o755);
  const commit = /^COMMIT="([0-9a-f]{40})"$/m.exec(helperText)[1];
  const app = join(dir, "cache", `app-${commit.slice(0, 12)}`);
  for (const file of TEMPLATE) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), `template ${file}\n`);
  }
  // Things a real checkout may hold and that must never travel into a new site.
  for (const file of ["site.config.json", "wrangler.jsonc", ".dev.vars", ".env", "public/someone-elses-page.html", ".wrangler/state"]) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), "PRIVATE\n");
  }
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const calls = join(dir, "calls.log");
  writeFileSync(join(bin, "cf"), `#!/bin/sh\necho "cf $*" >>"${calls}"\ncase "$*" in\n  "auth whoami") [ -z "$FAKE_SIGNED_OUT" ] && echo '{"authenticated": true}' || exit 1 ;;\n  "zero-trust organization get") [ -z "$FAKE_NO_ZERO_TRUST" ] && echo '{"auth_domain": "team.cloudflareaccess.com"}' || exit 1 ;;\n  *) echo "unexpected: $*" >&2; exit 9 ;;\nesac\n`);
  writeFileSync(join(bin, "npx"), `#!/bin/sh\necho "npx $*" >>"${calls}"\n[ -z "$FAKE_WRANGLER_OUT" ] && echo "You are logged in with an OAuth Token." || echo "You are not authenticated. Please run wrangler login."\n`);
  chmodSync(join(bin, "cf"), 0o755);
  chmodSync(join(bin, "npx"), 0o755);
  const run = (args, env = {}) => spawnSync("bash", [script, ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PRIVATE_SITE_HOME: join(dir, "cache"), ...env } });
  return { dir, app, run, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []), done: () => rmSync(dir, { recursive: true, force: true }) };
}

function listing(folder, prefix = "") {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listing(join(folder, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`])).sort();
}

test("helper new: copies the template and nothing else, and never overwrites a folder", { skip: !hasBash }, () => {
  const box = sandbox();
  try {
    assert.equal(box.run(["where"]).stdout.trim(), box.app);
    const made = box.run(["new", "sites/my notes"]);
    assert.equal(made.status, 0, made.stderr);
    assert.match(made.stdout, /Site folder ready: .*sites\/my notes\nNext: write site\.config\.json there/);
    assert.deepEqual(listing(join(box.dir, "sites/my notes")), [...TEMPLATE].sort());
    assert.equal(readFileSync(join(box.dir, "sites/my notes/src/worker.js"), "utf8"), "template src/worker.js\n");

    const again = box.run(["new", "sites/my notes"]);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /already exists and is not empty/);
    mkdirSync(join(box.dir, "empty"));
    assert.equal(box.run(["new", "empty"]).status, 0, "an empty folder is fine");
    assert.match(box.run(["new"]).stderr, /Usage: private-site\.sh new <folder>/);
    assert.equal(box.run(["frobnicate"]).status, 1);
    assert.deepEqual(box.calls(), [], "making a folder never calls cf or npx");

    rmSync(join(box.app, "src/access.js"));
    const broken = box.run(["new", "sites/other"]);
    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /incomplete \(src\/access\.js is missing\)/);
    assert.ok(!existsSync(join(box.dir, "sites/other")), "nothing is written from an incomplete template");
  } finally {
    box.done();
  }
});

test("helper requirements: read-only, and each missing piece names its fix", { skip: !hasBash }, () => {
  const box = sandbox();
  try {
    const ready = box.run(["requirements"]);
    assert.equal(ready.status, 0, ready.stderr);
    assert.match(ready.stdout, /ok {7}Node\.js v\d+[\s\S]*ok {7}cf is installed and signed in[\s\S]*ok {7}Cloudflare Zero Trust is switched on[\s\S]*ok {7}Wrangler \(the deploy tool\) is signed in[\s\S]*Ready\.\n$/);
    assert.deepEqual(box.calls(), ["cf auth whoami", "cf zero-trust organization get", "npx --yes wrangler whoami"]);
    assert.doesNotMatch(ready.stdout, /authenticated|team\.cloudflareaccess|OAuth/, "account details are not echoed");

    const signedOut = box.run(["requirements"], { FAKE_SIGNED_OUT: "1" });
    assert.equal(signedOut.status, 1);
    assert.match(signedOut.stdout, /MISSING {2}cf is not signed in\. Fix: the user runs {2}cf auth login/);
    const noZeroTrust = box.run(["requirements"], { FAKE_NO_ZERO_TRUST: "1" });
    assert.equal(noZeroTrust.status, 1);
    assert.match(noZeroTrust.stdout, /MISSING {2}Cloudflare Zero Trust is not set up[^\n]*one\.dash\.cloudflare\.com/);
    const noWrangler = box.run(["requirements"], { FAKE_WRANGLER_OUT: "1" });
    assert.equal(noWrangler.status, 1);
    assert.match(noWrangler.stdout, /MISSING {2}Wrangler \(the deploy tool\) is not signed in\. Fix: the user runs {2}npx wrangler login/);
    assert.match(noWrangler.stdout, /Not ready yet/);
  } finally {
    box.done();
  }
});
