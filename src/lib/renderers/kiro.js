import { createRenderer } from "@/lib/renderers/base";

/** Destination path for an Amazon Kiro artifact.
 *  Conventions: skills follow the Agent Skills standard at
 *  .kiro/skills/<n>/SKILL.md, custom agents at .kiro/agents/<n>.md, reusable
 *  prompts at .kiro/prompts/<n>.md, steering at .kiro/steering/<n>.md,
 *  AGENTS.md for project memory, .kiro/settings/mcp.json for MCP servers.
 *  Docs: https://kiro.dev/docs/skills */
function pathFor(type, slug) {
  switch (type) {
    case "skill":
      return `.kiro/skills/${slug}/SKILL.md`;
    case "agent":
    case "subagent":
      return `.kiro/agents/${slug}.md`;
    case "command":
      return `.kiro/prompts/${slug}.md`;
    case "memory":
      return slug === "agents" || slug === "memory" || slug === "kiro"
        ? "AGENTS.md"
        : `.kiro/steering/${slug}.md`;
    case "mcp":
      return ".kiro/settings/mcp.json";
    case "config_snippet":
      return ".kiro/settings/cli.json";
    default:
      return `.kiro/${slug}.md`;
  }
}

export const kiroRenderer = createRenderer({ target: "kiro", pathFor });
