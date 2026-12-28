# cloudflare-private-site

**A private website on Cloudflare in about five minutes.** Fill in one small file, run one command, and you have
a site that only the people you name can open: your notes, a dashboard, a family page, an internal tool.

Free to run on Cloudflare's free plans (Workers, and Zero Trust for up to 50 people).

## How it keeps people out

Two locks, so one mistake does not open the door:

1. **Cloudflare Access** stands in front of the site. A visitor must sign in (a one-time code by email, or
   Google, GitHub and others if you add them) and be on your list before Cloudflare lets the request through.
2. **The site checks again itself.** The Worker verifies the signed token Access attaches to each request
   (signature, which application it was issued for, who issued it, expiry) and then checks the email against
   your list. Pages and API routes alike. If Access is ever misconfigured or removed, the site serves nothing.

Also built in:

- No side doors: the `workers.dev` address and preview links are switched off.
- The sign-in wall is created **before** the site is deployed, so the address is never open, even for a minute.
- Strict security headers, and requests that change something must come from the site's own pages.
- A checker (`npm run doctor`) that tests the live site the way a stranger would.

## What you need

- A Cloudflare account with a domain on it (the site goes on a name like `notes.yourdomain.com`).
- [Node.js](https://nodejs.org) 20 or newer.
- Cloudflare Zero Trust switched on: open <https://one.dash.cloudflare.com> once and pick a team name. The free
  plan is enough.
- The Cloudflare CLI, signed in:

  ```sh
  npm install -g cf
  cf auth login
  ```

  Wrangler (the deploy tool) is pinned in `package.json` and `package-lock.json`; `npm ci` in the site folder
  installs exactly that version, and `npm run wrangler -- login` signs it in. Nothing here uses `npx`.

  Both sign-ins open your browser. No API token to create or paste.

## Set it up

```sh
git clone https://github.com/macman321/cloudflare-private-site.git
cd cloudflare-private-site
npm ci
npm run wrangler -- login
cp site.config.example.json site.config.json
```

Open `site.config.json` and fill it in:

```json
{
  "name": "my-private-site",
  "hostname": "notes.yourdomain.com",
  "allowedEmails": ["you@yourdomain.com", "partner@example.org"],
  "allowedEmailDomains": [],
  "sessionDuration": "24h"
}
```

| Setting | What to put |
| --- | --- |
| `name` | A short name for the Worker: lowercase letters, digits, dashes. |
| `hostname` | The address for the site, on a domain in your Cloudflare account. Keep it one level deep (`notes.yourdomain.com`, not `my.notes.yourdomain.com`) so the free certificate covers it. |
| `allowedEmails` | The people who may open the site. |
| `allowedEmailDomains` | Optional. Let in everyone at a domain, for example `["yourcompany.com"]`. |
| `sessionDuration` | How long a sign-in lasts: `24h`, `720h` (30 days), `30m`. |

Then:

```sh
npm run check     # shows exactly what will happen, changes nothing
npm run setup -- --approve <code>   # creates the sign-in wall, deploys the site, and checks it is closed
                         # (without --approve, setup only prints the plan and its approval code, like check)
```

Open your hostname, sign in with an allowed email, and you should see "You are in."

`site.config.json` and the `wrangler.jsonc` that setup writes are git-ignored, because they name your people.

## Make it yours

- **Pages:** everything in [`public/`](public) is your site. Plain HTML, CSS and JavaScript, or the build output
  of any framework.
- **API routes:** add them in [`src/worker.js`](src/worker.js) where it says "your routes go here". `user.email`
  is the verified signed-in person.
- **After a change:** `npm run deploy` shows what would be published; `npm run deploy -- --approve <code>` publishes (the code is printed with the plan).
- **Try it locally:** `npm run dev`. There is no Access on your own machine, so every request is refused there
  by design; to work on pages locally, open the files in `public/` with any static server.
- **Secrets** (API keys your routes need): the scripts in this repository, and so the agent skill, do not set, list, change
  or delete Worker secrets (`npm run wrangler -- secret ...` is refused). Run Wrangler yourself, in your own terminal, from
  the site folder: `node node_modules/wrangler/bin/wrangler.js secret put NAME`. It asks for the value at a hidden prompt, so
  the value is never in a command, a file or a chat. Never put secrets in `public/` or in a file you commit.
- **Storage:** add a D1 database, KV or R2 bucket in `wrangler.jsonc` the usual way. Running `npm run setup`
  again rewrites that file, so keep a note of what you added, or deploy with `npm run deploy` from then on.

## Change who gets in

There are two lists, one per lock, and both must allow a person:

1. Edit `site.config.json` and run `npm run setup -- --approve <code>` again (with the new plan's code): this updates the Worker's own list.
2. In the Cloudflare dashboard, Zero Trust > Access > Applications > your site > Policies: add or remove the
   person there too. Setup creates this list the first time but does not edit it afterwards, so nothing you
   arranged by hand is overwritten.

To remove someone, take them off both. Taking them off either one already locks them out.

## Check it

```sh
npm run doctor
```

It confirms that every address on the site, including one that does not exist, sends a signed-out visitor to
the sign-in page, and that made-up sign-in headers are not believed.

```sh
npm test
```

runs the tests for the token check: forged, expired, wrong-application and look-alike-domain tokens are all
refused.

## Use it from your agent (OpenClaw)

This repository is also an agent skill, so an [OpenClaw](https://openclaw.ai) agent (or any agent that reads
`SKILL.md` files, such as Claude Code) can do the steps above with you.

```sh
openclaw skills install @macman321/private-site               # from ClawHub
openclaw skills install git:macman321/cloudflare-private-site # or straight from this repository
```

Then ask, for example:

> Put the site in ~/sites/family-notes behind a login at notes.mydomain.com. Only me@mydomain.com and
> partner@example.org may open it.

The agent checks that `cf` and Wrangler are signed in, asks for anything you did not say (it never guesses an
email address), makes a site folder, runs `npm run check` and shows you the plan. **It runs `npm run setup -- --approve <code>` only
after you reply with that plan's approval code**, then runs `npm run doctor` and reports each check; it does not call the site
private until doctor passes. It will not weaken the Worker's check, switch on `workers.dev` or preview links,
or change an existing Access application's policies unless you tell it to. Taking the site down is also only on
your word.

The skill is [`openclaw-skill/SKILL.md`](openclaw-skill/SKILL.md) with one helper script that only reads from
Cloudflare. The `SKILL.md` and `scripts/private-site.sh` at the top of the repository are copies, kept in step
by `npm run skill:sync`; `npm test` fails if they differ.

The scripts that hold the approval step (`scripts/lib.mjs`, `setup.mjs`, `wrangler.mjs`, `doctor.mjs`) also ship
inside the skill, in [`openclaw-skill/scripts/gate/`](openclaw-skill/scripts/gate/), as byte copies, so anyone who
installs or reviews the skill can read the code that refuses to deploy, set up or delete without the plan's approval
code. `private-site.sh new` puts those bundled copies into the new site folder, so they are what runs. `npm run
skill:sync` refreshes them from `scripts/`, and `npm test` fails if a copy differs.

## Use just the check in your own Worker

[`src/access.js`](src/access.js) has no dependencies. Copy it and:

```js
import { verifyAccess } from "./access.js";

const user = await verifyAccess(request, env);   // { email } or null
if (!user) return new Response("Sign-in required", { status: 401 });
```

It reads `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAILS` and `ALLOWED_EMAIL_DOMAINS` from `env`.

## Good to know

- **Tested how:** the token check and the setup plan have automated tests. A full first-time `npm run setup`
  was run on a real account and a brand-new hostname: it created the sign-in wall, deployed, and `npm run doctor`
  passed every check. Signing in through the browser on that test site was not exercised; the same check code
  runs behind sign-in on another live site.
- **The agent skill, tested how:** its helper and the wording of its rules have automated tests (with stand-ins
  for `cf` and Wrangler). By hand: the read-only requirements check, making a site folder from the pinned commit,
  and `npm run check` stopping on a made-up hostname. Not tried: an agent using the skill in a real chat, or a
  setup, doctor run or take-down driven through the skill.
- **"Site can't be found" right after setup:** if your computer looked the address up a moment before it existed,
  it remembers "no such name" for a few minutes. It clears by itself; your phone will already work. The setup and
  doctor checks ask public DNS directly, so they are not affected.
- A brand-new hostname can take a few minutes to get its certificate. Setup waits a minute, then tells you to run
  `npm run doctor`.
- Service tokens (machine-to-machine) are refused by the Worker on purpose: it wants a person's email.
- To take the site down: `npm run teardown` shows what would be deleted, `npm run teardown -- --approve <code>` deletes it;
  then delete the application in Zero Trust > Access > Applications.

See [SECURITY.md](SECURITY.md) for the details and how to report a problem. MIT licensed. Not affiliated with
Cloudflare.
