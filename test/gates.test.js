// npm run deploy / teardown / wrangler: without --approve they print a plan and run nothing; with --yes they run only the
// Wrangler installed in the folder at the pinned version. A stand-in Wrangler records calls. Nothing talks to Cloudflare.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { approvalState, localWrangler, readApproval } from "../scripts/lib.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pinned = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).devDependencies.wrangler;

function site({ installed } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "private-site-gates-"));
  for (const file of ["package.json", "scripts/wrangler.mjs", "scripts/lib.mjs"]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(join(root, file), join(dir, file));
  }
  mkdirSync(join(dir, "public"));
  writeFileSync(join(dir, "public/index.html"), "hi\n");
  writeFileSync(join(dir, "wrangler.jsonc"), `// test\n${JSON.stringify({ name: "family-notes", routes: [{ pattern: "notes.example.com", custom_domain: true }] })}\n`);
  const calls = join(dir, "calls.log");
  if (installed) {
    mkdirSync(join(dir, "node_modules/wrangler/bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules/wrangler/package.json"), JSON.stringify({ name: "wrangler", version: installed }));
    writeFileSync(join(dir, "node_modules/wrangler/bin/wrangler.js"), `require("fs").appendFileSync(${JSON.stringify(calls)}, process.argv.slice(2).join(" ") + "\\n");\n`);
  }
  const run = (...args) => spawnSync(process.execPath, ["scripts/wrangler.mjs", ...args], { cwd: dir, encoding: "utf8" });
  const code = (command) => /Approval code: ([0-9a-f]{6})/.exec(run(command).stdout)[1];
  return { dir, run, code, calls: () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : []), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("deploy and teardown print a plan and change nothing without --approve", () => {
  const box = site({ installed: pinned });
  try {
    const deploy = box.run("deploy");
    assert.equal(deploy.status, 0, deploy.stderr);
    assert.match(deploy.stdout, /^Plan: publish to https:\/\/notes\.example\.com/);
    assert.match(deploy.stdout, /the 1 files in public\//);
    const deployCode = /Approval code: ([0-9a-f]{6})/.exec(deploy.stdout)[1];
    assert.match(deploy.stdout, new RegExp(`Nothing was changed\\. After the site's owner has seen this plan and replies with the approval code, run {2}npm run deploy -- --approve ${deployCode}`));
    const teardown = box.run("delete");
    assert.equal(teardown.status, 0, teardown.stderr);
    assert.match(teardown.stdout, /^Plan: delete the Worker "family-notes"/);
    assert.match(teardown.stdout, /https:\/\/notes\.example\.com offline[^\n]*no undo/);
    assert.match(teardown.stdout, /Not deleted: the Cloudflare Access application/);
    const deleteCode = /Approval code: ([0-9a-f]{6})/.exec(teardown.stdout)[1];
    assert.match(teardown.stdout, new RegExp(`npm run teardown -- --approve ${deleteCode}`));
    assert.deepEqual(box.calls(), [], "Wrangler was not run");

    assert.equal(box.run("deploy", "--approve", deployCode).status, 0);
    assert.equal(box.run("delete", "--approve", deleteCode).status, 0);
    assert.equal(box.run("whoami").status, 0);
    assert.deepEqual(box.calls(), ["deploy", "delete --name family-notes", "whoami"]);
    const other = box.run("versions", "deploy");
    assert.equal(other.status, 1);
    assert.match(other.stderr, /npm run deploy {2}or {2}npm run teardown/);
  } finally {
    box.done();
  }
});

test("with the approval code, only the installed pinned Wrangler runs; a missing or different one stops", () => {
  const missing = site();
  try {
    const result = missing.run("deploy", "--approve", missing.code("deploy"));
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`Wrangler ${pinned.replace(/\./g, "\\.")} \\(the deploy tool\\) is not installed in this folder\\. Fix: run {2}npm ci`));
  } finally {
    missing.done();
  }
  const other = site({ installed: "0.0.1" });
  try {
    const result = other.run("delete", "--approve", other.code("delete"));
    assert.equal(result.status, 1);
    assert.match(result.stderr, /this folder has Wrangler 0\.0\.1, but package\.json pins/);
    assert.deepEqual(other.calls(), []);
    assert.match(localWrangler(other.dir).problem, /npm ci/);
  } finally {
    other.done();
  }
});

test("a bare --yes, a wrong code, or a code from an older plan is refused and runs nothing", () => {
  const box = site({ installed: pinned });
  try {
    const bare = box.run("deploy", "--yes");
    assert.equal(bare.status, 1);
    assert.match(bare.stderr, /--yes is not enough any more/);
    assert.equal(box.run("delete", "--yes").status, 1);
    const wrong = box.run("deploy", "--approve", "000000");
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /approval code 000000 is not the code of the plan above/);
    const oldCode = box.code("deploy");
    writeFileSync(join(box.dir, "public/index.html"), "changed page\n");
    const stale = box.run("deploy", "--approve", oldCode);
    assert.equal(stale.status, 1, "the page changed after the plan was shown, so the old code no longer works");
    assert.match(stale.stderr, /The plan changed since it was shown/);
    assert.notEqual(box.code("deploy"), oldCode);
    assert.deepEqual(box.calls(), [], "Wrangler was never run");
  } finally {
    box.done();
  }
});

test("secrets: put and delete have a plan and a code, list is read-only, bulk and look-alikes are refused", () => {
  const box = site({ installed: pinned });
  try {
    assert.equal(box.run("secret", "list").status, 0);
    assert.deepEqual(box.calls(), ["secret list"]);
    const plan = box.run("secret", "put", "API_KEY");
    assert.equal(plan.status, 0, plan.stderr);
    assert.match(plan.stdout, /^Plan: set or replace the secret API_KEY on the Worker "family-notes"/);
    assert.match(plan.stdout, /never part of this command, this plan or the code/);
    const code = /Approval code: ([0-9a-f]{6})/.exec(plan.stdout)[1];
    assert.match(plan.stdout, new RegExp(`secret put API_KEY --approve ${code}`));
    assert.equal(box.calls().length, 1, "the plan ran nothing");
    for (const refused of [["secret", "put", "API_KEY", "--yes"], ["secret", "put", "API_KEY", "--approve", "000000"], ["secret", "delete", "API_KEY", "--approve", code], ["secret", "put", "OTHER", "--approve", code]]) {
      assert.equal(box.run(...refused).status, 1, refused.join(" "));
    }
    assert.equal(box.calls().length, 1, "a bare --yes, a wrong code, a code for another operation or another name ran nothing");
    for (const odd of [["secret", "bulk"], ["secret", "bulk", "secrets.json"], ["secret"], ["secret", "put"], ["secret", "put", "A B"], ["secret", "put", "A", "extra"], ["secret", "list", "--x"], ["secret", "put", "--help"]]) {
      const result = box.run(...odd);
      assert.equal(result.status, 1, odd.join(" "));
      assert.match(result.stderr, /Other secret commands, such as bulk, are not available here/);
    }
    assert.equal(box.run("secret", "put", "API_KEY", "--approve", code).status, 0);
    assert.deepEqual(box.calls(), ["secret list", "secret put API_KEY"]);
    const deleteCode = /Approval code: ([0-9a-f]{6})/.exec(box.run("secret", "delete", "API_KEY").stdout)[1];
    assert.notEqual(deleteCode, code, "put and delete have different codes");
    assert.equal(box.run("secret", "delete", "API_KEY", "--approve", deleteCode).status, 0);
    assert.equal(box.calls().at(-1), "secret delete API_KEY");
    for (const remote of [["--remote"], ["-r"], ["--remote=true"], ["--remote", "true"], ["--env", "production"], ["--port", "8787", "--remote"], ["--port=80;x"], ["--local=false"], ["--experimental-remote-bindings"]]) {
      assert.equal(box.run("dev", ...remote).status, 1, `dev ${remote.join(" ")} is refused`);
    }
    assert.equal(box.calls().length, 3, "no refused dev option reached Wrangler");
    assert.equal(box.run("dev", "--port", "8787").status, 0);
    assert.equal(box.run("dev").status, 0);
    assert.equal(box.run("whoami", "--json").status, 1, "the plain pass-through commands take no options");
    assert.deepEqual(box.calls().slice(3), ["dev --port 8787", "dev"]);
  } finally {
    box.done();
  }
});

test("an empty or missing code after --approve is not approval (it used to fall through to the plan, and setup then acted)", () => {
  assert.deepEqual(readApproval(["--approve"]), { code: "", bareYes: false });
  for (const argv of [["--approve"], ["--approve", ""], ["--yes", "--approve"], ["--approve", "--yes"], ["--approve", "--check"]]) {
    const state = approvalState(argv, "abc123");
    assert.ok(state !== "plan" && state !== "go", `${JSON.stringify(argv)} is neither the plan nor approval`);
    assert.ok(state.stop);
  }
  assert.equal(approvalState([], "abc123"), "plan");
  assert.equal(approvalState(["--approve", "abc123"], "abc123"), "go");
  const box = site({ installed: pinned });
  try {
    for (const argv of [["deploy", "--approve"], ["delete", "--approve"], ["secret", "put", "API_KEY", "--approve"], ["secret", "delete", "API_KEY", "--approve", ""]]) {
      const result = box.run(...argv);
      assert.equal(result.status, 1, argv.join(" "));
      assert.match(result.stderr, /--approve needs the approval code|is not the code of the plan/);
    }
    assert.deepEqual(box.calls(), [], "Wrangler never ran");
  } finally {
    box.done();
  }
  // setup.mjs: whether it acts is decided by the checked code (approvalState), never by the word --approve being present.
  const setup = readFileSync(join(root, "scripts/setup.mjs"), "utf8");
  assert.doesNotMatch(setup, /argv\.includes\("--approve"\)/);
  assert.match(setup, /let planOnly = true;/);
  assert.match(setup, /planOnly = state !== "go";/);
});

test("setup.mjs with --approve and no (or an empty) code creates nothing, deploys nothing and writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "private-site-setup-"));
  try {
    for (const file of ["package.json", "scripts/setup.mjs", "scripts/lib.mjs", "site.config.example.json"]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      cpSync(join(root, file), join(dir, file));
    }
    writeFileSync(join(dir, "site.config.json"), JSON.stringify({ name: "family-notes", hostname: "notes.mydomain.org", allowedEmails: ["someone@mydomain.org"], allowedEmailDomains: [], sessionDuration: "24h" }));
    mkdirSync(join(dir, "public"));
    writeFileSync(join(dir, "public/index.html"), "hi\n");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "src/worker.js"), "export default {};\n");
    const calls = join(dir, "calls.log");
    mkdirSync(join(dir, "node_modules/wrangler/bin"), { recursive: true });
    writeFileSync(join(dir, "node_modules/wrangler/package.json"), JSON.stringify({ name: "wrangler", version: pinned }));
    writeFileSync(join(dir, "node_modules/wrangler/bin/wrangler.js"), `require("fs").appendFileSync(${JSON.stringify(calls)}, "wrangler " + process.argv.slice(2).join(" ") + "\\n");\n`);
    mkdirSync(join(dir, "bin"));
    writeFileSync(join(dir, "bin/cf"), `#!/bin/sh\necho "cf $*" >>"${calls}"\ncase "$*" in\n  "--version"|"auth whoami") echo ok ;;\n  "zones list"*) echo '{"result":[{"name":"mydomain.org"}]}' ;;\n  "zero-trust organization get") echo '{"result":{"auth_domain":"team.cloudflareaccess.com"}}' ;;\n  "zero-trust access applications list"*) echo '{"result":[]}' ;;\n  *) echo '{"result":{"aud":"x"}}' ;;\nesac\n`, { mode: 0o755 });
    const run = (...args) => spawnSync(process.execPath, ["scripts/setup.mjs", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` } });
    const log = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
    const plan = run();
    assert.equal(plan.status, 0, plan.stderr + plan.stdout);
    const code = /Approval code: ([0-9a-f]{6})/.exec(plan.stdout)[1];
    for (const args of [["--approve"], ["--approve", ""], ["--yes"], ["--yes", "--approve"], ["--approve", "000000"], ["--approve", "--yes"]]) {
      const result = run(...args);
      assert.equal(result.status, 1, `setup ${JSON.stringify(args)} stops: ${result.stdout}`);
    }
    assert.doesNotMatch(log(), /applications create|wrangler deploy|wrangler /, "nothing was created or deployed");
    assert.ok(!existsSync(join(dir, "wrangler.jsonc")), "wrangler.jsonc was not written");
    assert.match(code, /^[0-9a-f]{6}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
