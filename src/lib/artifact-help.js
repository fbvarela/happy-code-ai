import { isSkillPackage, usesAgentSkills } from "@/lib/targets";
import { applySkillDraftFields, normalizeSkillFiles, skippedSkillFolders } from "@/lib/skill-structure";

// Per-type "¿Cómo se usa?" help shown inline in the editor. The destination
// path and format are derived live from the selected target's renderer (so
// they stay correct as targets grow); only the target-neutral prose lives here.

export const TYPE_HELP = {
  agent: {
    what: "La personalidad e instrucciones principales con las que hablas.",
    usage: "Al arrancar el CLI en el repo aparece como opción; lo eliges con el selector de agente. (En Cursor se traduce a una regla.)",
  },
  subagent: {
    what: "Como un agente, pero pensado para que otro agente le delegue una tarea acotada.",
    usage: "Un agente principal lo invoca según su description, o lo llamas tú con @<slug>. Mantén la description muy concreta.",
  },
  skill: {
    what: "Una capacidad reutilizable (procedimiento, checklist, formato) que el CLI carga solo cuando hace falta.",
    usage: "Se publica en el repo ai-skills, en skills/<slug>/, y se instala con npx github:<owner>/ai-skills <slug> (o con --target claude). Se activa por su description (carga progresiva). Los «Archivos adicionales» caen en la misma carpeta y los referencia el archivo principal por ruta relativa.",
  },
  command: {
    what: "Un slash command reutilizable: un prompt con nombre que lanzas escribiendo /<slug> en el chat.",
    usage: "El CLI lo ofrece como /<slug>. El cuerpo es el prompt que se envía; usa $ARGUMENTS para inyectar lo que escribas tras el comando. (En Gemini el formato es TOML.)",
  },
  memory: {
    what: "Contexto persistente que el CLI lee siempre: convenciones, comandos de build, reglas de estilo.",
    usage: "El archivo de memoria raíz (AGENTS.md / CLAUDE.md / GEMINI.md según el CLI) se inyecta automáticamente. Con otros nombres creas memorias con tema propio.",
  },
  mcp: {
    what: "Configuración de un servidor MCP: conecta herramientas externas (Postgres, GitHub…) al agente.",
    usage: "El CLI arranca el servidor declarado en command y expone sus herramientas. Rellena command y las variables de entorno.",
  },
  config_snippet: {
    what: "Un fragmento suelto de configuración del CLI (ajustes, permisos, atajos).",
    usage: "El CLI lee su config del directorio correspondiente. Útil para compartir trozos de configuración con el equipo vía el repo.",
  },
};

// Agent Skills require a description (1-1024 chars). Targets that use this
// format reject a skill that breaks the rule, so the editor warning and the
// publish gate share the check.
export const SKILL_DESCRIPTION_MAX = 1024;

/** Returns "missing", "too_long" or null for a skill description value. */
export function skillDescriptionIssue(description) {
  if (typeof description !== "string" || !description.trim()) return "missing";
  return description.length > SKILL_DESCRIPTION_MAX ? "too_long" : null;
}

/** Return frontmatter with a valid skill description: keep a usable one,
 *  otherwise derive it from the request prompt, then cut to the max length. */
export function ensureSkillDescription(frontmatter, { prompt = "", name = "" } = {}) {
  const fm = frontmatter && typeof frontmatter === "object" ? frontmatter : {};
  const given = typeof fm.description === "string" ? fm.description.trim() : "";
  const seed = String(prompt || "").replace(/\s+/g, " ").trim();
  const description = (given || seed || `Reusable skill${name ? `: ${name}` : ""}`)
    .slice(0, SKILL_DESCRIPTION_MAX)
    .trim();
  return { ...fm, description };
}

/** Apply the skill draft rules from docs/skill-structure.md to a generated
 *  draft: Agent Skills targets get header fields from the request/body and
 *  support files under the allowed folders; other skills keep one file.
 *  Returns { frontmatter, body_template, files }. */
export function finalizeSkillDraft({ frontmatter, body_template, files, prompt, name, target }) {
  if (usesAgentSkills(target)) {
    const applied = applySkillDraftFields({ frontmatter, body: body_template, prompt });
    const kept = normalizeSkillFiles(files);
    return {
      frontmatter: ensureSkillDescription(applied.frontmatter, { prompt, name }),
      body_template: applied.body_template,
      files: kept,
      folder_notices: skippedSkillFolders(kept),
    };
  }
  return {
    frontmatter: ensureSkillDescription(frontmatter, { prompt, name }),
    body_template,
    files: [],
    folder_notices: [],
  };
}

/** Publish gate: a message when the Agent Skills format would reject this
 *  skill artifact, else null. Targets without that format are not checked. */
export function skillPublishError(artifact) {
  if (!usesAgentSkills(artifact.target) || artifact.type !== "skill") return null;
  const description = artifact.frontmatter?.description;
  const issue = skillDescriptionIssue(description);
  if (!issue) return null;
  return issue === "missing"
    ? "This skill has no description. Agent Skills requires one (1-1024 characters)."
    : `This skill description has ${description.length} characters. Agent Skills allows up to ${SKILL_DESCRIPTION_MAX}.`;
}

// Skills live in the <owner>/ai-skills repo, under skills/<slug>/.
const SKILLS_REPO = "ai-skills";

/** Publish/test target repo. A skill package always goes to the user's
 *  ai-skills repo. Other artifacts use the requested repo. */
export function resolvePublishRepo(artifact, requestedRepo, githubLogin) {
  if (isSkillPackage(artifact)) {
    return githubLogin ? `${githubLogin}/${SKILLS_REPO}` : "";
  }
  return String(requestedRepo || "").trim();
}

// Publish/test guard: a skill lives in skills/<slug>/ inside the shared
// ai-skills package, so a custom path on SKILL.md alone would split it.
// Returns an error message when the request sets a path for a skill package.
export function skillPathOverrideError(artifact, path) {
  if (!path || !isSkillPackage(artifact)) return null;
  return "A skill is stored in ai-skills at skills/<slug>/. Do not set a custom path.";
}

// Human label for a file format, keyed by extension of the rendered path.
export const FORMAT_BY_EXT = {
  md: "Markdown + frontmatter YAML",
  mdc: "Cursor MDC (frontmatter + markdown)",
  json: "JSON",
  toml: "TOML",
};
