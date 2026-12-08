---
name: lmstfy
description: Use when starting work in a repository and you need to know which external tools the team uses (GitHub/GitLab/Bitbucket/Azure DevOps, Jira/Linear/GitHub Issues, Confluence/Notion, CI, Sentry/Datadog, Figma, Slack…) or when a tool you need (tickets, PRs, specs, CI logs) is not connected yet. Detects deterministically with the `lmstfy` CLI, then proposes the setup recipe.
---

# lmstfy — let me setup that for you

`lmstfy` sait, sans deviner, ce qu'un dépôt utilise et ce qui est déjà branché sur le poste.
Appelle-le avant de chercher toi-même une URL Jira, un hôte GitLab ou un MCP.

- `lmstfy detect --json` (ou l'outil MCP `lmstfy_detect`) : outils trouvés, preuves, paramètres
  (site Atlassian, clés de projet, org Azure DevOps…), état local (CLI installé, connecté, MCP branché).
- `lmstfy catalog <id> --json` (`lmstfy_catalog`) : comment installer, connecter, brancher un outil.
- `lmstfy check <id>…` (`lmstfy_check`) : état d'un outil précis.
- `lmstfy plan --json` (`lmstfy_plan`) : la recette de base.

Pour brancher : écris `.lmstfy/recipe.json` (schéma de `lmstfy plan --json`) puis propose au développeur
`lmstfy apply` — il confirme chaque étape. N'exécute pas toi-même les connexions (`login`) : elles ouvrent
un navigateur et demandent l'utilisateur. Ne lis jamais un jeton.
