import { renderTemplate } from "@/lib/render";
import { safeRepoPath } from "@/lib/safe-path";
import { isSkillPackage } from "@/lib/targets";
import { buildSkillPackageFiles } from "@/lib/skill-package";

// Repo folder for skill npm packages. Each skill is its own package folder:
// skills/<slug>/ with package.json, bin/install.js, SKILL.md and support files.
export const SKILL_PACKAGE_DIR = "skills";

// Types that are emitted as Markdown (YAML frontmatter + body). mcp/config are
// raw JSON; a target may override (e.g. Gemini commands are raw TOML).
export const DEFAULT_MARKDOWN_TYPES = ["agent", "subagent", "skill", "command", "memory"];

export function slugify(name) {
  // Agent Skills names are 1-64 chars: lowercase letters, numbers and single
  // hyphens, with no hyphen at either end. Paths and frontmatter share this,
  // so a skill folder and its `name` always match.
  const slug = String(name || "artifact")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 64)
    .replace(/-$/, "");
  return slug || "artifact";
}

function yamlValue(v) {
  if (Array.isArray(v)) return `[${v.map((x) => JSON.stringify(x)).join(", ")}]`;
  if (typeof v === "string") return /[:#\n]/.test(v) ? JSON.stringify(v) : v;
  return String(v);
}

function frontmatterBlock(frontmatter) {
  const entries = Object.entries(frontmatter || {});
  if (!entries.length) return "";
  return `---\n${entries.map(([k, v]) => `${k}: ${yamlValue(v)}`).join("\n")}\n---\n\n`;
}

function dirOf(p) {
  const i = p.lastIndexOf("/");
  return i === -1 ? "" : p.slice(0, i);
}

/** Build a renderer for one target CLI. `pathFor(type, slug)` returns the
 *  destination path; everything else (frontmatter, extra files) is shared.
 *  Agent Skills targets write skills as an npm package in skills/<slug>/, so
 *  there the frontmatter `name` must equal the package folder slug.
 *  render(artifact, values) -> { files: [{path, content}], path, content } */
export function createRenderer({ target, pathFor, markdownTypes = DEFAULT_MARKDOWN_TYPES }) {
  const mdSet = new Set(markdownTypes);
  return {
    target,
    render(artifact, values = {}) {
      const body = renderTemplate(artifact.body_template, artifact.variables, values);
      // openspec artifacts use a fixed path and emit raw body (format is self-contained)
      const isOpenSpec = artifact.type === "openspec";
      const skillPackage = isSkillPackage({ type: artifact.type, target });
      const frontmatter = skillPackage
        ? { ...artifact.frontmatter, name: slugify(artifact.name) }
        : artifact.frontmatter;
      const content = isOpenSpec
        ? body
        : mdSet.has(artifact.type)
          ? frontmatterBlock(frontmatter) + body
          : body;
      const slug = slugify(artifact.name);
      const primaryPath = isOpenSpec
        ? `openspec/specs/${slug}.md`
        : skillPackage
          ? `${SKILL_PACKAGE_DIR}/${slug}/SKILL.md`
          : pathFor(artifact.type, slug);

      const files = [{ path: primaryPath, content }];
      const baseDir = dirOf(primaryPath);
      const support = [];
      const supportDirs = new Set();
      for (const f of artifact.files || []) {
        if (!f || !f.path) continue;
        // Paths come from the artifact record (user-authored) — sanitize so a
        // stored traversal can never escape the artifact directory.
        const rel = safeRepoPath(f.path);
        if (!rel) continue;
        const full = baseDir ? `${baseDir}/${rel}` : rel;
        support.push({ path: full, content: renderTemplate(f.body_template, artifact.variables, values) });
        supportDirs.add(rel.split("/")[0]);
      }
      if (skillPackage) {
        const pkgFiles = buildSkillPackageFiles({ slug, description: frontmatter?.description, dirs: [...supportDirs] });
        for (const f of pkgFiles) {
          files.push({ path: `${baseDir}/${f.path}`, content: f.content });
        }
      }
      files.push(...support);

      return { files, path: primaryPath, content };
    },
  };
}
