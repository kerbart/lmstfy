// Recette agentique : la détection déterministe et la recette de base sont données à un agent CLI,
// qui tranche les ambiguïtés, complète les paramètres et écrit .lmstfy/recipe.json + recipe.md.
// L'agent n'installe rien : c'est `lmstfy apply` qui exécute, étape par étape.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { loadCatalog } from "./catalog.mjs";
import { which } from "./sh.mjs";

export const AGENTS = ["opensling", "slingdex", "claude", "codex"];

export function buildPrompt(det, base) {
  const cat = loadCatalog();
  const ids = new Set(det.found.flatMap((f) => [f.id, f.via, ...(f.ambiguous ?? [])]).filter(Boolean));
  const tools = cat.tools.filter((t) => ids.has(t.id)).map(({ signals, ...t }) => t);
  return `Tu es lmstfy (« let me setup that for you »). Objectif : que les agents de code de ce poste soient branchés à TOUS les outils que l'équipe utilise pour ce dépôt (forge, tickets, docs, CI, observabilité…), avec le moins de friction possible pour le développeur.

Dépôt : ${det.root}

Tu disposes de la commande \`lmstfy\` (lecture seule) :
- \`lmstfy detect --json\` : la détection ci-dessous, relancable ;
- \`lmstfy catalog [id] --json\` : le catalogue des outils connus (CLI, MCP, commandes de connexion) ;
- \`lmstfy check <id>…\` : état d'un outil (CLI installé, connecté, MCP branché) ;
- \`lmstfy validate\` : vérifie le schéma de \`.lmstfy/recipe.json\` une fois écrit (lance-le).
Tu peux aussi lire les fichiers du dépôt et lancer git en lecture. N'installe rien, ne te connecte à rien, ne lis aucun jeton.

## Détection déterministe
\`\`\`json
${JSON.stringify(det, null, 1)}
\`\`\`

## Recette de base (générée sans agent)
\`\`\`json
${JSON.stringify(base, null, 1)}
\`\`\`

## Catalogue des outils concernés
\`\`\`json
${JSON.stringify(tools, null, 1)}
\`\`\`

## Travail demandé
1. Vérifie les détections faibles ou ambiguës (\`confidence: low\`, \`ambiguous\`) dans le dépôt (README, CONTRIBUTING, templates de PR, docs/, CODEOWNERS, historique git). Tranche (ex. clés ABC-123 : Jira, Linear ou YouTrack ?) et dis sur quoi tu t'appuies.
2. Complète les paramètres manquants quand le dépôt les donne : site Atlassian, clés de projet Jira, hôte GitLab auto-hébergé, organisation Azure DevOps, région Datadog…
3. Retire ce qui ne sert pas au développeur (bruit), ajoute ce qui manque si le dépôt le montre clairement et que le catalogue le connaît.
4. Ordonne : forge, puis tickets, docs, CI, le reste. Une connexion partagée (Atlassian : Jira + Confluence) n'apparaît qu'une fois.
5. Écris DEUX fichiers, et rien d'autre :
   - \`.lmstfy/recipe.json\` : même schéma que la recette de base ({version, root, generated_by, context, steps:[{id, tool, kind: install|login|mcp|config|note, title, run, check?, note?}]}), \`generated_by\` = ton nom d'agent. \`run\` est une commande shell non destructive, exécutée telle quelle après confirmation du développeur (null pour une simple note). Pour opencode/opensling, garde \`lmstfy opencode-mcp …\`.
   - \`.lmstfy/recipe.md\` : en français, court, pour le développeur : ce qui a été trouvé (avec la preuve), ce qui va être fait, ce qu'il devra faire à la main (ex. demander un accès admin Slack), puis « lmstfy apply » pour lancer.
Termine par une ligne de résumé.`;
}

function agentArgv(agent, prompt) {
  switch (agent) {
    case "claude": return ["claude", ["-p", prompt, "--permission-mode", "acceptEdits", "--allowedTools", "Read", "Grep", "Glob", "Edit(.lmstfy/**)", "Bash(lmstfy:*)", "Bash(git log:*)", "Bash(git remote:*)", "Bash(ls:*)"]];
    case "codex": case "slingdex": return [agent, ["exec", "-s", "workspace-write", prompt]];
    case "opensling": case "opencode": return [agent, ["run", prompt]];
    default: throw new Error(`agent inconnu : ${agent}`);
  }
}

export function pickAgent(wanted) {
  if (wanted && wanted !== "auto") { if (!which(wanted)) throw new Error(`${wanted} introuvable dans le PATH`); return wanted; }
  const env = process.env.LMSTFY_AGENT;
  return [env, ...AGENTS].filter(Boolean).find((a) => which(a)) ?? null;
}

export function runAgent(det, base, agent) {
  const dir = join(det.root, ".lmstfy");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "detect.json"), JSON.stringify(det, null, 2));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(base, null, 2));
  const prompt = buildPrompt(det, base);
  const [cmd, args] = agentArgv(agent, prompt);
  const r = spawnSync(cmd, args, { cwd: det.root, stdio: ["ignore", "inherit", "inherit"] });
  const file = join(dir, "recipe.json");
  let recipe = null;
  try { recipe = JSON.parse(readFileSync(file, "utf8")); } catch {}
  if (!recipe || !Array.isArray(recipe.steps)) {
    writeFileSync(file, JSON.stringify({ ...base, generated_by: `lmstfy plan (repli : ${agent} n'a pas écrit de recette valide)` }, null, 2));
    return { ok: false, code: r.status, file };
  }
  return { ok: true, code: r.status, file, md: existsSync(join(dir, "recipe.md")) ? join(dir, "recipe.md") : null };
}
