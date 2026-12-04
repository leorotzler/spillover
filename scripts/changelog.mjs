// Reads one version's section from CHANGELOG.md.
//
//   node scripts/changelog.mjs 1.2.3     prints the body of "## [1.2.3]"
//
// Used by the release workflow for the GitHub Release notes and by release.mjs.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Body of the `## [<name>]` section (without its heading, trimmed), or null. */
export function changelogSection(text, name) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const head = new RegExp(`^## \\[${esc}\\][^\\n]*\\n`, "m").exec(text);
  if (!head) return null;
  const start = head.index + head[0].length;
  const next = text.slice(start).search(/^## \[/m);
  return (next < 0 ? text.slice(start) : text.slice(start, start + next)).trim();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const name = process.argv[2];
  if (!name) {
    console.error("usage: node scripts/changelog.mjs <version>");
    process.exit(1);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const body = changelogSection(readFileSync(join(root, "CHANGELOG.md"), "utf8"), name);
  if (body === null) {
    console.error(`CHANGELOG.md has no section for ${name}`);
    process.exit(1);
  }
  console.log(body);
}
