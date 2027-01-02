#!/usr/bin/env node
// lmstfy — let me setup that for you.
// Finds the tools a repository uses (forge, tickets, docs, CI…) and wires the coding agents to them.
// CLI conventions (herdr-fg/CONVENTIONS.md): stdout = data (table, or JSON with --json / when piped),
// stderr = humans (progress, notices, « Next: »), errors short with « Try: », exit 0 / 1 / 2.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { detect, toolStatus } from "../lib/detect.mjs";
import { loadCatalog } from "../lib/catalog.mjs";
import { plan } from "../lib/plan.mjs";
import { AGENTS, pickAgent, runAgent, buildPrompt, logTail } from "../lib/recipe.mjs";
import { apply } from "../lib/apply.mjs";
import { serve } from "../lib/mcp.mjs";
// lib/ui.mjs is a copy of herdr-fg/lib/ui.mjs (refreshed by herdr-fg/build.sh): do not edit it here.
import { ui, err, out, tty, table, spinner, wantJson, printJson, updateNotice, selfUpdate } from "../lib/ui.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const argv = process.argv.slice(2);
const flag = (...n) => { let hit = false; for (const x of n) { const i = argv.indexOf(x); if (i >= 0) { argv.splice(i, 1); hit = true; } } return hit; };
const opt = (n) => {
  const eq = argv.findIndex((a) => a.startsWith(n + "="));
  if (eq >= 0) return argv.splice(eq, 1)[0].slice(n.length + 1);
  const i = argv.indexOf(n); if (i < 0) return null;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("-")) ui.die(`${n} needs a value`, "lmstfy --help", 2);
  argv.splice(i, 2); return v;
};
const JSON_FLAG = argv.includes("--json");
flag("--json");
const YES = flag("--yes", "-y");
const NO_CHECK = flag("--no-check");
const REMOVE = flag("--remove");
const AGENT = opt("--agent");
const TOOLS = []; for (let t; (t = opt("--tool")); ) TOOLS.push(t);
const HELP_ASKED = flag("-h", "--help");
const [cmd0 = "detect", ...rest] = argv;
const COMMANDS = ["detect", "plan", "recipe", "prompt", "apply", "catalog", "check", "validate", "verify", "mcp", "opencode-mcp", "update", "help", "version"];
let cmd = cmd0;
if (!COMMANDS.includes(cmd) && !cmd.startsWith("-") && existsSync(cmd)) { rest.unshift(cmd); cmd = "detect"; } // `lmstfy <folder>`
const json = JSON_FLAG || !tty.out;
const short = (p) => (p && p.startsWith(homedir() + "/") ? "~" + p.slice(homedir().length) : p);

if (cmd === "update") selfUpdate("lmstfy", rest); // the latest release, same options as the first install
if (!HELP_ASKED && !["-v", "--version", "version", "help", "mcp", "opencode-mcp"].includes(cmd)) updateNotice("lmstfy", VERSION);

const HELP = `lmstfy ${VERSION} — let me setup that for you

Finds the tools a repository uses — forge (GitHub, GitLab…), tickets (Jira, Linear…), docs (Confluence,
Notion…), chat (Slack, Microsoft Teams), CI, errors (Sentry…), designs — and wires your coding agents to them: CLI installed and signed
in, MCP server added to Claude Code, Codex, OpenCode, agy and Gemini CLI.

Usage
  lmstfy [folder]                    what the repository uses, and what is wired (table; --json)
  lmstfy plan [folder]               the base recipe, without an agent
  lmstfy recipe [folder] [--agent A] an agent refines the recipe → .lmstfy/recipe.json + recipe.md
                                     A: auto (default), ${AGENTS.join(", ")}
  lmstfy apply [folder] [--tool ID]… [--yes]
                                     runs the recipe step by step: says what each step does and what you
                                     will have to do, asks Y/n/q, then checks it worked
  lmstfy catalog [id]                the known tools (CLI, sign-in, MCP server)
  lmstfy check <id>…                 state of tools on this machine (installed, signed in, MCP wired)
  lmstfy validate [folder]           checks .lmstfy/recipe.json
  lmstfy verify                      checks that the catalogue's MCP URLs answer
  lmstfy prompt [folder]             the recipe prompt, to paste into another agent
  lmstfy mcp                         stdio MCP server: lmstfy_detect, lmstfy_catalog, lmstfy_check, lmstfy_plan
  lmstfy opencode-mcp NAME (--url URL | -- CMD…) [--remove]
                                     adds (or removes) an MCP server in ~/.config/opencode/opencode.json
  lmstfy update [--force]            update to the latest release
  lmstfy --version

Options
  --json        JSON on stdout (also when stdout is not a terminal)
  --no-check    detect without running the CLIs' status commands (faster, offline)
  --yes, -y     apply: run every step without asking
  --tool ID     apply: only that tool, even if the repository does not mention it (repeatable)
  --agent A     recipe: which agent writes it (or LMSTFY_AGENT=…)

What leaves the machine
  detect, plan, check, validate, catalog: nothing (detect runs the CLIs' own status commands, e.g.
    \`gh auth status\`, which talk to their service). recipe: the detection and the repository files the
    agent reads go to that agent's model provider. apply: only what each step's tool sends (sign-ins,
    installs). verify: one request to each MCP URL of the catalogue. Once a day, sdlc-forge.com/lmstfy/version
    is read to tell you about updates (off with SDLC_FORGE_QUIET=1). No token is ever read by lmstfy.

Examples
  lmstfy                             in a repository: what it uses, what is left to wire
  lmstfy recipe --agent codex        Codex prepares the recipe
  lmstfy apply                       wire it, step by step
  lmstfy apply --tool gitlab         only GitLab
  lmstfy apply --tool teams          Microsoft Teams chats, channels and meeting transcripts
  lmstfy detect --json | jq '.found[].id'`;

// ── Readable output ──────────────────────────────────────────────────────────────────────────────────────────
const LABEL = { forge: "Code", tracker: "Tickets", docs: "Docs", ci: "CI", chat: "Chat", observability: "Errors", quality: "Quality", design: "Design", deploy: "Deploy" };
/** « glab not signed in · MCP to wire », « gh ✓ · MCP ✓ », with whether something is left to do. */
function stateOf(s = {}) {
  const parts = []; let todo = false;
  if (s.cli) {
    if (!s.cli.installed) { parts.push(out.red(`${s.cli.bin} not installed`)); todo = true; }
    else if (s.cli.auth === "ok" || s.cli.auth === null) parts.push(out.green(`${s.cli.bin} ✓`));
    else { parts.push(out.yellow(`${s.cli.bin} not signed in`)); todo = true; }
  }
  if (s.mcp) { if (s.mcp.configured.length) parts.push(out.green("MCP ✓")); else { parts.push(out.yellow("MCP to wire")); todo = true; } }
  return { text: parts.join(out.dim(" · ")) || out.dim("nothing to wire"), todo };
}

function printDetect(d) {
  if (d.skipped === "home") { ui.warn("This is your home folder, not a project: open a repository and run lmstfy there."); return; }
  if (!d.git) ui.warn("Not a git repository: only files are read.");
  process.stderr.write(tty.err ? "\n" : "");
  if (!d.found.length) { ui.skip("Nothing detected: no remote, CI file or link to a known tool."); }
  else table(d.found.map((f) => ({ ...f, st: stateOf(f.status) })), [
    { key: "category", label: "What", format: (v) => LABEL[v] ?? v },
    { key: "name", label: "Tool", format: (v, f) => v + (f.confidence === "high" ? "" : out.dim(` (${f.confidence})`)) },
    { key: "st", label: "State", format: (v) => v.text },
    { key: "evidence", label: "Evidence", format: (v) => out.dim(v[0] + (v.length > 1 ? ` +${v.length - 1}` : "")) },
  ]);
  const todo = d.found.filter((f) => stateOf(f.status).todo).length;
  process.stderr.write(tty.err ? "\n" : "");
  ui.note(`Agents on this machine: ${d.agents.join(", ") || "none"} · MCP servers already declared: ${d.mcp_configured.length}`);
  if (d.recipe) ui.note(`Recipe: ${d.recipe.file}, ${d.recipe.steps} steps, by ${d.recipe.generated_by}`);
  if (!d.found.length) return;
  if (!todo) ui.ok("Everything detected is wired.");
  else if (d.recipe) ui.next(`${err.bold("lmstfy apply")} — ${todo} to wire, with the recipe`);
  else ui.next(`${err.bold("lmstfy apply")} — ${todo} to wire (or ${err.bold("lmstfy recipe")} first, so an agent refines it)`);
}

const stepRows = (steps) => steps.map((s, i) => ({ n: i + 1, ...s }));
function printSteps(steps) {
  if (!steps.length) { ui.ok("Nothing to do: everything detected is already wired."); return; }
  table(stepRows(steps), [
    { key: "n", label: "#" },
    { key: "title", label: "Step" },
    { key: "run", label: "Command", format: (v, s) => (v ? out.dim(v.length > 70 ? v.slice(0, 69) + "…" : v) : out.yellow("by hand")) },
  ]);
}

// ── OpenCode: no non-interactive `mcp add`, lmstfy writes ~/.config/opencode/opencode.json ───────────────────
// OpenCode 2 reads mcp.servers.<name> (and « disabled »); OpenCode 1 reads mcp.<name> (and « enabled »).
function opencodeMajor() {
  const r = spawnSync("opencode", ["--version"], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] });
  return Number(/(\d+)\./.exec(r.stdout ?? "")?.[1] ?? 0);
}
function opencodeMcp(name, args) {
  if (!name || name.startsWith("-")) ui.die("missing server name", "lmstfy opencode-mcp NAME (--url URL | -- CMD…)", 2);
  const file = join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode", "opencode.json");
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(file, "utf8")); } catch (e) { if (e.code !== "ENOENT") ui.die(`${short(file)} is not valid JSON`, `fix it, then run this again`); }
  cfg.mcp ??= {};
  if (REMOVE) {
    const had = Boolean(cfg.mcp[name] || cfg.mcp.servers?.[name]);
    delete cfg.mcp[name]; if (cfg.mcp.servers) delete cfg.mcp.servers[name];
    if (had) writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
    ui.always(); had ? ui.ok(`opencode: MCP server ${name} removed from ${short(file)}`) : ui.skip(`opencode: no MCP server ${name}`);
    return;
  }
  const u = args.indexOf("--url"), dd = args.indexOf("--");
  if (u < 0 && dd < 0) ui.die("give --url URL or -- CMD…", "lmstfy opencode-mcp NAME (--url URL | -- CMD…)", 2);
  const server = u >= 0 ? { type: "remote", url: args[u + 1] } : { type: "local", command: args.slice(dd + 1) };
  if (opencodeMajor() >= 2) { cfg.mcp.servers ??= {}; cfg.mcp.servers[name] = server; }
  else cfg.mcp[name] = { ...server, enabled: true };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  ui.always(); ui.ok(`opencode: MCP server ${name} added to ${short(file)}`);
}

// ── Commands ─────────────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  if (HELP_ASKED || cmd === "help") { process.stdout.write(HELP + "\n"); return; }
  switch (cmd) {
    case "detect": {
      if (!json) ui.header(`lmstfy · ${short(resolve(rest[0] ?? "."))}`);
      const s = json ? null : spinner(NO_CHECK ? "Reading the repository" : "Reading the repository and checking your tools");
      const d = await detect(rest[0], { checks: !NO_CHECK });
      s?.stop(true, `${d.scanned.files} files read${d.root !== resolve(rest[0] ?? ".") ? ` in ${short(d.root)}` : ""}${d.branch ? ` · branch ${d.branch}` : ""}${d.remotes.length ? ` · ${d.remotes.map((r) => `${r.name} → ${r.host}/${r.owner}/${r.repo}`).join(", ")}` : " · no remote"}`);
      if (json) printJson(d); else printDetect(d);
      break;
    }
    case "plan": {
      const p = plan(await detect(rest[0]));
      if (json) printJson(p); else { ui.header(`lmstfy plan · ${short(p.root)}`); printSteps(p.steps); if (p.steps.length) ui.next(`${err.bold("lmstfy apply")} to run it, or ${err.bold("lmstfy recipe")} so an agent refines it`); }
      break;
    }
    case "prompt": { const d = await detect(rest[0]); process.stdout.write(buildPrompt(d, plan(d)) + "\n"); break; }
    case "recipe": {
      let agent;
      try { agent = pickAgent(AGENT); } catch (e) { ui.die(e.message, `lmstfy recipe --agent auto`, 2); }
      ui.always();
      ui.header(`lmstfy recipe`);
      const s1 = spinner("Reading the repository and checking your tools");
      const d = await detect(rest[0]);
      const base = plan(d);
      s1.stop(true, `${short(d.root)}: ${d.found.length} tool${d.found.length === 1 ? "" : "s"} found${d.found.length ? ` (${d.found.map((f) => f.name).join(", ")})` : ""}`);
      if (!agent) {
        mkdirSync(join(d.root, ".lmstfy"), { recursive: true });
        writeFileSync(join(d.root, ".lmstfy", "recipe.json"), JSON.stringify(base, null, 2));
        ui.warn(`No agent found (${AGENTS.join(", ")}): base recipe written to .lmstfy/recipe.json`);
        ui.next(`${err.bold("lmstfy apply")}`);
        if (json) printJson({ ok: false, agent: null, file: join(d.root, ".lmstfy", "recipe.json") });
        break;
      }
      ui.note(`${agent} reads the repository and writes .lmstfy/recipe.json; it installs nothing. Log: .lmstfy/agent.log`);
      const s2 = spinner(`${agent} is preparing the recipe`);
      const t0 = Date.now();
      const r = await runAgent(d, base, agent);
      const secs = Math.round((Date.now() - t0) / 1000);
      if (r.ok) {
        s2.stop(true, `${agent} wrote the recipe in ${secs}s: ${r.recipe.steps.length} step${r.recipe.steps.length === 1 ? "" : "s"}`);
        if (!json) { process.stderr.write("\n"); for (const [i, st] of r.recipe.steps.entries()) process.stderr.write(`    ${err.dim(String(i + 1) + ".")} ${st.title}\n`); }
        if (r.md) ui.note(`For you: ${short(r.md)}`);
        ui.next(`${err.bold("lmstfy apply")} to run it, step by step`);
      } else {
        s2.stop(false, `${agent} did not write a valid recipe (${r.code === "timeout" ? "timed out" : `exit ${r.code}`}, ${secs}s)`);
        for (const l of logTail(r.log)) process.stderr.write(`    ${err.dim(l.slice(0, 160))}\n`);
        ui.note(r.kept ? "The earlier .lmstfy/recipe.json is kept." : "The base recipe was written instead (.lmstfy/recipe.json).");
        process.stderr.write(`    Try: lmstfy recipe --agent ${AGENTS.find((a) => a !== agent) ?? agent} · full log: ${short(r.log)}\n`);
        process.exitCode = 1;
      }
      if (json) printJson({ ok: r.ok, agent, seconds: secs, file: r.file, md: r.md ?? null, log: r.log, steps: r.recipe?.steps?.length ?? null });
      break;
    }
    case "apply": {
      const r = await apply(rest[0] ?? ".", { only: TOOLS, yes: YES });
      if (r.error) ui.die(r.error, r.hint, r.code);
      if (JSON_FLAG) printJson(r);
      process.exitCode = r.code;
      break;
    }
    case "catalog": {
      const cat = loadCatalog();
      if (rest[0]) {
        const t = cat.byId[rest[0]];
        if (!t) ui.die(`unknown tool: ${rest[0]}`, "lmstfy catalog", 2);
        if (json) { printJson(t); break; }
        const rows = [["id", t.id], ["name", t.name], ["category", `${t.category} — ${cat.categories[t.category]}`], t.via && ["via", t.via],
          t.cli && ["cli", t.cli.bin], t.cli?.login && ["sign-in", t.cli.login], t.cli?.auth_check && ["check", t.cli.auth_check], t.cli?.login_hint && ["you will", t.cli.login_hint],
          t.mcp && ["mcp", `${t.mcp.transport} ${t.mcp.url ?? t.mcp.command}${t.mcp.auth ? ` (auth: ${t.mcp.auth})` : ""}`], t.mcp?.note && ["note", t.mcp.note], t.docs && ["docs", t.docs]].filter(Boolean);
        table(rows.map(([k, v]) => ({ k, v })), [{ key: "k", label: "Field" }, { key: "v", label: "Value" }]);
        break;
      }
      if (json) { printJson(cat.tools); break; }
      table(cat.tools, [
        { key: "id", label: "Id" }, { key: "name", label: "Name" }, { key: "category", label: "Category" },
        { key: "cli", label: "CLI", format: (v, x) => v?.bin ?? (x.via ? out.dim(`via ${x.via}`) : "—") },
        { key: "mcp", label: "MCP", format: (v) => (v ? `${v.transport}${v.url ? "" : " (local)"}` : "—") },
      ]);
      ui.note(`${cat.tools.length} tools · details: lmstfy catalog <id>`);
      break;
    }
    case "check": {
      if (!rest.length) ui.die("which tools?", "lmstfy check github jira", 2);
      const cat = loadCatalog();
      const res = Object.fromEntries(await Promise.all(rest.map(async (id) => [id, cat.byId[id] ? await toolStatus(cat.byId[id]) : null])));
      if (json) { printJson(Object.fromEntries(Object.entries(res).map(([k, v]) => [k, v ?? "unknown"]))); break; }
      table(Object.entries(res).map(([id, s]) => ({ id, s })), [
        { key: "id", label: "Tool" },
        { key: "s", label: "State", format: (s) => (s ? stateOf(s).text : out.red("unknown tool")) },
      ]);
      if (Object.values(res).includes(null)) process.exitCode = 2;
      break;
    }
    case "validate": {
      const root = (await detect(rest[0], { checks: false })).root;
      const file = join(root, ".lmstfy", "recipe.json");
      const errs = [];
      let r = null;
      try { r = JSON.parse(readFileSync(file, "utf8")); } catch (e) { errs.push(e.code === "ENOENT" ? "no such file" : `unreadable: ${e.message}`); }
      if (r && !Array.isArray(r.steps)) errs.push("steps must be an array");
      for (const [i, s] of (r?.steps ?? []).entries()) {
        for (const k of ["id", "tool", "kind", "title"]) if (typeof s[k] !== "string") errs.push(`steps[${i}].${k} is missing`);
        if (!["install", "login", "mcp", "config", "note"].includes(s.kind)) errs.push(`steps[${i}].kind is unknown: ${s.kind}`);
        if (s.run != null && typeof s.run !== "string") errs.push(`steps[${i}].run must be a string or null`);
        for (const k of ["check", "touches", "hint", "note"]) if (s[k] != null && typeof s[k] !== "string") errs.push(`steps[${i}].${k} must be a string`);
      }
      if (JSON_FLAG) printJson({ file, ok: !errs.length, steps: r?.steps?.length ?? 0, errors: errs });
      else if (errs.length) { ui.fail(`${short(file)}`); for (const e of errs) process.stderr.write(`    ${e}\n`); if (errs[0] === "no such file") process.stderr.write("    Try: lmstfy recipe\n"); }
      else { ui.always(); ui.ok(`${short(file)} · ${r.steps.length} step${r.steps.length === 1 ? "" : "s"}, valid`); }
      process.exitCode = errs.length ? 1 : 0;
      break;
    }
    case "verify": {
      // Catalogue upkeep: each remote MCP URL must answer (401/400/405/406 = alive, 404/DNS = dead).
      const cat = loadCatalog();
      const urls = [...new Set(cat.tools.map((x) => x.mcp?.url).filter((u) => u && !u.includes("{")))];
      const s = json ? null : spinner(`Asking ${urls.length} MCP servers`);
      const res = await Promise.all(urls.map(async (u) => {
        try {
          const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lmstfy", version: VERSION } } }), signal: AbortSignal.timeout(10000), redirect: "manual" });
          return { url: u, code: r.status, ok: r.status !== 404 && r.status < 500 };
        } catch (e) { return { url: u, code: e.cause?.code ?? e.name, ok: false }; }
      }));
      const bad = res.filter((r) => !r.ok).length;
      s?.stop(!bad, bad ? `${bad} of ${res.length} MCP URLs do not answer` : `${res.length} MCP URLs answer`);
      if (json) printJson(res);
      else table(res, [{ key: "ok", label: "", format: (v) => (v ? out.green("✓") : out.red("✗")) }, { key: "code", label: "Answer" }, { key: "url", label: "URL" }]);
      process.exitCode = bad ? 1 : 0;
      break;
    }
    case "mcp": serve(VERSION); break;
    case "opencode-mcp": opencodeMcp(rest[0], rest.slice(1)); break;
    case "-v": case "--version": case "version": process.stdout.write(`lmstfy ${VERSION}\n`); break;
    default: ui.die(`unknown command: ${cmd}`, "lmstfy --help", 2);
  }
}

main().catch((e) => ui.die(String(e?.message ?? e).split("\n")[0], "lmstfy --help"));
