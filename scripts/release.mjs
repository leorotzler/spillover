// Release helper: prepares a release PR.
//
//   npm run release -- patch|minor|major|X.Y.Z
//
// Run on an up-to-date `main` with a clean tree. It creates `release/vX.Y.Z`,
// bumps the version, dates the changelog, commits "Release vX.Y.Z", pushes the
// branch and opens a pull request (with the GitHub CLI `gh` if installed).
// Merging that PR makes the Release workflow tag vX.Y.Z, build the Windows and
// macOS installers and attach them to a draft GitHub Release.
//
// package.json is the single source of truth (tauri.conf.json reads it).
// Cargo.toml + Cargo.lock are kept in sync here. No tag is created locally.

import { execFileSync, execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogSection } from "./changelog.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const p = (...parts) => join(root, ...parts);
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
const tryRun = (cmd, args) => {
  try {
    return run(cmd, args);
  } catch {
    return null;
  }
};
const fail = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};

const arg = process.argv[2];
if (!arg) fail("usage: npm run release -- patch|minor|major|X.Y.Z");

if (run("git", ["status", "--porcelain"])) fail("working tree is not clean; commit or stash first");
if (run("git", ["branch", "--show-current"]) !== "main") fail("switch to main first (git switch main)");
run("git", ["fetch", "--quiet", "--tags", "origin", "main"]);
if (run("git", ["rev-parse", "HEAD"]) !== run("git", ["rev-parse", "origin/main"]))
  fail("main is not the same as origin/main; pull (or push) first");

// --- next version ---
const pkgPath = p("package.json");
const pkgText = readFileSync(pkgPath, "utf8");
const current = JSON.parse(pkgText).version;
const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
if (!m) fail(`can't parse current version "${current}"`);
const [maj, min, pat] = m.slice(1).map(Number);
let next;
if (arg === "major") next = `${maj + 1}.0.0`;
else if (arg === "minor") next = `${maj}.${min + 1}.0`;
else if (arg === "patch") next = `${maj}.${min}.${pat + 1}`;
else if (/^\d+\.\d+\.\d+$/.test(arg)) next = arg;
else fail(`bad version "${arg}"`);
if (next === current) fail(`already at ${current}`);
if (run("git", ["tag", "--list", `v${next}`])) fail(`tag v${next} already exists`);
const branch = `release/v${next}`;
if (tryRun("git", ["ls-remote", "--exit-code", "--heads", "origin", branch]) !== null)
  fail(`branch ${branch} already exists on origin`);

// --- changelog ---
const clPath = p("CHANGELOG.md");
const cl = readFileSync(clPath, "utf8");
const head = /^## \[Unreleased\][^\n]*\n/m.exec(cl);
if (!head) fail("CHANGELOG.md has no '## [Unreleased]' section");
const notes = changelogSection(cl, "Unreleased");
if (!/^\s*[-*] /m.test(notes)) fail("the Unreleased section in CHANGELOG.md has no entries");

const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const bodyStart = head.index + head[0].length;
const newCl = cl.slice(0, head.index) + `## [Unreleased]\n\n## [${next}] - ${date}\n` + cl.slice(bodyStart);

// --- branch + write files ---
run("git", ["switch", "-c", branch]);

writeFileSync(pkgPath, pkgText.replace(/("version":\s*")[^"]+(")/, `$1${next}$2`));

const cargoPath = p("src-tauri", "Cargo.toml");
const cargo = readFileSync(cargoPath, "utf8");
const cargoNew = cargo.replace(/(\[package\][\s\S]*?\nversion\s*=\s*")[^"]+(")/, `$1${next}$2`);
if (cargoNew === cargo) fail("couldn't find [package] version in Cargo.toml");
writeFileSync(cargoPath, cargoNew);

writeFileSync(clPath, newCl);

// package-lock.json carries the version too
// (one command string: npm is npm.cmd on Windows and needs a shell)
execSync("npm install --package-lock-only --ignore-scripts --no-audit --no-fund", { cwd: root, stdio: "ignore" });
// refresh Cargo.lock's entry for this crate
run("cargo", ["update", "-p", "spillover", "--offline"], p("src-tauri"));

// --- commit + push + PR ---
const title = `Release v${next}`;
run("git", ["add", "package.json", "package-lock.json", "CHANGELOG.md", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]);
run("git", ["commit", "-m", title]);
run("git", ["push", "--quiet", "-u", "origin", branch]);

const body = `${notes}\n\n---\nMerging this tags \`v${next}\` and builds the installers into a draft GitHub Release.`;
const pr = tryRun("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", title, "--body", body]);
run("git", ["switch", "--quiet", "main"]);

console.log(`Prepared v${next} (was ${current}) on ${branch}.`);
if (pr) console.log(`Pull request: ${pr}`);
else console.log("Couldn't open the PR with `gh`; open it on GitHub from the pushed branch.");
console.log("Merge it to tag the release and build the installers.");
