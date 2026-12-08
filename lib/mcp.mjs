// Serveur MCP stdio (JSON-RPC, une ligne par message) : expose la détection et le catalogue aux agents,
// pour qu'ils les appellent eux-mêmes au lieu de deviner. Lecture seule.
import { createInterface } from "node:readline";
import { detect, toolStatus } from "./detect.mjs";
import { loadCatalog } from "./catalog.mjs";
import { plan } from "./plan.mjs";

const TOOLS = [
  { name: "lmstfy_detect", description: "Détecte les outils externes d'un dépôt (forge GitHub/GitLab/…, tickets Jira/Linear/…, docs, CI, observabilité, déploiement), avec preuves, paramètres (site, clés de projet, org) et état sur le poste (CLI installé et connecté, MCP branché).", inputSchema: { type: "object", properties: { path: { type: "string", description: "Dossier du dépôt (défaut : dossier courant)" }, checks: { type: "boolean", description: "Vérifier CLI et connexions (défaut true)" } } } },
  { name: "lmstfy_catalog", description: "Catalogue des outils connus : CLI (installation, connexion, vérification) et serveur MCP officiel (URL ou commande).", inputSchema: { type: "object", properties: { id: { type: "string" }, category: { type: "string", enum: ["forge", "tracker", "docs", "ci", "chat", "observability", "quality", "design", "deploy"] } } } },
  { name: "lmstfy_check", description: "État d'outils du catalogue sur ce poste : CLI installé, connecté, MCP déjà branché.", inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, params: { type: "object" } }, required: ["ids"] } },
  { name: "lmstfy_plan", description: "Recette de base (sans agent) : étapes install / login / branchement MCP pour le dépôt.", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
];

async function call(name, a = {}) {
  const cat = loadCatalog();
  switch (name) {
    case "lmstfy_detect": return detect(a.path ?? process.cwd(), { checks: a.checks !== false });
    case "lmstfy_catalog": return a.id ? cat.byId[a.id] ?? { error: `inconnu : ${a.id}` } : cat.tools.filter((t) => !a.category || t.category === a.category);
    case "lmstfy_check": return Object.fromEntries(await Promise.all(a.ids.map(async (id) => [id, cat.byId[id] ? await toolStatus(cat.byId[id], a.params ?? {}) : "inconnu"])));
    case "lmstfy_plan": return plan(await detect(a.path ?? process.cwd()));
    default: throw new Error(`outil inconnu : ${name}`);
  }
}

export function serve(version) {
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  const rl = createInterface({ input: process.stdin });
  rl.on("line", async (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const { id, method, params } = msg;
    if (id === undefined) return; // notifications
    try {
      let result;
      if (method === "initialize") result = { protocolVersion: params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "lmstfy", version } };
      else if (method === "tools/list") result = { tools: TOOLS };
      else if (method === "tools/call") result = { content: [{ type: "text", text: JSON.stringify(await call(params.name, params.arguments), null, 1) }] };
      else if (method === "ping") result = {};
      else return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `méthode inconnue : ${method}` } });
      send({ jsonrpc: "2.0", id, result });
    } catch (e) {
      send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] } });
    }
  });
}
