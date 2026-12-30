# Skill structure

A skill is a reusable procedure the CLI loads on demand. Each skill lives in
its own folder. The folder has one required file, `SKILL.md`, and four
optional support folders.

This document is the reference for the skill format in Happy Code. It applies
to targets that use the Agent Skills format: **OpenCode**, **Claude Code**,
**JetBrains Junie** and **Amazon Kiro**.

## Folder layout

```
api-design/
├── SKILL.md                     # Main instructions (required)
├── resources/                   # Operational files the agent uses during the task
│   ├── schema.json
│   ├── glossary.md
│   ├── code-map.md
│   └── kpi-rules.md
├── references/                  # Longer background documents the agent may consult
│   ├── rest-conventions.md
│   ├── graphql-patterns.md
│   └── compliance-policy.md
├── assets/                      # Static files used in output creation
│   ├── endpoint.ts.template
│   ├── error-handler.ts.template
│   ├── logo.svg
│   └── openapi-base.json
└── scripts/                     # Executable task logic
    ├── generate-openapi.py
    └── validate-schema.sh
```

## ai-skills package

For the Agent Skills targets (OpenCode, Claude Code, JetBrains Junie, Amazon
Kiro), the renderer publishes the skill into the repo `ai-skills` (under the
publisher's GitHub account), in the folder `skills/<slug>/`. The repo root is
one npm package shared by all skills:

| Path | Purpose |
|------|---------|
| `package.json` | Package `ai-skills`, `bin` entry `ai-skills` |
| `bin/install.js` | Installer that copies one skill into the CLI folder |
| `skills/<slug>/SKILL.md` | Main instructions (required) |
| `skills/<slug>/<support folders>` | `resources/`, `references/`, `assets/`, `scripts/` when needed |

The skill is not written to `.opencode/`, `.claude/`, `.junie/` or `.kiro/`
until the user installs it from the repo:

```bash
npx github:<owner>/ai-skills <slug>                     # detect the CLI folder
npx github:<owner>/ai-skills <slug> --target claude     # one CLI or all
npx github:<owner>/ai-skills <slug> --target all
```

If `--target` is omitted, the installer uses each CLI that already has a
config folder in the project (`.opencode/`, `.claude/`, `.junie/`, `.kiro/`).
If none exists, it uses `opencode`. The installer copies `SKILL.md` and the
support folders to these paths:

| Target | Install path |
|--------|--------------|
| OpenCode | `.opencode/skill/<slug>/SKILL.md` |
| Claude Code | `.claude/skills/<slug>/SKILL.md` |
| JetBrains Junie | `.junie/skills/<slug>/SKILL.md` |
| Amazon Kiro | `.kiro/skills/<slug>/SKILL.md` |

`<slug>` is the lowercase, hyphenated artifact name. Agent Skills requires the
frontmatter `name` to match the folder name, so the renderer always writes the
slug as `name`. Each skill is one folder in the repo, so a user installs only
the skills they need.

## SKILL.md

`SKILL.md` has two parts: YAML frontmatter (stored as JSON in the app) and a
Markdown body.

### Header fields

`description` is required and must have 1 to 1024 characters. It says what the
skill does and when to use it. The app fills a missing description from the
request.

The parser also recognizes these optional header fields:

| Field | Value | Purpose |
|-------|-------|---------|
| `name` | string | Skill name (the renderer sets it to the folder slug) |
| `description` | string | What the skill does and when to use it |
| `disable-model-invocation` | boolean | `true` stops the model from calling the skill on its own |
| `user-invocable` | boolean | `false` hides the skill from the user |
| `allowed-tools` | string or list | Tools the skill may use |
| `model` | string | Model to use for this skill |
| `context` | string | Extra context the skill needs |
| `agent` | string | Agent that runs the skill |
| `argument-hint` | string | Hint shown for the arguments |
| `license` | string | License of the skill |
| `compatibility` | string | Environment or tool requirements |
| `metadata` | string or map | Extra metadata |

Values are written as text and converted: `true` and `false` become booleans,
`[a, b]` becomes a list, and quotes around a value are removed.

### Automatic header fields from the draft

When the AI generator creates a skill draft for an Agent Skills target, the
app reads header fields that the request describes and adds them to the
frontmatter. For example, this request:

```
Create a skill that reviews pull requests. disable-model-invocation: true
```

adds `disable-model-invocation: true` to the frontmatter.

The parser works on the request text and on the top of the generated body:

1. It looks for lines shaped as `key: value` with a key from the table above.
   In the request it also finds inline boolean fields such as
   `disable-model-invocation: true` inside a sentence.
2. It moves standalone header lines from the top of the body into the
   frontmatter. A leading `--- ... ---` block made only of known header fields
   is also moved.
3. When the same field appears more than once, the request value wins over a
   value from the body, and a body value wins over a value from the model's
   frontmatter.
4. Lines moved out of the body are removed from the body.

Only the keys in the table above are recognized. Other text with colons stays
in the body. The parser runs for skills on Agent Skills targets only.

### Body

The body holds the main instructions of the skill. Keep it short: a few clear
steps. When a detail is long, put it in a support file and tell the reader
which file to open and when. This keeps the context small until the skill
needs the detail.

## Support folders

Support folders are optional. Add files only when the skill needs them.

| Folder | Use it for | Example |
|--------|------------|---------|
| `resources/` | Operational files the agent uses during the task | Schema, glossary, code map, KPI rules |
| `references/` | Longer background documents the agent may consult | SOPs, policies, manuals, research, compliance docs |
| `assets/` | Static files used in output creation | Templates, images, brand files, sample layouts |
| `scripts/` | Executable task logic | Python, JavaScript, Bash scripts |

Rules:

- Paths are relative to the skill folder and start with one of the four folder
  names. No `..`, no absolute paths.
- Reference each file from `SKILL.md` by its relative path
  (for example `references/rest-conventions.md`).
- Files in a skill folder share the same Handlebars variables as `SKILL.md`.
- In the editor, add support files in **Extra files**. The preview, download
  and publish actions render them together with `SKILL.md`.
- When the AI generator creates the draft, it adds support files only when the
  skill needs them. It keeps at most 5 files and drops paths outside the four
  folders.
- A folder the skill does not need is left out. The draft lists the skipped
  folder names in `folder_notices`, and the editor shows them after
  generation. So a missing folder is visible as a choice, not an omission.

## Example

Request:

```
Create a skill for API design. It should cover REST and GraphQL, with a
template for new endpoints and a schema validation script.
disable-model-invocation: true
```

Resulting skill artifact:

```yaml
# frontmatter
description: Design REST and GraphQL APIs with consistent errors and versioning.
disable-model-invocation: true
```

```
ai-skills/
├── package.json
├── bin/
│   └── install.js
└── skills/api-design/
    ├── SKILL.md
    ├── resources/
    │   └── schema.json
    ├── references/
    │   ├── rest-conventions.md
    │   └── graphql-patterns.md
    ├── assets/
    │   └── endpoint.ts.template
    └── scripts/
        └── validate-schema.sh
```

`SKILL.md` body:

```markdown
# API design

You design APIs that follow the project conventions.

<instructions>
1. Read `references/rest-conventions.md` or `references/graphql-patterns.md`.
2. Read `resources/schema.json` for the data model.
3. Copy `assets/endpoint.ts.template` for each new endpoint.
4. Run `scripts/validate-schema.sh assets/openapi-base.json` to check the spec.
</instructions>

Do not add endpoints without an error format.
```
