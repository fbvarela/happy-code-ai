// Rules for the skill artifact format (see docs/skill-structure.md).
// Pure module: safe to import from server and client (no DB, no aliases).

// Folders that hold a skill's optional support files.
export const SKILL_SUPPORT_DIRS = ["resources", "references", "assets", "scripts"];

// What each support folder is for. Used in prompts and docs.
export const SKILL_SUPPORT_DIR_GUIDE = {
  resources: "operational files the agent uses during the task: schema, glossary, code map, KPI rules",
  references: "longer background documents the agent may consult: SOPs, policies, manuals, research, compliance docs",
  assets: "static files used in output creation: templates, images, brand files, sample layouts",
  scripts: "executable task logic: Python, JavaScript, Bash scripts",
};

/** Folders that a skill does not use. A missing folder is allowed, but the
 *  draft reports it so the user knows it was a choice, not an omission.
 *  Returns folder names, e.g. ["scripts"]. */
export function skippedSkillFolders(files) {
  const used = new Set(
    (Array.isArray(files) ? files : []).map((f) => String(f?.path || "").split("/")[0]),
  );
  return SKILL_SUPPORT_DIRS.filter((dir) => !used.has(dir));
}

// Generated drafts add at most this many support files.
export const SKILL_SUPPORT_FILES_MAX = 5;

// Frontmatter header fields that the draft parser recognizes. A narrow
// allowlist stops ordinary prose with colons from becoming metadata.
export const SKILL_HEADER_FIELDS = [
  "name",
  "description",
  "disable-model-invocation",
  "user-invocable",
  "allowed-tools",
  "model",
  "context",
  "agent",
  "argument-hint",
  "license",
  "compatibility",
  "metadata",
];

const HEADER_LINE = /^([a-z][a-z0-9-]*)\s*:\s*(.*)$/;

function unquote(text) {
  const t = text.trim();
  if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

/** Coerce a header value written as text: booleans, [list] syntax, quotes. */
export function coerceHeaderValue(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === "true";
  if (text.startsWith("[") && text.endsWith("]")) {
    const inner = text.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((x) => unquote(x)).filter(Boolean);
  }
  return unquote(text);
}

function parseHeaderLine(line) {
  const text = String(line).trim().replace(/^[-*]\s+/, "");
  const m = HEADER_LINE.exec(text);
  if (!m || !SKILL_HEADER_FIELDS.includes(m[1])) return null;
  return { key: m[1], value: coerceHeaderValue(m[2]) };
}

/** Header fields that the request describes: line form, or inline boolean
 *  form such as "disable-model-invocation: true" inside a sentence. */
export function extractPromptHeaderFields(prompt) {
  const text = String(prompt || "");
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    const f = parseHeaderLine(line);
    if (f) fields[f.key] = f.value;
  }
  const inline = /\b(disable-model-invocation|user-invocable)\s*:\s*(true|false)\b/gi;
  let m;
  while ((m = inline.exec(text))) {
    fields[m[1].toLowerCase()] = m[2].toLowerCase() === "true";
  }
  return fields;
}

/** Move standalone header-field lines from the top of a draft body into
 *  `fields`. Also accepts a leading YAML block (--- ... ---) that holds only
 *  known header fields. Returns { body, fields }; body is unchanged when no
 *  field is found. */
export function extractDraftHeaderFields(body) {
  const original = String(body || "");
  const lines = original.split(/\r?\n/);
  const fields = {};
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start++;

  // Leading YAML block made only of known header fields.
  if (lines[start]?.trim() === "---") {
    let end = start + 1;
    while (end < lines.length && lines[end].trim() !== "---") end++;
    if (end < lines.length) {
      const block = {};
      let ok = true;
      for (let j = start + 1; j < end; j++) {
        if (!lines[j].trim()) continue;
        const f = parseHeaderLine(lines[j]);
        if (!f) {
          ok = false;
          break;
        }
        block[f.key] = f.value;
      }
      if (ok && Object.keys(block).length) {
        Object.assign(fields, block);
        start = end + 1;
      }
    }
  }

  // Standalone header lines at the top of the body (blank lines allowed).
  let contentStart = start;
  for (;;) {
    let k = contentStart;
    while (k < lines.length && !lines[k].trim()) k++;
    if (k >= lines.length) {
      contentStart = lines.length;
      break;
    }
    const f = parseHeaderLine(lines[k]);
    if (!f) {
      contentStart = k;
      break;
    }
    fields[f.key] = f.value;
    contentStart = k + 1;
  }

  if (!Object.keys(fields).length) return { body: original, fields };
  return { body: lines.slice(contentStart).join("\n"), fields };
}

/** Merge header fields described in the draft into skill frontmatter.
 *  Precedence: prompt > body header lines > model frontmatter.
 *  Returns { frontmatter, body_template }. */
export function applySkillDraftFields({ frontmatter, body, prompt } = {}) {
  const base = frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
  const { body: body_template, fields: bodyFields } = extractDraftHeaderFields(body);
  const promptFields = extractPromptHeaderFields(prompt);
  return {
    frontmatter: { ...base, ...bodyFields, ...promptFields },
    body_template,
  };
}

/** Keep only skill support files under the allowed folders, with unique
 *  relative paths, at most SKILL_SUPPORT_FILES_MAX. */
export function normalizeSkillFiles(files) {
  if (!Array.isArray(files)) return [];
  const seen = new Set();
  const out = [];
  for (const f of files) {
    if (!f || typeof f !== "object") continue;
    const path = String(f.path || "")
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/^\/+/, "");
    if (!path) continue;
    const parts = path.split("/");
    if (parts.length < 2) continue;
    if (!SKILL_SUPPORT_DIRS.includes(parts[0])) continue;
    if (parts.some((seg) => !seg || seg === "." || seg === "..")) continue;
    if (seen.has(path)) continue;
    const content =
      typeof f.body_template === "string"
        ? f.body_template
        : typeof f.content === "string"
          ? f.content
          : "";
    seen.add(path);
    out.push({ path, body_template: content });
    if (out.length >= SKILL_SUPPORT_FILES_MAX) break;
  }
  return out;
}
