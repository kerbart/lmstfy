// Recette de base, sans agent : à partir de la détection, les étapes pour installer, connecter et brancher
// chaque outil aux agents présents. L'agent part de là pour l'affiner (cf. recipe.mjs).
import { platform } from "node:os";
import { loadCatalog } from "./catalog.mjs";
import { fill } from "./detect.mjs";

const ORDER = ["forge", "tracker", "docs", "ci", "chat", "observability", "quality", "design", "deploy"];

function installCmd(cli) {
  const i = cli.install ?? {};
  const os = platform();
  if (os === "darwin") return i.brew ?? i.npm ?? i.other;
  if (os === "win32") return i.winget ?? i.npm ?? i.other;
  return i.apt ?? i.npm ?? i.brew ?? i.other;
}

// Commandes d'ajout MCP par client. opencode/opensling n'a pas d'ajout non interactif : lmstfy écrit le JSON.
export function mcpSteps(name, mcp, params, agents) {
  const url = fill(mcp.url, params);
  const cmd = fill(mcp.command, params);
  if ((url ?? cmd ?? "").includes("{")) return [];
  const steps = [];
  const argv = cmd ? cmd.split(/\s+/) : null;
  if (agents.includes("claude")) steps.push(url
    ? `claude mcp add --scope project --transport ${mcp.transport === "sse" ? "sse" : "http"} ${name} ${url}`
    : `claude mcp add --scope project ${name} -- ${cmd}`);
  for (const c of ["codex", "slingdex"]) if (agents.includes(c)) steps.push(url ? `${c} mcp add ${name} --url ${url}` : `${c} mcp add ${name} -- ${cmd}`);
  if (agents.includes("opensling") || agents.includes("opencode")) {
    steps.push(`lmstfy opencode-mcp ${name} ${url ? `--url ${url}` : `-- ${argv.join(" ")}`}`);
  }
  return steps;
}

const clients = (agents) => ["claude", "codex", "slingdex", "opensling", "opencode"].filter((a) => agents.includes(a));

export function plan(det) {
  const cat = loadCatalog();
  const steps = [];
  const done = new Set(); // CLI et serveurs MCP partagés (Atlassian, gh…) : une seule fois
  const found = [...det.found].sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  for (const f of found) {
    const t = cat.byId[f.id];
    const st = f.status ?? {};
    const cli = t.cli;
    if (cli && !done.has(`cli:${cli.bin}`)) {
      done.add(`cli:${cli.bin}`);
      if (!st.cli?.installed) {
        const c = installCmd(cli);
        if (c && /^https?:/.test(c)) steps.push({ id: `${t.id}:install`, tool: t.id, kind: "note", title: `Installer ${cli.bin} (${t.name}) à la main`, run: null, note: c });
        else if (c) steps.push({ id: `${t.id}:install`, tool: t.id, kind: "install", title: `Installer ${cli.bin} (${t.name})`, run: c, check: `command -v ${cli.bin}` });
      }
      if (cli.login && st.cli?.auth !== "ok" && !cli.login.startsWith("(")) {
        const login = fill(cli.login, f.params);
        if (!login.includes("{")) steps.push({ id: `${t.id}:login`, tool: t.id, kind: "login", title: `Connexion ${t.name}`, run: login, check: fill(cli.auth_check, f.params) });
      }
    }
    const mcpKey = t.mcp && `mcp:${t.mcp.url ?? t.mcp.command}`;
    if (t.mcp && !done.has(mcpKey) && !(st.mcp?.configured?.length)) {
      done.add(mcpKey);
      const name = t.mcp.url?.includes("atlassian") ? "atlassian" : (t.via ?? t.id);
      const cmds = mcpSteps(name, t.mcp, f.params, det.agents);
      if (cmds.length) steps.push({ id: `${t.id}:mcp`, tool: t.id, kind: "mcp", title: `Brancher le MCP ${t.name} aux agents (${clients(det.agents).join(", ")})`, run: cmds.join(" && "), note: t.mcp.note ?? null });
      else steps.push({ id: `${t.id}:mcp`, tool: t.id, kind: "note", title: `MCP ${t.name} : paramètre manquant`, run: null, note: `${t.mcp.url ?? t.mcp.command} — renseigner ${[...(t.mcp.url ?? t.mcp.command).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).join(", ")}` });
    }
    if (f.ambiguous) steps.push({ id: `${t.id}:ambiguous`, tool: t.id, kind: "note", title: `Outil de tickets à confirmer : ${f.ambiguous.join(" / ")}`, run: null, note: f.evidence.join(" ; ") });
  }
  return { version: 1, root: det.root, generated_by: "lmstfy plan", context: summary(det), steps };
}

export function summary(det) {
  return Object.fromEntries(ORDER.map((c) => [c, det.found.filter((f) => f.category === c).map((f) => f.id)]).filter(([, v]) => v.length));
}
