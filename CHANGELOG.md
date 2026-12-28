# Changelog

## 0.1.11

- The bundle now holds only the three scripts that carry the approval gate (`lib.mjs`, `setup.mjs`, `wrangler.mjs`).
  `doctor.mjs` (read-only checks of the live site) is not part of the gate and comes from the pinned template download
  again, so the published skill has fewer scripts the scanner can only read in part (ClawScan round 8).

## 0.1.10

- Security (ClawScan round 7): the scripts no longer touch Worker secrets at all (`npm run wrangler -- secret ...` is
  refused, with the one command the owner can run in their own terminal). Setting, listing and deleting secrets is
  outside this skill's stated purpose (publish a private site and take it down), and the gate scripts that ship in the
  bundle exposed it. This replaces the 0.1.6 plan-and-code gate for `secret put/delete`, which is gone with the capability.

## 0.1.9

- Security (ClawScan round 6, a real bug): `npm run setup -- --approve` with no code, or an empty one, skipped the
  approval check and went on to create the Access application and deploy, because `setup.mjs` decided "plan only" by
  whether the word `--approve` was present instead of by the checked code. It now acts only when `approvalState` says
  the code matches this plan, and `approvalState` itself stops on `--approve` without a code (deploy, teardown and
  secret changes too). New tests run `setup.mjs` against a stand-in `cf` and Wrangler with a missing, empty and wrong
  code and show nothing is created, deployed or written.
- The helper's check of the template's `package.json` no longer exempts `skill:`-named scripts: every npm command must run
  a bundled script (or, for `skill:sync` and `skill:check`, the repository's own sync script) or the test runner.

## 0.1.8

- Security (ClawScan round 5): the remaining finding was that SKILL.md's commands (`npm run deploy`, `teardown`,
  `secret put`) could not be traced to the gate, because the `npm run` names are defined in the template's
  `package.json`, which is not in the skill bundle. Each command in SKILL.md now names the script it runs and its
  bundled copy, SKILL.md has a table of `npm run` name to script, a test checks that table against `package.json`, and
  `private-site.sh new` refuses a template whose `package.json` runs anything but the bundled scripts.

## 0.1.7

- Security (ClawScan round 4): `dev` only accepts `--port <number>` now (an allowlist; `dev --remote=true` and every
  other option that could run the Worker on Cloudflare is refused before Wrangler starts), and `login`, `logout`,
  `whoami` and `--version` take no options. The commands in SKILL.md now say, next to each one, that the script shows
  the plan and refuses a missing, wrong or stale approval code. Tests cover each refused form.

## 0.1.6

- Security (ClawScan round 3, now that the gate scripts are readable in the bundle): `npm run wrangler -- secret put NAME`
  and `secret delete NAME` changed the live Worker with no plan or code. They now print a plan and an approval code
  and run only with `--approve <code>` (the value is never in the command: the owner types it at Wrangler's hidden
  prompt). `secret list` stays read-only, `secret bulk` and other secret commands are refused, and `dev --remote` is
  refused. Header comments in `lib.mjs` now say plainly that doctor and setup probe the live site over DNS and HTTPS.

## 0.1.5

- Security: the scripts that hold the approval step (`lib.mjs`, `setup.mjs`, `wrangler.mjs`, `doctor.mjs`) now ship
  inside the published skill, in `scripts/gate/`, as byte copies of the template's scripts. Before, they were only in
  the template the helper downloads, so a scanner reading the skill bundle could not see that deploy, teardown and setup
  refuse to run without the plan's approval code (ClawScan round 3: "skip the promised plan and owner approval step").
  `private-site.sh new` installs the bundled copies into the new site folder, so the bundled code is what runs, and says
  so if the download differs. `npm test` fails if a bundled copy differs from `scripts/`. Display name: Cloudflare Private Site.

## 0.1.4

- Security: the helper's `new <folder>` now uses the same plan-bound approval code as setup, deploy and teardown
  (`--approve <code>`; a bare `--yes` is refused), so there is no `--yes` path left. SKILL.md now shows where and how
  the code is checked, since the scripts live in the pinned template and not in the skill bundle (ClawScan round 2).

## 0.1.3

- Security: the approval step is now enforced by the scripts, not only promised in SKILL.md (ClawScan: "commands may
  proceed without the promised approval step"). `npm run setup`, `npm run deploy` and `npm run teardown` print their
  plan with an **Approval code** and change nothing; they act only with `--approve <code>`, where the code belongs to
  that exact plan (config, `public/` files, Worker code, what was found on Cloudflare). A bare `--yes`, a wrong code or
  a code from an earlier plan is refused before anything is created, deployed or deleted. SKILL.md tells the agent to
  ask the owner to reply with the code and never to supply it itself. The helper's local `new <folder> --yes` is unchanged.

## 0.1.2

- Security: fixes from the skills.sh Snyk audit. The helper script's cleanup of a half-downloaded template folder
  now refuses an empty path, a path with `..`, or anything outside the cache folder (no bare `rm -rf` on a variable).

## 0.1.1

- Wrangler is pinned to 4.172.1 (`devDependencies` + `package-lock.json`) and only run from the site folder's
  `npm ci` install; nothing uses `npx` or downloads Wrangler on the fly. The skill's requirements check no longer
  installs or runs a downloaded Wrangler.
- Every change shows a plan first and needs `--yes`: `npm run setup`, `npm run deploy`, the new `npm run teardown`
  (deletes the Worker, declared in the skill), and the helper's `new <folder>`.
- SKILL.md: version and a `touches` block in its metadata (what it changes on Cloudflare, no tokens handled),
  a table of each action and its gate, and clearer wording of the "report private only after doctor" rule.

## 0.1.0

First release: Worker with in-Worker Cloudflare Access verification and an email allow-list, one-file
configuration, `npm run check` / `setup` / `doctor`, a starter page, and tests.

- An agent skill (`openclaw-skill/`, copied to `SKILL.md` at the root) so an OpenClaw or Claude Code agent can
  set a site up on request: it shows the plan and waits for a yes before it creates anything.
