// Repo-level files at the root of the ai-skills package. Every skill is a
// folder in skills/<slug>/ and shares one CLI in bin/install.js:
// users run `npx github:<owner>/ai-skills <slug>` to install one skill.
// Pure module: safe on server and client.

const PACKAGE_JSON = {
  name: "ai-skills",
  version: "0.1.0",
  description: "Agent skills for coding-agent CLIs",
  license: "MIT",
  type: "commonjs",
  engines: { node: ">=18" },
  bin: { "ai-skills": "bin/install.js" },
  files: ["bin/install.js", "skills/"],
};

export const SKILL_PACKAGE_FILES = [
  { path: "package.json", content: `${JSON.stringify(PACKAGE_JSON, null, 2)}\n` },
  { path: "bin/install.js", content: installScript() },
];

// Standalone Node script. It copies one skill from skills/<slug>/ into the
// chosen CLI skill folder. Each skill folder is self-contained.
function installScript() {
  return `#!/usr/bin/env node
"use strict";

// Installs one skill from the ai-skills repo for coding-agent CLIs.
const fs = require("node:fs");
const path = require("node:path");

const SKILLS_DIR = path.join(__dirname, "..", "skills");
const TARGETS = {
  opencode: { root: ".opencode", dir: ".opencode/skill" },
  claude: { root: ".claude", dir: ".claude/skills" },
  junie: { root: ".junie", dir: ".junie/skills" },
  kiro: { root: ".kiro", dir: ".kiro/skills" },
};
const SUPPORT_DIRS = ["resources", "references", "assets", "scripts"];

function listSkills() {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs
    .readdirSync(SKILLS_DIR)
    .filter((name) => fs.existsSync(path.join(SKILLS_DIR, name, "SKILL.md")))
    .sort();
}

function usage() {
  const skills = listSkills();
  console.log(
    [
      "Usage: npx github:<owner>/ai-skills <skill> [--target <list>]",
      "",
      "Skills in this repo: " + (skills.join(", ") || "(none)"),
      "",
      "Options:",
      "  --target <list>  CLIs to install for, comma separated:",
      "                   " + Object.keys(TARGETS).join(", ") + ", or all",
      "  --help           Show this help",
      "",
      "If --target is omitted, CLIs that already have a config folder in the",
      "project are used. If none exist, opencode is used.",
    ].join("\\n"),
  );
}

function parseArgs(argv) {
  const opts = { skill: null, targets: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--target") opts.targets = argv[++i] || "";
    else if (arg.startsWith("-")) {
      console.error("Unknown option: " + arg);
      usage();
      process.exit(1);
    } else if (!opts.skill) opts.skill = arg;
    else {
      console.error("Unexpected argument: " + arg);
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

function install(skill, target, baseDir) {
  const src = path.join(SKILLS_DIR, skill);
  const dest = path.join(baseDir, TARGETS[target].dir, skill);
  fs.mkdirSync(dest, { recursive: true });
  fs.copyFileSync(path.join(src, "SKILL.md"), path.join(dest, "SKILL.md"));
  for (const dir of SUPPORT_DIRS) {
    const from = path.join(src, dir);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(dest, dir), { recursive: true, force: true });
  }
  return dest;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  usage();
  process.exit(0);
}
const available = listSkills();
if (!opts.skill) {
  usage();
  process.exit(1);
}
if (!available.includes(opts.skill)) {
  console.error("Unknown skill: " + opts.skill);
  console.error("Available skills: " + (available.join(", ") || "(none)"));
  process.exit(1);
}
const baseDir = process.cwd();
const targets = pickTargets(opts.targets, baseDir);
for (const target of targets) {
  const dest = install(opts.skill, target, baseDir);
  const rel = path.relative(baseDir, dest) || ".";
  console.log("Installed " + opts.skill + " for " + target + ": " + rel);
}
`;
}
