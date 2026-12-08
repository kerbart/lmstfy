<p align="center"><img src="assets/icon-192.png" width="96" alt="lmstfy"></p>

# lmstfy — let me setup that for you

**Your agent can't see your tickets.** A developer lands on a repository. The tickets are in Jira (or Linear, or GitHub
Issues), the code on a self-hosted GitLab, the specs in Confluence, the errors in Sentry, the designs in Figma. Their
coding agent sees none of it.

`lmstfy` finds out what the repository uses and wires the agents to it, in two steps:

1. **Deterministic detection** — `lmstfy detect` reads the repository (git remotes, CI and config files, links in the
   docs, `ABC-123` ticket keys in commits and branches, dependencies), then the machine (CLIs installed and signed in,
   MCP servers already declared in Claude Code, Codex, OpenCode, VS Code, Cursor…). Read-only, no token read, about 1 s.
2. **Agentic recipe** — `lmstfy recipe` hands the detection, a base recipe and the catalogue to a CLI agent (Claude
   Code, Codex, OpenCode…). The agent settles ambiguities (`PAY-123`: Jira, Linear or YouTrack?), fills in parameters
   (Atlassian site, GitLab host, Azure DevOps org), drops the noise, and writes `.lmstfy/recipe.json` and
   `.lmstfy/recipe.md`. It installs nothing itself.

`lmstfy apply` then runs the recipe step by step, asking each time: CLI install, sign-in (browser), and MCP wiring for
every agent found.

## Install

```sh
curl -fsSL https://sdlc-forge.com/herdr/lmstfy.sh | sh        # CLI in ~/.local/bin, Herdr tile, MCP for your agents
curl -fsSL https://sdlc-forge.com/herdr/lmstfy.sh | sh -s -- --no-mod --no-mcp
./install.sh                                                  # from a clone
```

Needs Node.js ≥ 22; no npm dependency. The one-liner checks the SHA-256 of `lmstfy.tar.gz` against
[`SHA256SUMS`](https://sdlc-forge.com/herdr/SHA256SUMS) (also attached to each
[herdr-fg release](https://github.com/kerbart/herdr-fg/releases)) before unpacking; `LMSTFY_SHA256=<sha256>` pins it.
lmstfy also comes with [herdr-fg](https://github.com/kerbart/herdr-fg), wired to the agent you choose.

## Commands

    lmstfy [folder]               what the repository uses and what is wired (--json)
    lmstfy plan                   base recipe, no agent
    lmstfy recipe [--agent x]     an agent refines the recipe → .lmstfy/recipe.{json,md}
    lmstfy apply [--tool id]      wires it, step by step (--yes to accept everything)
    lmstfy catalog [id]           the known tools
    lmstfy check <id>…            state of a tool on this machine
    lmstfy validate               checks .lmstfy/recipe.json
    lmstfy verify                 checks that the catalogue's MCP URLs answer
    lmstfy mcp                    stdio MCP server: lmstfy_detect, lmstfy_catalog, lmstfy_check, lmstfy_plan
    lmstfy prompt                 the recipe prompt, to paste into another agent

## How agents use it

- **MCP** — `install.sh` declares `lmstfy mcp` in Claude Code, Codex and OpenCode. The agent calls `lmstfy_detect`
  instead of guessing where the tickets are.
- **CLI** — every command accepts `--json`.
- **Skill** — `skills/lmstfy/SKILL.md` tells the agent when to call lmstfy.

## Catalogue

`catalog/tools.json` lists 59 tools in 9 categories. For each one: the detection signals, the CLI (brew/apt/winget/npm
install, check, sign-in) and the official MCP server (remote URL or local command).

| Category | Tools |
|---|---|
| forge | GitHub, GitLab (cloud and self-hosted), Bitbucket, Azure DevOps, Gitea/Forgejo/Codeberg, SourceHut, CodeCommit |
| tracker | Jira, GitHub Issues/Projects, GitLab Issues, Linear, YouTrack, Shortcut, Asana, Trello, ClickUp, monday, ZenHub |
| docs | Confluence, Notion, GitBook, Google Docs, Microsoft 365/SharePoint, Backstage, Read the Docs |
| ci | GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines, Jenkins, CircleCI, Travis, Buildkite, Argo CD |
| chat | Slack, Teams, Discord |
| observability | Sentry, Datadog, Grafana, PagerDuty, New Relic |
| quality | SonarQube/SonarCloud, Codecov, Renovate, Dependabot, Snyk |
| design | Figma, Miro |
| deploy | Vercel, Netlify, Cloudflare, Fly.io, AWS, GCP, Azure, Kubernetes/Helm, Terraform, Docker |

To add a tool, add an entry to the catalogue, then run `lmstfy verify`.

## Herdr tile

`mod/lmstfy` follows the repository of the active [Herdr](https://herdr.dev) terminal: one line per tool detected, with a
dot — green when everything is wired, yellow when a step is left (CLI to install or sign in, MCP to wire). Hover for
the evidence; click to wire that tool alone. Two buttons: **Préparer** (the agent writes the recipe) and **Brancher**
(`lmstfy apply`), each in a tab. The interface is in French for now.

It is part of the [herdr-fg layout](https://github.com/kerbart/herdr-fg) as `fg-lmstfy`
([its page](https://sdlc-forge.com/herdr/modules/fg-lmstfy/)). In a layout of yours:

    { "id": "lmstfy", "type": "block", "size": { "px": 220 }, "content": { "mod": "lmstfy" } }

## Part of SDLC Forge

Small, local-first tools that give a coding agent the context it is missing. Each one works on its own; together they
make the [Herdr SDLC Forge layout](https://github.com/kerbart/herdr-fg).

| | Tool | What it does |
|---|---|---|
| <img src="https://sdlc-forge.com/assets/ctxq-192.png" width="28" alt=""> | [**ctxq**](https://github.com/kerbart/ctxq) · [ctxq.dev](https://ctxq.dev) | Indexes docs, live inventories and code; agents ask over MCP and get short, sourced passages |
| <img src="https://sdlc-forge.com/assets/lmstfy-192.png" width="28" alt=""> | [**lmstfy**](https://github.com/kerbart/lmstfy) | Detects the tools a repository uses (tickets, CI, docs, errors, designs) and wires them to the agent |
| <img src="https://sdlc-forge.com/assets/burn-192.png" width="28" alt=""> | [**Burn**](https://github.com/kerbart/herdr-fg/tree/main/mods/fg-burn) | Estimated energy, water and CO₂e of your agents, read from local logs |
| <img src="https://sdlc-forge.com/assets/favicon.png" width="28" alt=""> | [**herdr-fg**](https://github.com/kerbart/herdr-fg) | The [Herdr](https://herdr.dev) layout that brings them together, with the agent you choose |

[sdlc-forge.com](https://sdlc-forge.com) · [all tiles](https://sdlc-forge.com/herdr/modules/) · MIT licensed
