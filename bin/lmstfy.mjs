#!/usr/bin/env node
// lmstfy — let me setup that for you.
// Détecte les outils qu'un dépôt utilise (forge, tickets, docs, CI…) et branche les agents de code dessus.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { detect, toolStatus } from "../lib/detect.mjs";
import { loadCatalog } from "../lib/catalog.mjs";
import { plan } from "../lib/plan.mjs";
import { pickAgent, runAgent, buildPrompt } from "../lib/recipe.mjs";
import { serve } from "../lib/mcp.mjs";
import { updateNotice, selfUpdate } from "../lib/ui.mjs";   // copy of herdr-fg/lib/ui.mjs (refreshed by herdr-fg/build.sh)

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); if (i < 0) return false; argv.splice(i, 1); return true; };
const opt = (n) => { const i = argv.indexOf(n); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const JSON_OUT = flag("--json");
const YES = flag("--yes") || flag("-y");
const NO_CHECK = flag("--no-check");
const AGENT = opt("--agent");
const TOOLS = []; for (let t; (t = opt("--tool")); ) TOOLS.push(t);
const [cmd = "detect", ...rest] = argv;
if (cmd === "update") selfUpdate("lmstfy", rest);   // the latest release, same options as the first install
if (!["-v", "--version", "help", "-h", "--help", "mcp", "opencode-mcp"].includes(cmd)) updateNotice("lmstfy", VERSION);

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s);
const dim = c(2), bold = c(1), green = c(32), yellow = c(33), red = c(31), cyan = c(36);
const out = (o) => console.log(JSON.stringify(o, null, 2));

function dot(f) {
  const s = f.status ?? {};
  const cli = s.cli ? (s.cli.installed ? (s.cli.auth === "ok" ? green(`${s.cli.bin} ✓`) : yellow(`${s.cli.bin} non connecté`)) : red(`${s.cli.bin} absent`)) : null;
  const mcp = s.mcp ? (s.mcp.configured.length ? green("MCP ✓") : yellow("MCP à brancher")) : null;
  return [cli, mcp].filter(Boolean).join(dim(" · "));
}

function printDetect(d) {
  console.log(bold(`lmstfy · ${d.root}`) + dim(`  (${d.scanned.files} fichiers, branche ${d.branch ?? "—"})`));
  if (!d.git) console.log(yellow("  pas un dépôt git"));
  for (const r of d.remotes) console.log(dim(`  remote ${r.name} → ${r.host}/${r.owner}/${r.repo}`));
  let cat = null;
  for (const f of d.found) {
    if (f.category !== cat) { cat = f.category; console.log("\n" + cyan(cat.toUpperCase())); }
    const conf = f.confidence === "high" ? "" : dim(` (${f.confidence})`);
    console.log(`  ${bold(f.name)}${conf}  ${dot(f)}`);
    for (const e of f.evidence) console.log(dim(`    · ${e}`));
  }
  if (!d.found.length) console.log(dim("\n  rien détecté"));
  console.log(dim(`\nagents : ${d.agents.join(", ") || "aucun"}  ·  MCP déjà branchés : ${d.mcp_configured.length}`));
}

async function confirm(q) {
  if (YES) return "y";
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(q)).trim().toLowerCase();
  rl.close();
  return a || "y";
}

async function apply(root, only) {
  const file = join(root, ".lmstfy", "recipe.json");
  let recipe;
  if (existsSync(file)) recipe = JSON.parse(readFileSync(file, "utf8"));
  else { console.log(dim("Pas de .lmstfy/recipe.json : recette de base (lmstfy recipe pour la faire préparer par un agent).")); recipe = plan(await detect(root)); }
  const steps = recipe.steps.filter((s) => !only.length || only.includes(s.tool));
  console.log(bold(`${steps.length} étape(s)`) + dim(` · ${recipe.generated_by}`));
  for (const s of steps) {
    console.log(`\n${cyan("▸")} ${bold(s.title)}`);
    if (s.note) console.log(dim(`  ${s.note}`));
    if (!s.run) continue;
    if (s.check && spawnSync("sh", ["-c", `${s.check} >/dev/null 2>&1 </dev/null`], { cwd: root }).status === 0) { console.log(green("  ✓ déjà fait")); continue; }
    console.log(dim(`  $ ${s.run}`));
    const a = await confirm("  Lancer ? [O/n/q] ");
    if (a === "q") break;
    if (a === "n") continue;
    const r = spawnSync("sh", ["-c", s.run], { cwd: root, stdio: "inherit" });
    console.log(r.status === 0 ? green("  ✓") : red(`  ✗ code ${r.status}`));
  }
}

// opencode/opensling : on écrit ~/.config/opencode/opencode.json nous-mêmes.
// OpenCode 2 lit mcp.servers.<nom> (et « disabled ») ; OpenCode 1 et opensling lisent mcp.<nom> (et « enabled »).
function opencodeMajor() {
  const r = spawnSync("opencode", ["--version"], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] });
  return Number(/(\d+)\./.exec(r.stdout ?? "")?.[1] ?? 0);
}
function opencodeMcp(name, args) {
  const file = join(homedir(), ".config", "opencode", "opencode.json");
  let cfg = {};
  try { cfg = JSON.parse(readFileSync(file, "utf8")); } catch {}
  cfg.mcp ??= {};
  const u = args.indexOf("--url");
  const dd = args.indexOf("--");
  const server = u >= 0 ? { type: "remote", url: args[u + 1] } : { type: "local", command: args.slice(dd + 1) };
  if (opencodeMajor() >= 2) { cfg.mcp.servers ??= {}; cfg.mcp.servers[name] = server; }
  else cfg.mcp[name] = { ...server, enabled: true };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`opencode : MCP ${name} ajouté dans ${file}`);
}

const HELP = `lmstfy ${VERSION} — let me setup that for you

  lmstfy [detect] [dossier] [--json] [--no-check]   ce que le dépôt utilise, ce qui est branché
  lmstfy plan [dossier] [--json]                    recette de base, sans agent
  lmstfy recipe [dossier] [--agent auto|claude|codex|opensling|slingdex]
                                                    un agent affine la recette → .lmstfy/recipe.{json,md}
  lmstfy prompt [dossier]                           le prompt donné à l'agent (pour un autre agent)
  lmstfy apply [dossier] [--tool id]… [--yes]       exécute la recette, étape par étape
  lmstfy catalog [id] [--json]                      outils connus (CLI, MCP)
  lmstfy check <id>… [--json]                       état d'un outil sur ce poste
  lmstfy validate [dossier]                         vérifie .lmstfy/recipe.json
  lmstfy verify                                     vérifie les URL MCP du catalogue
  lmstfy mcp                                        serveur MCP stdio (lmstfy_detect, _catalog, _check, _plan)
  lmstfy opencode-mcp <nom> (--url URL | -- cmd…)   branche un MCP dans opencode/opensling
  lmstfy update [--force]                           update to the latest release
  lmstfy --version                                  installed version`;

switch (cmd) {
  case "detect": {
    const d = await detect(rest[0], { checks: !NO_CHECK });
    JSON_OUT ? out(d) : printDetect(d);
    break;
  }
  case "plan": {
    const p = plan(await detect(rest[0]));
    if (JSON_OUT) out(p);
    else for (const s of p.steps) console.log(`${cyan("▸")} ${s.title}\n${s.run ? dim("  $ " + s.run) : dim("  " + (s.note ?? ""))}`);
    break;
  }
  case "prompt": { const d = await detect(rest[0]); console.log(buildPrompt(d, plan(d))); break; }
  case "recipe": {
    const agent = pickAgent(AGENT);
    const d = await detect(rest[0]);
    printDetect(d);
    if (!agent) { console.log(red("\nAucun agent (opensling, slingdex, claude, codex) : recette de base seulement.")); mkdirSync(join(d.root, ".lmstfy"), { recursive: true }); writeFileSync(join(d.root, ".lmstfy", "recipe.json"), JSON.stringify(plan(d), null, 2)); break; }
    console.log(bold(`\n${agent} prépare la recette…\n`));
    const r = runAgent(d, plan(d), agent);
    console.log(r.ok ? green(`\n✓ ${r.file}${r.md ? `\n✓ ${r.md}` : ""}`) : yellow(`\n${agent} n'a pas produit de recette valide : recette de base écrite dans ${r.file}`));
    console.log(dim("Ensuite : lmstfy apply"));
    break;
  }
  case "apply": {
    await apply((await detect(rest[0], { checks: false })).root, TOOLS);
    break;
  }
  case "catalog": {
    const cat = loadCatalog();
    if (rest[0]) { out(cat.byId[rest[0]] ?? { error: `inconnu : ${rest[0]}` }); break; }
    if (JSON_OUT) { out(cat.tools); break; }
    let k = null;
    for (const x of cat.tools) {
      if (x.category !== k) { k = x.category; console.log("\n" + cyan(`${k.toUpperCase()}`) + dim(` — ${cat.categories[k]}`)); }
      console.log(`  ${x.id.padEnd(20)} ${x.name.padEnd(40)} ${dim([x.cli && `cli ${x.cli.bin}`, x.mcp && `mcp ${x.mcp.transport}`, x.via && `via ${x.via}`].filter(Boolean).join(" · "))}`);
    }
    break;
  }
  case "check": {
    const cat = loadCatalog();
    const res = Object.fromEntries(await Promise.all(rest.map(async (id) => [id, cat.byId[id] ? await toolStatus(cat.byId[id]) : "inconnu"])));
    if (JSON_OUT) out(res);
    else for (const [id, s] of Object.entries(res)) console.log(`${bold(id)}  ${typeof s === "string" ? red(s) : dot({ status: s }) || dim("rien à vérifier")}`);
    break;
  }
  case "validate": {
    const root = (await detect(rest[0], { checks: false })).root;
    const file = join(root, ".lmstfy", "recipe.json");
    const errs = [];
    let r = null;
    try { r = JSON.parse(readFileSync(file, "utf8")); } catch (e) { errs.push(`illisible : ${e.message}`); }
    if (r && !Array.isArray(r.steps)) errs.push("steps doit être un tableau");
    for (const [i, s] of (r?.steps ?? []).entries()) {
      for (const k of ["id", "tool", "kind", "title"]) if (typeof s[k] !== "string") errs.push(`steps[${i}].${k} manquant`);
      if (!["install", "login", "mcp", "config", "note"].includes(s.kind)) errs.push(`steps[${i}].kind inconnu : ${s.kind}`);
      if (s.run != null && typeof s.run !== "string") errs.push(`steps[${i}].run doit être une chaîne ou null`);
    }
    console.log(errs.length ? red(`✗ ${file}\n  ${errs.join("\n  ")}`) : green(`✓ ${file} · ${r.steps.length} étape(s)`));
    process.exitCode = errs.length ? 1 : 0;
    break;
  }
  case "verify": {
    // Maintenance du catalogue : chaque URL MCP distante doit répondre (401/400/405/406 = vivant, 404/DNS = mort).
    const cat = loadCatalog();
    const urls = [...new Set(cat.tools.map((x) => x.mcp?.url).filter((u) => u && !u.includes("{")))];
    const res = await Promise.all(urls.map(async (u) => {
      try {
        const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lmstfy", version: VERSION } } }), signal: AbortSignal.timeout(10000), redirect: "manual" });
        return { u, code: r.status, ok: r.status !== 404 && r.status < 500 };
      } catch (e) { return { u, code: e.cause?.code ?? e.name, ok: false }; }
    }));
    if (JSON_OUT) out(res);
    else for (const r of res) console.log(`${r.ok ? green("✓") : red("✗")} ${String(r.code).padEnd(12)} ${r.u}`);
    process.exitCode = res.every((r) => r.ok) ? 0 : 1;
    break;
  }
  case "mcp": serve(VERSION); break;
  case "opencode-mcp": opencodeMcp(rest[0], rest.slice(1)); break;
  case "-v": case "--version": console.log(`lmstfy ${VERSION}`); break;
  case "help": case "-h": case "--help": console.log(HELP); break;
  default:
    if (existsSync(cmd)) { const d = await detect(cmd, { checks: !NO_CHECK }); JSON_OUT ? out(d) : printDetect(d); }
    else { console.error(HELP); process.exit(2); }
}
