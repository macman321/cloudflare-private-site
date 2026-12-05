# Security

## What this template guarantees

- A request reaches your pages or API only with a Cloudflare Access token that is: signed by your team's keys
  (RS256, fetched from `https://<team>/cdn-cgi/access/certs`), issued for this application (`aud`), issued by your
  team (`iss`), not expired, and for an email on your allow-list.
- The `Cf-Access-Authenticated-User-Email` header is never trusted on its own.
- If any setting is missing, or the allow-list is empty, nobody gets in.
- `workers_dev` and `preview_urls` are off, so the only address is your hostname, which is behind Access.
- Non-GET API requests must carry an `Origin` header matching the site, which blocks cross-site form posts.
- Setup creates the Access application before deploying, and stops without deploying if that fails.

## What is up to you

- Keep `site.config.json` and `wrangler.jsonc` out of version control (they are git-ignored here).
- Anything you put in `public/` is sent to every signed-in person: no secrets there.
- If you add another route or custom domain to the Worker by hand, put an Access application on it too. The
  Worker would still refuse unsigned requests, but keep both locks.
- If you loosen the Content-Security-Policy in `public/_headers` to load things from other sites, you are
  trusting those sites with your pages.
- Email one-time codes are as safe as the mailbox. For stronger sign-in, add an identity provider with two-step
  verification in Zero Trust.

## Reporting a problem

Please report privately through
[GitHub's "Report a vulnerability"](https://github.com/macman321/cloudflare-private-site/security/advisories/new),
not a public issue. Do not include real hostnames, emails or tokens.
