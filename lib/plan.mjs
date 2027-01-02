// Base recipe, no agent: from the detection, the steps to install, sign in to and wire each tool to the agents found
// on this machine. An agent starts from it to refine it (see recipe.mjs). Each step says what it touches (`touches`)
// and what the user will have to do (`hint`), so that `lmstfy apply` can tell them before running anything.
import { platform } from "node:os";
import { loadCatalog } from "./catalog.mjs";
import { fill, unfilled } from "./detect.mjs";
import { which } from "./sh.mjs";

const ORDER = ["forge", "tracker", "docs", "ci", "chat", "observability", "quality", "design", "deploy"];
/** Agents lmstfy can wire MCP servers into, and where each one keeps them. */
export const MCP_CLIENTS = {
  claude: ".mcp.json (this repo)",
  codex: "~/.codex/config.toml",
  opencode: "~/.config/opencode/opencode.json",
  agy: "~/.gemini/config/mcp_config.json",
  gemini: "~/.gemini/settings.json",
};

/** The install command for this OS, with a package manager that is actually there (else the docs URL). */
function installCmd(cli) {
  const i = cli.install ?? {};
  const has = (k) => i[k] && which({ apt: "apt-get", npm: "npm", brew: "brew", winget: "winget" }[k]);
  const order = { darwin: ["brew", "npm"], win32: ["winget", "npm"] }[platform()] ?? ["apt", "npm", "brew"];
  const k = order.find(has);
  if (k) return i[k];
  if (i.other) return i.other;
  const any = Object.entries(i).find(([, v]) => v);
  return any ? `https://… (no package manager for it here; elsewhere: ${any[1]})` : null;
}

/** One shell command per agent to add an MCP server. OpenCode has no non-interactive add: lmstfy writes its JSON. */
export function mcpSteps(name, mcp, params, agents) {
  const url = fill(mcp.url, params);
  const cmd = fill(mcp.command, params);
  if (unfilled(url ?? cmd)) return [];
  const http = mcp.transport === "sse" ? "sse" : "http";
  const steps = [];
  if (agents.includes("claude")) steps.push(url ? `claude mcp add --scope project --transport ${http} ${name} ${url}` : `claude mcp add --scope project ${name} -- ${cmd}`);
  if (agents.includes("codex")) steps.push(url ? `codex mcp add ${name} --url ${url}` : `codex mcp add ${name} -- ${cmd}`);
  if (agents.includes("opencode")) steps.push(`lmstfy opencode-mcp ${name} ${url ? `--url ${url}` : `-- ${cmd}`}`);
  if (agents.includes("agy")) steps.push(url ? `agy mcp add --type http ${name} ${url}` : `agy mcp add ${name} ${cmd}`);
  if (agents.includes("gemini")) steps.push(url ? `gemini mcp add --scope user --transport ${http} ${name} ${url}` : `gemini mcp add --scope user ${name} ${cmd}`);
  return steps;
}

export const clients = (agents) => Object.keys(MCP_CLIENTS).filter((a) => agents.includes(a));

/** Hint shown before an MCP step: where it is written, and how the sign-in happens. */
export function mcpHint(t, agents) {
  const auth = t.mcp.auth ?? "";
  const how = /oauth/.test(auth)
    ? `Nothing to type now. The first time your agent uses ${t.name}, it opens a browser tab to authorize it: sign in and approve.`
    : auth ? `The server needs credentials (${auth}): your agent will ask for them, or set them in the environment first.` : "";
  return [how, t.mcp.note ? `Note: ${t.mcp.note}.` : ""].filter(Boolean).join(" ");
}

/** An MCP server that an app wires itself, with a key only that app knows: what to do there, by hand. */
function appSetup(t, agents) {
  const names = { claude: "Claude Code", codex: "Codex", copilot: "Copilot CLI", "cursor-agent": "Cursor", opencode: "OpenCode", agy: "agy", gemini: "Gemini CLI" };
  const list = (ids) => ids.map((a) => names[a] ?? a).join(", ");
  const one = agents.filter((a) => t.mcp.setup_clients?.includes(a)), rest = agents.filter((a) => !t.mcp.setup_clients?.includes(a));
  return [`${t.mcp.setup_note}.`,
    one.length ? `Add the server to ${list(one)} with the button next to each.` : "",
    rest.length ? `For ${list(rest)}: add ${t.mcp.url} (HTTP) to its MCP settings, with the header “Authorization: Bearer <key>”; the key is on the same page. lmstfy never reads it.` : "",
    "Then restart the agent."].filter(Boolean).join(" ");
}

export function plan(det) {
  const cat = loadCatalog();
  const steps = [];
  const done = new Set(); // shared CLIs and MCP servers (Atlassian, gh…): once
  const found = [...det.found].sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category));
  for (const f of found) {
    const t = cat.byId[f.id];
    const st = f.status ?? {};
    const cli = t.cli;
    const host = f.params?.host ? ` (${f.params.host})` : "";
    const bare = f.params?.host ? t.name.replace(/\s*\(.*\)$/, "") : t.name; // « Jira (timon.atlassian.net) », not « Jira (Atlassian) (…) »
    if (cli && !done.has(`cli:${cli.bin}`)) {
      done.add(`cli:${cli.bin}`);
      if (!st.cli?.installed) {
        const c = installCmd(cli);
        if (c && /^https?:/.test(c)) steps.push({ id: `${t.id}:install`, tool: t.id, kind: "note", title: `Install ${cli.bin} (the ${t.name.replace(/\s*\(.*\)$/, "")} command line) by hand`, run: null,
          note: c.startsWith("https://… ") ? `Install ${cli.bin} with your system's package manager ${c.slice(10)}, then run lmstfy apply again.` : `Follow ${c}, then run lmstfy apply again.` });
        else if (c) steps.push({ id: `${t.id}:install`, tool: t.id, kind: "install", title: cli.app ? `Install ${cli.app}, to reach ${t.name}` : `Install ${cli.bin}, the ${t.name} command line`, run: c, check: `command -v ${cli.bin}`,
          touches: cli.app ? `installs ${cli.app}${cli.about ? `, ${cli.about},` : ""} with its own installer` : `installs ${cli.bin} with ${c.split(/\s+/).find((w) => !["sudo", "curl"].includes(w)) ?? "your package manager"}`,
          hint: cli.install_hint ? cli.install_hint : /\bsudo\b/.test(c) ? "It uses sudo: your password may be asked." : null });
      }
      if (cli.login && st.cli?.auth !== "ok" && (cli.app || !cli.login.startsWith("("))) {
        const login = fill(cli.login, f.params);
        if (!unfilled(login)) steps.push({ id: `${t.id}:login`, tool: t.id, kind: "login", title: `Sign in to ${bare}${host}`, run: login, check: fill(cli.auth_check, f.params),
          touches: `your ${t.name} account; ${cli.app ?? cli.bin} keeps its own token`, ...(cli.wait ? { wait: true } : {}), hint: cli.login_hint ? fill(cli.login_hint, f.params) : null });
      }
    }
    const mcpKey = t.mcp && `mcp:${t.mcp.url ?? t.mcp.command}`;
    if (t.mcp && !done.has(mcpKey) && !(st.mcp?.configured?.length)) {
      done.add(mcpKey);
      if (t.mcp.setup === "app") {
        if (det.agents.length) steps.push({ id: `${t.id}:mcp`, tool: t.id, kind: "note", title: `Wire ${t.name} to your agents, in ${cli?.app ?? "the app"}`, run: null, note: appSetup(t, det.agents) });
        continue;
      }
      const atl = t.mcp.url?.includes("atlassian");
      const name = atl ? "atlassian" : (t.via ?? t.id);
      const cmds = mcpSteps(name, t.mcp, f.params, det.agents);
      const who = clients(det.agents);
      if (cmds.length) steps.push({ id: `${t.id}:mcp`, tool: t.id, kind: "mcp", title: `Wire the ${atl ? "Atlassian (Jira, Confluence)" : t.name} MCP server to ${who.join(", ")}`, run: cmds.join(" && "),
        touches: who.map((a) => `${a} → ${MCP_CLIENTS[a]}`).join(", "), hint: mcpHint(t, det.agents) || null, note: t.mcp.note ?? null });
      else if (who.length) {
        const missing = [...(t.mcp.url ?? t.mcp.command).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).join(", ");
        steps.push({ id: `${t.id}:mcp`, tool: t.id, kind: "note", title: `${t.name} MCP server: ${missing} unknown`, run: null,
          note: `${t.mcp.url ?? t.mcp.command} — the repository does not say which ${missing}. Run lmstfy recipe so an agent finds it, or wire it by hand.` });
      }
    }
    if (f.ambiguous) steps.push({ id: `${t.id}:ambiguous`, tool: t.id, kind: "note", title: `Ticket tool to confirm: ${f.ambiguous.join(" / ")}`, run: null, note: `${f.evidence.join("; ")}. Run lmstfy recipe so an agent settles it.` });
  }
  return { version: 1, root: det.root, generated_by: "lmstfy plan", context: summary(det), steps };
}

export function summary(det) {
  return Object.fromEntries(ORDER.map((c) => [c, det.found.filter((f) => f.category === c).map((f) => f.id)]).filter(([, v]) => v.length));
}
