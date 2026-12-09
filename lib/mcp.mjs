// stdio MCP server (JSON-RPC, one message per line): gives the agents the detection and the catalogue, so that they
// call them instead of guessing. Read-only.
import { createInterface } from "node:readline";
import { detect, toolStatus } from "./detect.mjs";
import { loadCatalog } from "./catalog.mjs";
import { plan } from "./plan.mjs";

const TOOLS = [
  { name: "lmstfy_detect", description: "Detects the external tools a repository uses (forge GitHub/GitLab/…, tickets Jira/Linear/…, docs, CI, observability, deployment), with evidence, parameters (site, project keys, org) and their state on this machine (CLI installed and signed in, MCP wired).", inputSchema: { type: "object", properties: { path: { type: "string", description: "Repository folder (default: current folder)" }, checks: { type: "boolean", description: "Check CLIs and sign-ins (default true)" } } } },
  { name: "lmstfy_catalog", description: "Catalogue of known tools: CLI (install, sign-in, check, sign-in hint) and official MCP server (URL or command).", inputSchema: { type: "object", properties: { id: { type: "string" }, category: { type: "string", enum: ["forge", "tracker", "docs", "ci", "chat", "observability", "quality", "design", "deploy"] } } } },
  { name: "lmstfy_check", description: "State of catalogue tools on this machine: CLI installed, signed in, MCP already wired.", inputSchema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, params: { type: "object" } }, required: ["ids"] } },
  { name: "lmstfy_plan", description: "Base recipe (no agent): install / sign-in / MCP wiring steps for the repository.", inputSchema: { type: "object", properties: { path: { type: "string" } } } },
];

async function call(name, a = {}) {
  const cat = loadCatalog();
  switch (name) {
    case "lmstfy_detect": return detect(a.path ?? process.cwd(), { checks: a.checks !== false });
    case "lmstfy_catalog": return a.id ? cat.byId[a.id] ?? { error: `unknown tool: ${a.id}` } : cat.tools.filter((t) => !a.category || t.category === a.category);
    case "lmstfy_check": return Object.fromEntries(await Promise.all(a.ids.map(async (id) => [id, cat.byId[id] ? await toolStatus(cat.byId[id], a.params ?? {}) : "unknown"])));
    case "lmstfy_plan": return plan(await detect(a.path ?? process.cwd()));
    default: throw new Error(`unknown tool: ${name}`);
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
      else return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `unknown method: ${method}` } });
      send({ jsonrpc: "2.0", id, result });
    } catch (e) {
      send({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: String(e?.message ?? e) }] } });
    }
  });
}
