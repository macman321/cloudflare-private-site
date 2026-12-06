#!/usr/bin/env bash
# Helps an agent set up a private site with cloudflare-private-site. This helper changes nothing on
# Cloudflare: it only reads, and copies the template into a new folder on this computer.
#   private-site.sh requirements     check Node.js, the cf CLI, both sign-ins and Zero Trust (read-only)
#   private-site.sh new <folder>     make a site folder from the template (never overwrites one)
#   private-site.sh where            print where the template is (downloads nothing)
set -euo pipefail

# The commit of cloudflare-private-site this skill uses. The project has no release tags yet:
# bump this to the release commit (or switch to a tag) on every release.
COMMIT="a70a7304df67ff10fb1f2b11f793ee8aa6a6dc9f"
REPO="https://github.com/macman321/cloudflare-private-site.git"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="${PRIVATE_SITE_HOME:-$HOME/.cache/private-site}"
ME="private-site.sh"

# The template, file by file. Nothing else is ever copied: in particular not site.config.json,
# wrangler.jsonc, .wrangler/, .dev.vars or .env, which may sit in a checkout and name real people.
TEMPLATE_FILES=(
  package.json site.config.example.json .gitignore README.md SECURITY.md LICENSE
  src/worker.js src/access.js
  scripts/setup.mjs scripts/doctor.mjs scripts/lib.mjs
  public/_headers public/index.html public/site.css public/site.js
  test/access.test.js test/lib.test.js test/worker.test.js
)

say() { printf '%s\n' "$*"; }
fail() { printf '%s\n' "$*" >&2; exit 1; }

# Where the template is (or will be). Prints a path; downloads nothing.
template_dir() {
  # Installed from the project's own repository (scripts/ at its root, or openclaw-skill/scripts/
  # in a checkout): the template is right here.
  local root
  for root in "$HERE/.." "$HERE/../.."; do
    if [ -f "$root/scripts/setup.mjs" ] && [ -f "$root/src/worker.js" ] && [ -f "$root/site.config.example.json" ]; then
      (cd "$root" && pwd)
      return
    fi
  done
  say "$CACHE/app-${COMMIT:0:12}"
}

download() {
  local app="$1"
  [ -f "$app/scripts/setup.mjs" ] && return
  command -v git >/dev/null 2>&1 || fail "git is needed to download the template. Install git and try again."
  mkdir -p "$CACHE"
  rm -rf "$app.tmp"
  say "Downloading cloudflare-private-site ($COMMIT) into $app"
  {
    git init --quiet "$app.tmp" \
      && git -C "$app.tmp" fetch --quiet --depth 1 "$REPO" "$COMMIT" \
      && git -C "$app.tmp" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
  } >&2 || { rm -rf "$app.tmp"; fail "Could not download the template from $REPO. Check the internet connection and try again."; }
  mv "$app.tmp" "$app"
}

new_site() {
  local target="$1"
  [ -n "$target" ] || fail "Usage: $ME new <folder>     for example: $ME new ~/private-sites/notes"
  if [ -e "$target" ] && { [ ! -d "$target" ] || [ -n "$(ls -A "$target" 2>/dev/null)" ]; }; then
    fail "$target already exists and is not empty. Choose another folder, or work in that one if it is already a site folder."
  fi
  local app file
  app="$(template_dir)"
  download "$app"
  for file in "${TEMPLATE_FILES[@]}"; do
    [ -f "$app/$file" ] || fail "The template in $app is incomplete ($file is missing). Delete that folder and try again."
  done
  mkdir -p "$target"
  for file in "${TEMPLATE_FILES[@]}"; do
    mkdir -p "$target/$(dirname "$file")"
    cp "$app/$file" "$target/$file"
  done
  say "Site folder ready: $(cd "$target" && pwd)"
  say "Next: write site.config.json there, put the pages in public/, then run: npm run check"
}

requirements() {
  local missing=0
  if command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' 2>/dev/null; then
    say "ok       Node.js $(node -v)"
  else
    say "MISSING  Node.js 20 or newer. Fix: install it from https://nodejs.org"
    missing=1
  fi
  if ! command -v cf >/dev/null 2>&1; then
    say "MISSING  the Cloudflare CLI (cf). Fix: npm install -g cf   then the user runs: cf auth login"
    say "         (not checked until cf is installed: the cf sign-in and Zero Trust)"
    missing=1
  elif ! cf auth whoami >/dev/null 2>&1; then
    say "ok       cf is installed"
    say "MISSING  cf is not signed in. Fix: the user runs  cf auth login  (it opens their browser)"
    say "         (not checked until cf is signed in: Zero Trust)"
    missing=1
  else
    say "ok       cf is installed and signed in"
    local organization
    organization="$(cf zero-trust organization get 2>/dev/null || true)"
    if [[ "$organization" == *'"auth_domain"'* ]]; then
      say "ok       Cloudflare Zero Trust is switched on"
    else
      say "MISSING  Cloudflare Zero Trust is not set up on this account. Fix: the user opens https://one.dash.cloudflare.com once and picks a team name (the free plan is enough)"
      missing=1
    fi
  fi
  if command -v npx >/dev/null 2>&1; then
    local who
    who="$(npx --yes wrangler whoami 2>&1 || true)"
    if [[ "$who" == *"You are logged in"* ]]; then
      say "ok       Wrangler (the deploy tool) is signed in"
    else
      say "MISSING  Wrangler (the deploy tool) is not signed in. Fix: the user runs  npx wrangler login  (it opens their browser)"
      missing=1
    fi
  else
    say "MISSING  npx (it comes with Node.js)."
    missing=1
  fi
  say "Not checked here: that the hostname's domain is in this Cloudflare account. 'npm run check' in the site folder checks that."
  if [ "$missing" = 0 ]; then
    say "Ready."
  else
    say "Not ready yet: fix the lines marked MISSING, then run $ME requirements again."
    return 1
  fi
}

case "${1:-}" in
  requirements) requirements ;;
  new) new_site "${2:-}" ;;
  where) template_dir ;;
  *) fail "Usage: $ME requirements | new <folder> | where" ;;
esac
