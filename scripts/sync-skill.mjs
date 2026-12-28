// The agent skill is written once, in openclaw-skill/. `openclaw skills install git:macman321/cloudflare-private-site`
// needs SKILL.md at the repository root, so this keeps a copy there (and of the helper it calls).
// The scripts that hold the approval step (scripts/*.mjs below) are the other way round: the template's
// scripts are the source, and byte copies ship inside the skill (openclaw-skill/scripts/gate/) so the
// published skill bundle contains the code that checks the approval code and a reader can review it.
//
//   node scripts/sync-skill.mjs           copy openclaw-skill/ to the root
//   node scripts/sync-skill.mjs --check   change nothing; exit 1 if a copy is missing or different
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const GATE_FILES = ["lib.mjs", "setup.mjs", "wrangler.mjs", "doctor.mjs"];
export const COPIES = [
  ["openclaw-skill/SKILL.md", "SKILL.md"],
  ["openclaw-skill/scripts/private-site.sh", "scripts/private-site.sh"],
  ...GATE_FILES.map((name) => [`scripts/${name}`, `openclaw-skill/scripts/gate/${name}`]),
];

/** The copies that are missing or differ from their source. */
export function drift() {
  return COPIES.filter(([from, to]) => !existsSync(join(root, to)) || !readFileSync(join(root, from)).equals(readFileSync(join(root, to)))).map(([, to]) => to);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const stale = drift();
    if (stale.length) {
      console.error(`Out of date: ${stale.join(", ")}. Fix: edit the source files (openclaw-skill/SKILL.md and its helper, or scripts/*.mjs), then run "npm run skill:sync".`);
      process.exit(1);
    }
    console.log("The root copies of the skill match openclaw-skill/.");
  } else {
    for (const [from, to] of COPIES) {
      mkdirSync(dirname(join(root, to)), { recursive: true });
      copyFileSync(join(root, from), join(root, to));
      if (to.endsWith(".sh")) chmodSync(join(root, to), 0o755);
    }
    console.log(`Copied ${COPIES.map(([, to]) => to).join(", ")}.`);
  }
}
