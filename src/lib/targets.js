// Pure metadata about supported target CLIs — safe to import from server AND
// client (no DB / renderer import here). Keep in sync with the renderer
// registry in src/lib/renderers/index.js.

export const TARGETS = ["opencode", "claude", "cursor", "gemini", "junie", "kiro"];

// Targets whose `skill` artifacts use the Agent Skills format: a SKILL.md
// folder with a required name and description. Cursor maps skills to rules
// and Gemini to context files, so the description rule does not apply there.
export const AGENT_SKILLS_TARGETS = ["opencode", "claude", "junie", "kiro"];

export const usesAgentSkills = (target) => AGENT_SKILLS_TARGETS.includes(target);

// True when the artifact renders as a multi-file npm package under skills/<slug>/.
// The package files share one folder, so a custom publish path would split them.
export const isSkillPackage = (artifact) =>
  artifact?.type === "skill" && usesAgentSkills(artifact.target);

export const TARGET_LABELS = {
  opencode: "OpenCode",
  claude: "Claude Code",
  cursor: "Cursor",
  gemini: "Gemini CLI",
  junie: "JetBrains Junie",
  kiro: "Amazon Kiro",
};
