<p align="center"><img src="assets/icon-192.png" width="96" alt="lmstfy"></p>

# lmstfy: connect your coding agent to your team's tools (MCP)

**lmstfy reads a repository, finds the tools the team uses (Jira, GitLab, Confluence, Microsoft Teams, Sentry, Figma…)
and connects Claude Code, Codex, OpenCode, agy or Gemini CLI to them over MCP.** It asks before every step.

```sh
curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh
cd ~/projects/acme && lmstfy      # what the repository uses, what is connected, what is left
lmstfy apply                      # connects it, step by step
```

59 tools in 9 families · macOS and Linux · no token read · MIT. The name: *let me setup that for you*.

[Website](https://sdlc-forge.com/lmstfy/) · [Herdr tile](https://sdlc-forge.com/herdr/modules/fg-lmstfy/) · part of [SDLC Forge](https://sdlc-forge.com)

## Microsoft Teams: chats, channels and meeting transcripts

`lmstfy apply --tool teams` connects your agent to Teams through
[Rusty Teams](https://github.com/danieldaeschle/rusty-teams), an open-source Teams client with a local MCP server. Your
agent can then read the chats and channels you allow, list your meetings and read their transcripts.

1. lmstfy installs the app with its own installer, after you say yes.
2. You sign in in its window, turn on **Settings > MCP and CLI**, and choose what agents may read.
3. The app connects Claude Code, Codex, Copilot CLI and Cursor in one click; for the others, you paste its key yourself.

The server runs on your machine (`127.0.0.1:40615`). Writing is off until you turn it on, and lmstfy never sees the key.
What your agent reads goes to its model provider, like any prompt. Rusty Teams is made by Daniel Däschle and
contributors, not by Microsoft; the author of lmstfy contributes to its MCP server
([#1188](https://github.com/danieldaeschle/rusty-teams/pull/1188),
[#2413](https://github.com/danieldaeschle/rusty-teams/pull/2413)). Your company may restrict unofficial Teams clients:
check first.

## How it works

`lmstfy` finds out what the repository uses and wires the agents to it, in two steps:

1. **Deterministic detection** — `lmstfy detect` reads the repository (git remotes, CI and config files, links in the
   docs, `ABC-123` ticket keys in commits and branches, dependencies), then the machine (CLIs installed and signed in,
   MCP servers already declared in Claude Code, Codex, OpenCode, VS Code, Cursor…). Read-only, no token read, about 1 s.
2. **Agentic recipe** — `lmstfy recipe` hands the detection, a base recipe and the catalogue to a CLI agent (Claude
   Code, Codex, OpenCode, agy or Gemini CLI). The agent settles ambiguities (`PAY-123`: Jira, Linear or YouTrack?),
   fills in parameters (Atlassian site, GitLab host, Azure DevOps org), drops the noise, and writes
   `.lmstfy/recipe.json` and `.lmstfy/recipe.md`. It installs nothing itself. A spinner shows which agent is working
   and for how long; its output goes to `.lmstfy/agent.log`.

`lmstfy apply` then runs the recipe step by step — and always tells you where you are and what is expected of you:

```
  ▍ lmstfy apply · timon-brain

  Repository  ~/projects/timon-brain
  Recipe      base recipe (no .lmstfy/recipe.json yet: lmstfy recipe has an agent refine it)

  2 steps — each one asks before it runs: Y run · n skip · q stop
   1. Sign in to GitLab (gitlab.example.com)
      → your GitLab account; glab keeps its own token
   2. Wire the Atlassian (Jira, Confluence) MCP server to claude, codex
      → claude → .mcp.json (this repo), codex → ~/.codex/config.toml

  ─ Step 1/2 · Sign in to GitLab (gitlab.example.com) ─────────────────────────────
  What happens
    glab signs you in to GitLab (gitlab.example.com) and keeps the token in its own
    config; lmstfy never sees it.
  What you will do
    glab asks a few questions: choose “Web” to sign in with your browser (or “Token”:
    create one at https://gitlab.example.com/-/user_settings/personal_access_tokens with
    the scopes api and write_repository, then paste it), then pick the git protocol.
  $ glab auth login --hostname gitlab.example.com
  Run it? [Y/n/q]
  ─ glab ──────────────────────────────────────────────────────────────────────────
  … glab's own questions …
  ─────────────────────────────────────────────────────────────────────────────────
  ✓ Signed in to GitLab
```

Before each step it checks whether it is already done (`✓ Already signed in`); after it, it checks for real (the CLI's
auth status, `command -v`, the agent's MCP config) — `✗ Still not signed in — retry: <command>` otherwise. The end is a
summary (done / skipped / failed / by hand) and a « Next: » line (restart the agents so they load the MCP servers,
`lmstfy` to check). `--yes` runs everything without asking; `--tool gitlab` only that tool.

## Install

```sh
curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh                 # CLI in ~/.local/bin + MCP for your agents
curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh -s -- --herdr   # also the Herdr tile
curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh -s -- --no-mcp  # do not register the MCP server
curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh -s -- --uninstall
lmstfy update                                                             # later: the latest release
./install.sh                                                              # from a clone
```

Needs Node.js ≥ 22; no npm dependency. The installer downloads the latest
[GitHub release](https://github.com/kerbart/lmstfy/releases) (or the sdlc-forge.com mirror when GitHub is blocked) and
installs into your home directory, no sudo. lmstfy also comes with [herdr-fg](https://github.com/kerbart/herdr-fg),
wired to the agent you choose. `--uninstall` also removes the `lmstfy` MCP entry from Claude Code, Codex, OpenCode, agy
and Gemini CLI.

## Commands

    lmstfy [folder]               what the repository uses and what is wired (table; --json)
    lmstfy plan                   base recipe, no agent
    lmstfy recipe [--agent A]     an agent refines the recipe → .lmstfy/recipe.{json,md}  (auto, claude, codex, opencode, agy, gemini)
    lmstfy apply [--tool id]      wires it, step by step (--yes to accept everything)
    lmstfy catalog [id]           the known tools
    lmstfy check <id>…            state of a tool on this machine
    lmstfy validate               checks .lmstfy/recipe.json
    lmstfy verify                 checks that the catalogue's MCP URLs answer
    lmstfy mcp                    stdio MCP server: lmstfy_detect, lmstfy_catalog, lmstfy_check, lmstfy_plan
    lmstfy prompt                 the recipe prompt, to paste into another agent
    lmstfy update                 the latest release
    lmstfy --help                 everything, including what leaves the machine

Every command prints a readable table on a terminal and JSON with `--json` (or when piped). Progress and « Next: »
go to stderr, data to stdout.

## How agents use it

- **MCP** — the installer declares `lmstfy mcp` in Claude Code, Codex, OpenCode, agy and Gemini CLI. The agent calls
  `lmstfy_detect` instead of guessing where the tickets are.
- **CLI** — every command accepts `--json`.
- **Skill** — `skills/lmstfy/SKILL.md` tells the agent when to call lmstfy.

## Catalogue

`catalog/tools.json` lists 59 tools in 9 categories. For each one: the detection signals, the CLI (brew/apt/winget/npm
install, check, sign-in, and `login_hint`: what the person will have to do while signing in) and the official MCP
server (remote URL or local command).

| Category | Tools |
|---|---|
| forge | GitHub, GitLab (cloud and self-hosted), Bitbucket, Azure DevOps, Gitea/Forgejo/Codeberg, SourceHut, CodeCommit |
| tracker | Jira, GitHub Issues/Projects, GitLab Issues, Linear, YouTrack, Shortcut, Asana, Trello, ClickUp, monday, ZenHub |
| docs | Confluence, Notion, GitBook, Google Docs, Microsoft 365/SharePoint, Backstage, Read the Docs |
| ci | GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines, Jenkins, CircleCI, Travis, Buildkite, Argo CD |
| chat | Slack, Microsoft Teams (via [Rusty Teams](https://github.com/danieldaeschle/rusty-teams)), Discord |
| observability | Sentry, Datadog, Grafana, PagerDuty, New Relic |
| quality | SonarQube/SonarCloud, Codecov, Renovate, Dependabot, Snyk |
| design | Figma, Miro |
| deploy | Vercel, Netlify, Cloudflare, Fly.io, AWS, GCP, Azure, Kubernetes/Helm, Terraform, Docker |

To add a tool, add an entry to the catalogue, then run `lmstfy verify`.

## Herdr tile

`mod/lmstfy` follows the repository of the active [Herdr](https://herdr.dev) terminal: one line per tool detected, with a
dot — green when everything is wired, yellow when a step is left (install the CLI, sign in, wire the MCP server). Hover
for the evidence; click a yellow line to wire that tool alone. The footer says how many are left (« 2 to wire ») and who
prepared the recipe. Two buttons, each opening a terminal tab: **Prepare** (an agent writes the recipe; nothing is
installed) and **Wire** (`lmstfy apply`, step by step, in a real terminal so that glab, gh… can ask their questions).
An orange « update » chip appears in its header when a newer lmstfy is out; a click runs the update in a tab.

It is part of the [herdr-fg layout](https://github.com/kerbart/herdr-fg) as `fg-lmstfy`
([its page](https://sdlc-forge.com/herdr/modules/fg-lmstfy/)). In a layout of yours:

    { "id": "lmstfy", "type": "block", "size": { "px": 220 }, "content": { "mod": "lmstfy" } }

## Part of SDLC Forge

Small, local-first tools that give a coding agent the context it is missing. Each one works on its own; together they
make the [Herdr SDLC Forge layout](https://github.com/kerbart/herdr-fg).

| | Tool | What it does |
|---|---|---|
| <img src="https://sdlc-forge.com/assets/ctxq-192.png" width="28" alt=""> | [**ctxq**](https://sdlc-forge.com/ctxq/) · [GitHub](https://github.com/kerbart/ctxq) · [ctxq.dev](https://ctxq.dev) | Indexes docs, live inventories and code; agents ask over MCP and get short, sourced passages |
| <img src="https://sdlc-forge.com/assets/lmstfy-192.png" width="28" alt=""> | [**lmstfy**](https://sdlc-forge.com/lmstfy/) · [GitHub](https://github.com/kerbart/lmstfy) | Detects the tools a repository uses (tickets, CI, docs, errors, designs) and wires them to the agent |
| <img src="https://sdlc-forge.com/assets/burn-192.png" width="28" alt=""> | [**Burn**](https://sdlc-forge.com/burn/) · [source](https://github.com/kerbart/herdr-fg/tree/main/mods/fg-burn) | Estimated energy, water and CO₂e of your agents, read from local logs |
| <img src="https://sdlc-forge.com/assets/favicon.png" width="28" alt=""> | [**herdr-fg**](https://sdlc-forge.com/herdr/modules/) · [GitHub](https://github.com/kerbart/herdr-fg) | The [Herdr](https://herdr.dev) layout that brings them together, with the agent you choose |

[sdlc-forge.com](https://sdlc-forge.com) · [all tiles](https://sdlc-forge.com/herdr/modules/) · MIT licensed
