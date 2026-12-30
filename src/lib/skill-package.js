// Build the npm package files for one Agent Skills skill.
// A skill artifact renders as skills/<slug>/ so it can be published to npm and
// installed with `npx <slug>`. Pure module: safe on server and client.

/** Relative paths inside the skill package: package.json and bin/install.js. */
export function buildSkillPackageFiles({ slug, description, dirs = [] } = {}) {
  const pkgDescription =
    (typeof description === "string" && description.trim()) || `Agent skill ${slug}`;
  const pkg = {
    name: slug,
    version: "0.1.0",
    description: pkgDescription,
    license: "MIT",
    type: "commonjs",
    engines: { node: ">=18" },
    bin: { [slug]: "bin/install.js" },
    files: ["SKILL.md", "bin/install.js", ...dirs.map((d) => `${d}/`)],
  };
  return [
    { path: "package.json", content: `${JSON.stringify(pkg, null, 2)}\n` },
    { path: "bin/install.js", content: installScript(slug) },
  ];
}

// Standalone Node script. It copies SKILL.md and the support folders into the
// chosen CLI skill folder. Each package installs one skill only.
function installScript(slug) {
  return `#!/usr/bin/env node
"use strict";

// Installs the "${slug}" skill for one or more coding-agent CLIs.
const fs = require("node:fs");
const path = require("node:path");

const SLUG = ${JSON.stringify(slug)};
const PKG_ROOT = path.join(__dirname, "..");
const TARGETS = {
  opencode: { root: ".opencode", dir: ".opencode/skill" },
  claude: { root: ".claude", dir: ".claude/skills" },
  junie: { root: ".junie", dir: ".junie/skills" },
  kiro: { root: ".kiro", dir: ".kiro/skills" },
};
const SUPPORT_DIRS = ["resources", "references", "assets", "scripts"];

function usage() {
  console.log(
    [
      "Usage: npx " + SLUG + " [options]",
      "",
      "Options:",
      "  -t, --target <list>  CLIs to install for, comma separated:",
      "                       " + Object.keys(TARGETS).join(", ") + ", or all",
      "  -h, --help           Show this help",
      "",
      "If --target is omitted, CLIs that already have a config folder in the",
      "project are used. If none exist, opencode is used.",
    ].join("\\n"),
  );
}

function parseArgs(argv) {
  const opts = { targets: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg === "-t" || arg === "--target") opts.targets = argv[++i] || "";
    else if (arg.startsWith("--target=")) opts.targets = arg.slice("--target=".length);
    else {
      console.error("Unknown option: " + arg);
      usage();
      process.exit(1);
    }
  }
  return opts;
}

function pickTargets(given, baseDir) {
  if (given) {
    const names = given.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (names.includes("all")) return Object.keys(TARGETS);
    const bad = names.filter((n) => !TARGETS[n]);
    if (bad.length || !names.length) {
      console.error("Unknown target: " + (bad.join(", ") || "(empty)"));
      console.error("Valid targets: " + Object.keys(TARGETS).join(", ") + ", all");
      process.exit(1);
    }
    return [...new Set(names)];
  }
  const found = Object.keys(TARGETS).filter((t) =>
    fs.existsSync(path.join(baseDir, TARGETS[t].root)),
  );
  return found.length ? found : ["opencode"];
}

function install(slug, target, baseDir) {
  const dest = path.join(baseDir, TARGETS[target].dir, slug);
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(path.join(PKG_ROOT, "SKILL.md"), path.join(dest, "SKILL.md"));
  for (const dir of SUPPORT_DIRS) {
    const src = path.join(PKG_ROOT, dir);
    if (!fs.existsSync(src)) continue;
    fs.cpSync(src, path.join(dest, dir), { recursive: true, force: true });
  }
  return dest;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  usage();
  process.exit(0);
}
if (!fs.existsSync(path.join(PKG_ROOT, "SKILL.md"))) {
  console.error("SKILL.md is missing from the " + SLUG + " package.");
  process.exit(1);
}
const baseDir = process.cwd();
const targets = pickTargets(opts.targets, baseDir);
for (const target of targets) {
  const dest = install(SLUG, target, baseDir);
  const rel = path.relative(baseDir, dest) || ".";
  console.log("Installed " + SLUG + " for " + target + ": " + rel);
}
`;
}
