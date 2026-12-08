# lmstfy — let me setup that for you

Un dev arrive sur un dépôt. Ses tickets sont dans Jira (ou Linear, ou GitHub Issues), le code sur GitLab
auto-hébergé, les specs dans Confluence, les erreurs dans Sentry, les maquettes dans Figma. Son agent de code,
lui, ne voit rien de tout ça.

`lmstfy` le détecte et branche les agents dessus. Il travaille en deux temps :

1. **Détection déterministe** : `lmstfy detect` lit le dépôt (remotes git, fichiers de CI et de config, liens dans
   la doc, clés de ticket `ABC-123` dans les commits et les branches, dépendances), puis l'état du poste (CLI
   installés et connectés, serveurs MCP déjà déclarés dans Claude Code, Codex, slingdex, opencode/opensling,
   VS Code, Cursor). C'est en lecture seule, aucun jeton n'est lu, et ça prend environ 1 s.
2. **Recette agentique** : `lmstfy recipe` donne la détection, une recette de base et le catalogue à un agent CLI
   (opensling, slingdex, Claude Code ou Codex). L'agent tranche les ambiguïtés (`PAY-123` : Jira, Linear ou
   YouTrack ?), complète les paramètres (site Atlassian, hôte GitLab, org Azure DevOps), retire le bruit, puis
   écrit `.lmstfy/recipe.json` et `.lmstfy/recipe.md`. Il n'installe rien lui-même.

`lmstfy apply` exécute ensuite la recette étape par étape, avec une confirmation à chaque fois : installation
des CLI, connexion (navigateur), et branchement MCP sur chaque agent présent.

## Commandes

    lmstfy [dossier]              ce que le dépôt utilise et ce qui est branché (--json)
    lmstfy plan                   recette de base, sans agent
    lmstfy recipe [--agent x]     un agent affine la recette → .lmstfy/recipe.{json,md}
    lmstfy apply [--tool id]      branche, étape par étape (--yes pour tout accepter)
    lmstfy catalog [id]           les outils connus
    lmstfy check <id>…            état d'un outil sur ce poste
    lmstfy validate               vérifie .lmstfy/recipe.json
    lmstfy verify                 vérifie que les URL MCP du catalogue répondent
    lmstfy mcp                    serveur MCP stdio : lmstfy_detect, lmstfy_catalog, lmstfy_check, lmstfy_plan
    lmstfy prompt                 le prompt de recette, à coller dans un autre agent

## Interface avec les agents

Les agents se servent de lmstfy de trois façons :

- **MCP** : `install.sh` déclare `lmstfy mcp` dans Claude Code, Codex, slingdex et opencode/opensling. L'agent
  appelle `lmstfy_detect` au lieu de deviner où sont les tickets.
- **CLI** : toutes les commandes acceptent `--json`.
- **Skill** : `skills/lmstfy/SKILL.md` dit à l'agent quand appeler lmstfy.

## Catalogue

`catalog/tools.json` contient 59 outils répartis en 9 catégories. Pour chaque outil, il donne les signaux de
détection, le CLI (installation brew/apt/winget/npm, vérification, connexion) et le serveur MCP officiel
(URL distante ou commande locale).

| Catégorie | Outils |
|---|---|
| forge | GitHub, GitLab (cloud et auto-hébergé), Bitbucket, Azure DevOps, Gitea/Forgejo/Codeberg, SourceHut, CodeCommit |
| tracker | Jira, GitHub Issues/Projects, GitLab Issues, Linear, YouTrack, Shortcut, Asana, Trello, ClickUp, monday, ZenHub |
| docs | Confluence, Notion, GitBook, Google Docs, Microsoft 365/SharePoint, Backstage, Read the Docs |
| ci | GitHub Actions, GitLab CI, Azure Pipelines, Bitbucket Pipelines, Jenkins, CircleCI, Travis, Buildkite, Argo CD |
| chat | Slack, Teams, Discord |
| observability | Sentry, Datadog, Grafana, PagerDuty, New Relic |
| quality | SonarQube/SonarCloud, Codecov, Renovate, Dependabot, Snyk |
| design | Figma, Miro |
| deploy | Vercel, Netlify, Cloudflare, Fly.io, AWS, GCP, Azure, Kubernetes/Helm, Terraform, Docker |

Pour ajouter un outil, ajoute une entrée au catalogue puis lance `lmstfy verify`.

## Tuile Herdr

`mod/lmstfy` suit le dépôt du terminal actif. Elle affiche une ligne par outil détecté, avec une pastille :
verte si tout est branché, jaune s'il reste une étape (CLI à installer ou à connecter, MCP à brancher). Le survol
donne les preuves, et un clic branche cet outil seul. Deux boutons : **Préparer** (l'agent écrit la recette) et
**Brancher** (`lmstfy apply`), chacun dans un onglet.

À déclarer dans un layout, par exemple dans la colonne latérale de `herdr-ps` :

    { "id": "lmstfy", "type": "block", "size": { "px": 220 }, "content": { "mod": "lmstfy" } }

## Installer

    ./install.sh            # CLI dans ~/.local/bin, tuile Herdr, MCP lmstfy branché aux agents
    ./install.sh --no-mod --no-mcp

Il faut Node.js ≥ 22 (déjà installé par herdr-ps). Aucune dépendance npm.

---
Un outil [SDLC Forge](https://sdlc-forge.com).
