// Release helper: bumps the app version, dates the changelog, commits and tags.
//
//   npm run release -- patch|minor|major|X.Y.Z
//
// package.json is the single source of truth (tauri.conf.json reads it).
// Cargo.toml + Cargo.lock are kept in sync here. Nothing is pushed.

import { execFileSync, execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const p = (...parts) => join(root, ...parts);
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: "utf8" }).trim();
const fail = (msg) => {
  console.error(`release: ${msg}`);
  process.exit(1);
};

const arg = process.argv[2];
if (!arg) fail("usage: npm run release -- patch|minor|major|X.Y.Z");

if (run("git", ["status", "--porcelain"])) fail("working tree is not clean; commit or stash first");

// --- next version ---
const pkgPath = p("package.json");
const pkgText = readFileSync(pkgPath, "utf8");
const current = JSON.parse(pkgText).version;
const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current);
if (!m) fail(`can't parse current version "${current}"`);
let [maj, min, pat] = m.slice(1).map(Number);
let next;
if (arg === "major") next = `${maj + 1}.0.0`;
else if (arg === "minor") next = `${maj}.${min + 1}.0`;
else if (arg === "patch") next = `${maj}.${min}.${pat + 1}`;
else if (/^\d+\.\d+\.\d+$/.test(arg)) next = arg;
else fail(`bad version "${arg}"`);
if (next === current) fail(`already at ${current}`);
if (run("git", ["tag", "--list", `v${next}`])) fail(`tag v${next} already exists`);

// --- changelog ---
const clPath = p("CHANGELOG.md");
const cl = readFileSync(clPath, "utf8");
const head = /^## \[Unreleased\][^\n]*\n/m.exec(cl);
if (!head) fail("CHANGELOG.md has no '## [Unreleased]' section");
const bodyStart = head.index + head[0].length;
const nextSection = cl.slice(bodyStart).search(/^## \[/m);
const body = nextSection < 0 ? cl.slice(bodyStart) : cl.slice(bodyStart, bodyStart + nextSection);
if (!/^\s*[-*] /m.test(body)) fail("the Unreleased section in CHANGELOG.md has no entries");

const d = new Date();
const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const newCl = cl.slice(0, head.index) + `## [Unreleased]\n\n## [${next}] - ${date}\n` + cl.slice(bodyStart);

// --- write files ---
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

// --- commit + tag ---
run("git", ["add", "package.json", "package-lock.json", "CHANGELOG.md", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]);
run("git", ["commit", "-m", `Release v${next}`]);
run("git", ["tag", "-a", `v${next}`, "-m", `Spillover v${next}`]);

console.log(`Released v${next} (was ${current}).`);
console.log(`Push with:  git push && git push origin v${next}`);
