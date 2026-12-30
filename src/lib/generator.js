import { createAnthropic } from "@ai-sdk/anthropic";
import { generateObject } from "ai";
import { z } from "zod";
import { ARTIFACT_TYPES, TYPE_LABELS } from "@/lib/artifact-types";
import { isAgnesConfigured, getAgnesModel } from "@/lib/agnes";
import { isCohereConfigured, getCohereModel } from "@/lib/cohere";
import { autoQuality, autoSpecQuality, PROMPT_LIKE_TYPES, SPEC_LIKE_TYPES } from "@/lib/quality";
import { mergeSystemPrompt } from "@/lib/prompt-merge";
import { getRepoMemoryContext } from "@/lib/repo-context";
import { finalizeSkillDraft } from "@/lib/artifact-help";
import { SKILL_SUPPORT_DIRS, SKILL_SUPPORT_DIR_GUIDE, SKILL_SUPPORT_FILES_MAX } from "@/lib/skill-structure";

// How to fix each failed auto check, phrased for the model in the retry turn.
const CHECK_FIXES = {
  role: "the body does not open with a role — make the FIRST sentence a role definition ('You are …')",
  xml: "no XML tags — wrap each distinct section (instructions, context, output format) in <tag>…</tag>",
  negative: "no negative instruction — add at least one explicit 'do not …' guard against a common failure mode",
  example: "no concrete example — include a small fenced ``` example for any non-trivial output format",
  fallback:
    "the unknown case is unhandled — add an explicit instruction for insufficient context ('do not guess; say you don't know')",
  variables: "no {{variable}} holes — move user-tweakable values into {{variable}} holes declared in \"variables\"",
};

// How to fix each failed OpenSpec auto check, phrased for the model in the retry turn.
const SPEC_CHECK_FIXES = {
  purpose: "no Purpose section — add a '## Purpose' heading with one paragraph: what the feature manages and why it exists",
  requirements: "no Requirements section — add a '## Requirements' heading with '### Requirement: <name>' blocks",
  shall_count:
    "too few SHALL assertions — every requirement must state ONE obligation as 'The system SHALL …' / 'DEBE' (at least 3 in total)",
  scenarios:
    "no scenarios — add a '#### Scenario: <name>' block under each requirement with '- GIVEN …' / '- WHEN …' / '- THEN …' lines",
  gherkin: "scenarios are not Gherkin — each scenario must use GIVEN / WHEN / THEN (or DADO / CUANDO / ENTONCES) bullet lines",
};

/** Build the cloud-generator provider chain by available keys, in priority
 *  order: Anthropic (best) first, then Agnes 2.0 (fast + cheap), then Cohere
 *  (free trial tier). generateArtifact walks the chain: if the active provider
 *  errors (rate limit, outage, unusable response), it falls back to the next. */
function providerChain() {
  const chain = [];
  if (process.env.ANTHROPIC_API_KEY) {
    const anthropic = createAnthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    chain.push({
      name: "anthropic",
      model: anthropic(process.env.GENERATOR_MODEL || "claude-opus-4-8"),
      cache: true, // prompt-cache the system prefix
      strict: false, // accepts the loose schema
    });
  }
  if (isAgnesConfigured()) {
    chain.push({
      name: "agnes",
      model: getAgnesModel(),
      cache: false,
      strict: false, // gateway ignores strict JSON-schema validation
    });
  }
  if (isCohereConfigured()) {
    chain.push({
      name: "cohere",
      model: getCohereModel(),
      cache: false,
      strict: true, // response_format json_schema rejects free-form objects
    });
  }
  return chain;
}

// Frontmatter is model-authored free YAML metadata — accept anything and let
// the renderer's yamlValue() serialize it. (Agnes has produced scalar values,
// scalar arrays and even object arrays here, so no strict shape is safe.)
//
// Variable label/default may also come back as scalars, lists or objects —
// coerce to string so Handlebars rendering keeps working.
function coerceVarValue(v) {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v))
    return v.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const varValue = z.unknown().transform(coerceVarValue);

// Optional support files for a skill draft (shared by both schemas).
const skillFilesSchema = z
  .array(
    z.object({
      path: z.string().describe("relative path under a support folder"),
      body_template: z.string().describe("file content; Handlebars template"),
    }),
  )
  .describe("optional support files for a skill")
  .default([]);

// Schema the model must fill. Kept tight so the response stays short (token-cheap).
// Agnes is loose with field shapes, so everything it can omit or mistype is
// optional/loose here and normalized in fillDefaults / transforms.
const genSchema = z.object({
  name: z.string().describe("short kebab-case slug for the artifact").default(""),
  type: z.enum(ARTIFACT_TYPES).optional(),
  target: z.string().default("opencode"),
  frontmatter: z.record(z.unknown()).default({}),
  body_template: z
    .string()
    .describe("Handlebars template; put reusable values in {{variableName}} holes"),
  variables: z
    .array(
      z.object({
        name: z.union([z.string(), z.number()]).transform(String),
        label: varValue,
        default: varValue,
        required: z.boolean().optional().default(false),
      }),
    )
    .default([]),
  files: skillFilesSchema,
  tags: z.array(z.string()).default([]),
});

// Strict structured-output validators (Cohere so far) reject the loose schema:
// a `z.record` produces a bare {"type": "object"} with no properties, which
// Cohere's response_format validation forbids — "object type must specify
// properties". This variant keeps the same field names but declares every
// object's shape; free-form frontmatter becomes name/value pairs, normalized
// back to an object in fillDefaults so renderers never see the difference.
const genSchemaStrict = z.object({
  name: z.string().describe("short kebab-case slug for the artifact").default(""),
  type: z.enum(ARTIFACT_TYPES).optional(),
  target: z.string().default("opencode"),
  frontmatter: z
    .array(
      z.object({
        name: z.string().describe("frontmatter metadata key, e.g. description, model, tools"),
        value: z.string().describe("frontmatter metadata value for that key"),
      }),
    )
    .describe("YAML frontmatter metadata as name/value pairs")
    .default([]),
  body_template: z
    .string()
    .describe("Handlebars template; put reusable values in {{variableName}} holes"),
  variables: z
    .array(
      z.object({
        name: z.string().describe("{{variable}} hole used in body_template"),
        label: z.string().optional().describe("human label shown in the editor").default(""),
        default: z.string().optional().describe("default value of the hole").default(""),
        required: z.boolean().optional().default(false),
      }),
    )
    .default([]),
  files: skillFilesSchema,
  tags: z.array(z.string()).default([]),
});

export function isConfigured() {
  return !!(
    process.env.ANTHROPIC_API_KEY ||
    isAgnesConfigured() ||
    isCohereConfigured()
  );
}

function systemPrompt(target) {
  // Stable prefix — eligible for prompt caching, so repeat generations are cheap.
  return [
    `You generate configuration artifacts for the "${target}" AI coding CLI.`,
    `Artifact types: ${ARTIFACT_TYPES.map((t) => `${t} (${TYPE_LABELS[t]})`).join(", ")}.`,
    `Rules:`,
    `- Produce the SMALLEST useful artifact. Do not pad.`,
    `- The body MUST be a Handlebars template. Anything the user will tweak per-use`,
    `  (descriptions, tool lists, keys, paths, framework names) goes in a {{variable}}`,
    `  hole, and every hole MUST be declared in "variables" with a sensible default.`,
    `- For "mcp" type, body is JSON for a server entry. For "memory" type, body is`,
    `  markdown. For "agent"/"subagent"/"skill", body is markdown instructions and`,
    `  "frontmatter" carries metadata (model, tools, description).`,
    `- For "skill", the frontmatter MUST include a description of 1-1024` +
    `  characters: what the skill does and when to use it.` +
    `  Follow docs/skill-structure.md: the body is SKILL.md with short main` +
    `  instructions. Add support files only when the skill needs them, in` +
    `  "files" as {path, body_template}, under` +
    `  ${SKILL_SUPPORT_DIRS.map((d) => `${d}/ (${SKILL_SUPPORT_DIR_GUIDE[d]})`).join("; ")}` +
    ` (max ${SKILL_SUPPORT_FILES_MAX}); reference each file from the body by its` +
    `  relative path. Leave out any folder the skill does not need.` +
    `  If the request names skill header fields (for example` +
    `  "disable-model-invocation: true"), put them in "frontmatter"; do not` +
    `  invent other header fields.`,
    `Quality gate — every generated body is machine-checked against a checklist.`,
    `For markdown-instruction bodies ("agent", "subagent", "skill", "command") it MUST:`,
    `- open with a role definition in the first sentence ("You are …"),`,
    `- use XML tags to separate sections (e.g. <instructions>, <output_format>),`,
    `- include at least one explicit negative instruction ("do not …"),`,
    `- include a concrete fenced example for any non-trivial output format,`,
    `- explicitly handle the insufficient-context case ("do not guess; say you don't know"),`,
    `- put variable content in {{variable}} holes, never hardcoded.`,
    `- For "openspec" type the body MUST be an OpenSpec document:
  a "# {{feature}} Specification" title line, then "## Purpose" with ONE paragraph
  (what the feature manages and why it exists, no implementation details),
  then "## Requirements" with at least 3 "### Requirement: <name>" blocks.
  Each requirement states exactly ONE measurable obligation as
  "The system SHALL …" (or MUST / DEBE). No vague qualifiers
  (should, could, fast, simple, robust…), no technology names.
  Each requirement is followed by a "#### Scenario: <name>" block with
  exactly three bullet lines: "- GIVEN <initial state>", "- WHEN <one action>",
  "- THEN <one observable result>".`,
    `- Respond ONLY with the structured object.`,
  ].join("\n");
}

/** Generate an artifact draft from a natural-language description.
 *  Prompt-like bodies must pass the auto quality checks; if the first draft
 *  fails, one corrective retry is attempted and the better draft is kept.
 *  Returns the draft object (NOT persisted) plus a quality report. */
export async function generateArtifact({ prompt, type, target = "opencode", systemPromptOverride, githubRepo, octokit, withRepoContext = true, repoContextBranch = "" }) {
  const providers = providerChain();
  if (providers.length === 0) throw new Error("No generator provider configured");
  let providerIndex = 0;
  let provider = providers[0];

  // Build the system prompt. Client-supplied overrides are APPENDED after the
  // base rules (never replace them), so the quality gate and structured-output
  // requirement can't be disabled by localStorage state or an accidental paste.
  let systemContent = mergeSystemPrompt(systemPrompt(target), systemPromptOverride);
  // Status of the repo-context fetch, surfaced to the UI in the API response.
  let repoContext = { status: "skipped", branch: null };
  if (githubRepo) {
    // Fetch the repo's memory docs (AGENTS.md, CLAUDE.md, …) so the draft is
    // grounded in real project context, not just the repo name. Best-effort:
    // if the fetch fails we still name the repo, but tell the model it has
    // no docs so it doesn't invent them.
    let repoDigest = null;
    if (octokit && withRepoContext) {
      const ctx = await getRepoMemoryContext(githubRepo, octokit, repoContextBranch);
      repoDigest = ctx.digest;
      repoContext = { status: ctx.status, branch: ctx.branch };
    }
    systemContent += `\n--- Repo context ---` +
      ` The artifact is for the GitHub repository \`${githubRepo}\`.`;
    if (repoDigest) {
      systemContent +=
        ` Below are the repo's own memory/convention files. Ground the artifact` +
        ` in them: mirror the project's language, frameworks, paths and` +
        ` conventions, and put repo-specific values in {{variable}} holes so` +
        ` the artifact stays reusable. Do not invent files or rules that are` +
        ` not in this context.\n\n${repoDigest}\n`;
    } else {
      systemContent +=
        ` Its memory/convention files are NOT available right now — do not` +
        ` hallucinate repo-specific file paths or rules. Keep the artifact` +
        ` focused and reusable via Handlebars variables.`;
    }
    systemContent += `\n--- End repo context ---`;
  }

  const systemMessage = {
    role: "system",
    content: systemContent
  };

  const userMessage = {
    role: "user",
    content:
      (type ? `Create a ${type} artifact for ${target}.\n` : "") + `Description: ${prompt}`,
  };

  async function genOnce(extraMessages = []) {
    // Prompt caching is Anthropic-only; decide per call so a fallback to
    // another provider drops the cache option automatically.
    const systemMessageWithCache = provider.cache
      ? { ...systemMessage, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } }
      : systemMessage;
    return generateObject({
      model: provider.model,
      schema: provider.strict ? genSchemaStrict : genSchema,
      messages: [systemMessageWithCache, userMessage, ...extraMessages],
      // Safety net: the model sometimes wraps the JSON in markdown fences or
      // prose. Extract the outermost {...} block locally — deterministic and
      // cheaper than asking the model to repair its own output.
      experimental_repairText: async ({ text }) => {
        const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
        const raw = fenced ? fenced[1] : text;
        const start = raw.indexOf("{");
        const end = raw.lastIndexOf("}");
        const extracted = start >= 0 && end > start ? raw.slice(start, end + 1) : text;
        if (extracted !== text) console.warn("generate: extracted JSON from fenced/prose response");
        return extracted;
      },
    });
  }

  function qualityOf(draft) {
    if (SPEC_LIKE_TYPES.includes(draft.type)) return autoSpecQuality(draft.body_template);
    if (!PROMPT_LIKE_TYPES.includes(draft.type)) return null;
    return autoQuality(draft.body_template);
  }

  // Fill in what the model may have omitted: type (pinned > inferred > default)
  // and a kebab-case name derived from the prompt. Also migrate variables the
  // model sometimes nests inside frontmatter back to the top level.
  function fillDefaults(object) {
    // Strict providers return frontmatter as name/value pairs (see
    // genSchemaStrict) — fold them back into the plain object the renderer
    // expects. "name"/"key" both accepted; anything else is one-of entries.
    if (Array.isArray(object.frontmatter)) {
      const fm = {};
      for (const entry of object.frontmatter) {
        if (!entry || typeof entry !== "object") continue;
        const key = entry.name ?? entry.key;
        if (key !== undefined && key !== null) {
          fm[String(key)] = coerceVarValue(entry.value);
        } else {
          // Odd entry without a name: stringify it under a synthetic key.
          fm[`extra_${Object.keys(fm).length + 1}`] = JSON.stringify(entry);
        }
      }
      object.frontmatter = fm;
    }
    const fmVars = object.frontmatter?.variables;
    if (!object.variables.length && Array.isArray(fmVars)) {
      const migrated = fmVars
        .filter((v) => v && typeof v === "object" && (typeof v.name === "string" || typeof v.name === "number"))
        .map((v) => ({
          name: String(v.name),
          label: coerceVarValue(v.label),
          default: coerceVarValue(v.default),
          required: !!v.required,
        }));
      if (migrated.length) object.variables = migrated;
      delete object.frontmatter.variables;
    }
    if (!object.type) {
      object.type =
        type ||
        (/\bspec\b|openspec/i.test(prompt)
          ? "openspec"
          : /\bconfig\b|settings\.json/i.test(prompt)
            ? "config_snippet"
            : "skill");
    }
    if (!object.name.trim()) {
      object.name =
        prompt
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .split("-")
          .slice(0, 4)
          .join("-") || "generated-artifact";
    }
    if (object.type === "skill") {
      Object.assign(object, finalizeSkillDraft({ ...object, prompt, target }));
    } else {
      object.files = [];
    }
    object.target = target;
  }

  // A provider error (rate limit, outage, unusable output) should not kill the
  // request when another key is configured — advance down the chain and retry.
  async function genWithFallback(extraMessages = []) {
    for (;;) {
      try {
        return await genOnce(extraMessages);
      } catch (err) {
        if (providerIndex + 1 >= providers.length) throw err;
        const failedName = providers[providerIndex].name;
        providerIndex += 1;
        provider = providers[providerIndex];
        console.warn(
          `generate: ${failedName} failed${err?.message ? ` (${String(err.message).slice(0, 140)})` : ""},` +
            ` falling back to ${provider.name}`,
        );
      }
    }
  }

  const first = await genWithFallback();
  fillDefaults(first.object);

  let best = first;
  let quality = qualityOf(best.object);
  let attempts = 1;

  if (quality && quality.failed.length > 0) {
    attempts = 2;
    try {
      const retry = await genWithFallback([
        { role: "assistant", content: JSON.stringify(best.object) },
        {
          role: "user",
          content:
            `Your draft failed these machine-checked quality rules:\n` +
            quality.failed.map((k) => `- ${CHECK_FIXES[k] || SPEC_CHECK_FIXES[k]}`).join("\n") +
            `\nRegenerate the FULL artifact fixing every point above. Keep everything` +
            ` else (type, variables, overall structure) intact.`,
        },
      ]);
      if (type) retry.object.type = type;
      fillDefaults(retry.object);

      const retryQuality = qualityOf(retry.object);
      // Keep whichever draft scores better on the auto checks.
      if (!retryQuality || retryQuality.failed.length < quality.failed.length) {
        best = retry;
        quality = retryQuality;
      }
      // Aggregate token usage across both attempts.
      best.usage = {
        promptTokens:
          (first.usage?.promptTokens || 0) + (retry.usage?.promptTokens || 0),
        completionTokens:
          (first.usage?.completionTokens || 0) + (retry.usage?.completionTokens || 0),
        totalTokens: (first.usage?.totalTokens || 0) + (retry.usage?.totalTokens || 0),
      };
    } catch (err) {
      // Retry failed (rate limit, schema error, …) — keep the first draft.
      console.warn("generate quality retry failed:", err);
    }
  }

  const report = quality
    ? { applicable: true, score: `${quality.passed}/${quality.total}`, failed: quality.failed, attempts }
    : { applicable: false, score: null, failed: [], attempts };

  const { object: draft, usage } = best;
  return { draft, usage, provider: provider.name, quality: report, repoContext };
}
