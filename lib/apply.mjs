// `lmstfy apply`: runs the recipe step by step, so that the person always knows where they are and what is expected
// of them. Header: the numbered steps and what each touches, where the recipe comes from. Each step: what will
// happen and what THEY will do (questions, browser tab, token), the command, Y/n/q, the third-party tool's own
// output between two rules, then a real check (signed in? installed? wired?). End: summary and « Next: ».
// Everything goes to stderr (it is all for a human); the answers are read from stdin one byte at a time, so that
// the rest of the input stays for the tool that runs next (glab, gh… read the same terminal).
import { readFileSync, readSync, existsSync, statSync } from "node:fs";
import { join, basename } from "node:path";
import { homedir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { err, tty } from "./ui.mjs";
import { loadCatalog } from "./catalog.mjs";
import { detect, mcpConfigured, mcpMatches, fill, unfilled } from "./detect.mjs";
import { plan, mcpHint, MCP_CLIENTS } from "./plan.mjs";
import { which } from "./sh.mjs";

const W = () => Math.max(60, Math.min(100, process.stderr.columns || 80));
const say = (s = "") => process.stderr.write(s + "\n");
const short = (p) => (p.startsWith(homedir() + "/") ? "~" + p.slice(homedir().length) : p);
const rule = (label) => {
  const head = label ? `─ ${label} ` : "";
  return "  " + err.dim(head + "─".repeat(Math.max(4, W() - 4 - head.length)));
};
/** Word-wrapped paragraph, indented. */
function para(text, indent = 4, style = (x) => x) {
  const width = W() - indent - 2;
  let line = "";
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + w).length > width) { say(" ".repeat(indent) + style(line)); line = w; } else line = line ? line + " " + w : w;
  }
  if (line) say(" ".repeat(indent) + style(line));
}
/** Spinner with seconds on a terminal; stop() erases it (the caller prints the outcome). */
function spin(label) {
  if (!tty.err) return { stop() {} };
  const F = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏", t0 = Date.now(); let i = 0;
  const draw = () => process.stderr.write(`\r\x1b[2K  ${err.orange(F[i++ % 10])} ${label} ${err.dim(Math.floor((Date.now() - t0) / 1000) + "s")}`);
  draw(); const h = setInterval(draw, 100);
  return { stop() { clearInterval(h); process.stderr.write("\r\x1b[2K"); } };
}

/** One line from stdin, read byte by byte (no read-ahead). null on end of input. */
function readLine() {
  const b = Buffer.alloc(1); let s = "";
  for (;;) {
    let n;
    try { n = readSync(0, b, 0, 1, null); } catch (e) {
      if (e.code === "EAGAIN") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); continue; }
      if (e.code === "EOF") return s || null;
      throw e;
    }
    if (n === 0) return s.length ? s : null;
    const ch = b.toString("latin1");
    if (ch === "\n") return s.replace(/\r$/, "");
    s += ch;
  }
}

/** y (run), n (skip) or q (stop). With --yes: always y. End of input: q. */
function ask(yes) {
  const q = `  ${err.bold("Run it?")} ${err.dim("[Y/n/q]")} `;
  if (yes) { say(q + err.dim("y (--yes)")); return "y"; }
  for (;;) {
    process.stderr.write(q);
    const a = readLine();
    if (a === null) { say(); return "eof"; }
    const v = a.trim().toLowerCase();
    if (["", "y", "yes", "o", "oui"].includes(v)) return "y";
    if (["n", "no", "non", "s", "skip"].includes(v)) return "n";
    if (["q", "quit", "stop"].includes(v)) return "q";
    say(err.dim("    y = run this step · n = skip it · q = stop here"));
  }
}

/** Runs a check command quietly with a spinner; true = exit 0, null = could not tell (timeout). */
async function check(cmd, cwd, label, timeout = 15000) {
  const s = spin(label);
  const r = await new Promise((res) => {
    const p = spawn("sh", ["-c", cmd], { cwd, stdio: "ignore", env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }, detached: true });
    const t = setTimeout(() => { try { process.kill(-p.pid, "SIGKILL"); } catch {} res(null); }, timeout);
    p.on("error", () => { clearTimeout(t); res(false); });
    p.on("exit", (c) => { clearTimeout(t); res(c === 0); });
  });
  s.stop();
  return r;
}

/** Runs a command attached to the terminal, between two rules naming the tool that speaks. */
const SELF = `"${process.execPath}" "${new URL("../bin/lmstfy.mjs", import.meta.url).pathname}"`;
function runAttached(cmd, cwd, who) {
  say(rule(who));
  cmd = cmd.replace(/(^|&&\s*|;\s*)lmstfy\s/g, `$1${SELF} `);
  const ignore = () => {};
  process.on("SIGINT", ignore); // Ctrl-C goes to the tool; lmstfy carries on with the summary
  const r = spawnSync("sh", ["-c", cmd], { cwd, stdio: "inherit" });
  process.off("SIGINT", ignore);
  say(rule(""));
  return r.signal ? { ok: false, why: r.signal === "SIGINT" ? "interrupted with Ctrl-C" : `stopped by ${r.signal}` } : { ok: r.status === 0, why: `exit code ${r.status}` };
}

/** After opening an app: waits until its sign-in check passes, at most `max` ms. Ctrl-C stops waiting. */
async function waitFor(cmd, cwd, label, max = 5 * 60_000) {
  let stop = false;
  const onInt = () => { stop = true; };
  process.on("SIGINT", onInt);
  const end = Date.now() + max;
  let ok = false;
  while (!stop && Date.now() < end) {
    ok = (await check(cmd, cwd, label)) === true;
    if (ok) break;
    const s = spin(label);
    for (let i = 0; i < 20 && !stop; i++) await new Promise((r) => setTimeout(r, 100));
    s.stop();
  }
  process.off("SIGINT", onInt);
  return ok;
}

/** The program a command runs (« sudo apt install gh » → apt); null when it starts with shell syntax (a subshell…). */
const prog = (cmd) => { const w = cmd.trim().split(/\s+/).find((x) => !/^(sudo|env|\w+=\S*)$/.test(x)); return w && /^[\w./-]+$/.test(w) ? basename(w) : null; };
const bin = (cmd) => prog(cmd) ?? "command";
/** What a step needs installed: for a tool that is an app, its own binary (the step runs `open`). */
const needs = (s, tool) => { const p = s.kind === "login" && tool?.cli?.app ? tool.cli.bin : prog(s.run); return p === "lmstfy" ? null : p; };
/** The agent an MCP command wires: the program, or for a compound command the first agent it names. */
const CLIENT_OF = (cmd) => /lmstfy opencode-mcp/.test(cmd) ? "opencode"
  : prog(cmd) ?? /\b(claude|codex|opencode|agy|gemini|copilot)\b/.exec(cmd)?.[1] ?? "command";

/** Fills a recipe step with what lmstfy knows about its tool (an agent's recipe may leave hints out). */
function enrich(s, cat, params) {
  const t = cat.byId[s.tool];
  const e = { ...s };
  if (s.kind === "login" && t?.cli?.wait) e.wait = true;
  if (s.kind === "login" && t?.cli) {
    e.hint ??= t.cli.login_hint ? fill(t.cli.login_hint, params) : null;
    e.touches ??= `your ${t.name} account; ${t.cli.app ?? t.cli.bin} keeps its own token`;
  }
  if (s.kind === "mcp" && t?.mcp) e.hint ??= mcpHint(t) || null;
  if (s.kind === "install") e.touches ??= `installs ${bin(s.run ?? "")}`;
  if (s.kind === "mcp" && !e.touches) e.touches = [...new Set((s.run ?? "").split(/\s*&&\s*/).map(CLIENT_OF))].map((c) => (MCP_CLIENTS[c] ? `${c} → ${MCP_CLIENTS[c]}` : c)).join(", ");
  if (unfilled(e.hint)) e.hint = e.hint.replace(/https?:\/\/\{\w+\}\S*/g, "your server's settings").replace(/\{\w+\}/g, "your server");
  e.hint ??= s.kind === "login" ? `${bin(s.run ?? "")} may ask a few questions or open a browser tab to sign you in: follow it, then come back here.`
    : s.kind === "install" ? "Nothing to answer, unless your package manager asks for your password." : null;
  return e;
}

const MSG = {
  install: (n) => ({ checking: `Checking whether ${n} is installed`, already: `${n} is already installed`, ok: `${n} installed`, ko: `${n} is still not installed` }),
  login: (n) => ({ checking: `Checking whether you are already signed in to ${n}`, already: `Already signed in to ${n}`, ok: `Signed in to ${n}`, ko: `Still not signed in to ${n}` }),
  other: () => ({ checking: "Checking whether it is already done", already: "Already done", ok: "Done", ko: "Not done" }),
};

export async function apply(root, { only = [], yes = false } = {}) {
  const cat = loadCatalog();
  const unknown = only.find((id) => !cat.byId[id]);
  if (unknown) return { code: 2, error: `unknown tool: ${unknown}`, hint: "lmstfy catalog" };
  const det = await detect(root, { checks: false, force: only });
  const params = Object.fromEntries(det.found.map((f) => [f.id, f.params ?? {}]));
  const file = join(det.root, ".lmstfy", "recipe.json");
  let recipe, from;
  if (existsSync(file)) {
    try { recipe = JSON.parse(readFileSync(file, "utf8")); } catch (e) { return { code: 1, error: `${short(file)} is not valid JSON (${e.message})`, hint: "lmstfy validate" }; }
    const when = new Date(statSync(file).mtimeMs).toISOString().slice(0, 16).replace("T", " ");
    from = `.lmstfy/recipe.json, prepared by ${recipe.generated_by ?? "?"} (${when})`;
  } else {
    const sp = spin("Reading the repository and checking your tools");
    recipe = plan(await detect(det.root, { force: only }));
    sp.stop();
    from = `base recipe (no .lmstfy/recipe.json yet: ${err.bold("lmstfy recipe")} has an agent refine it)`;
  }
  // A shared step carries the name of one tool only (the Atlassian MCP server: Jira, for Confluence too; same for a
  // shared command line): --tool also takes the steps its tool shares.
  const shared = (kind, id) => { const t = cat.byId[id]; return kind === "mcp" ? t?.mcp?.url ?? t?.mcp?.command : ["install", "login"].includes(kind) ? t?.cli?.bin : null; };
  const wanted = (s) => only.some((id) => id === s.tool || (shared(s.kind, id) && shared(s.kind, id) === shared(s.kind, s.tool)));
  const steps = (recipe.steps ?? []).filter((s) => !only.length || wanted(s)).map((s) => enrich(s, cat, params[s.tool] ?? {}));

  say(""); say(`  ${err.orange("▍")} ${err.bold("lmstfy apply")} ${err.dim("·")} ${basename(det.root)}`); say("");
  say(`  ${err.dim("Repository")}  ${short(det.root)}`);
  say(`  ${err.dim("Recipe    ")}  ${from}`);
  say("");
  if (!steps.length) {
    say(`  ${err.green("✓")} Nothing to do${only.length ? ` for ${only.join(", ")}` : ""}: everything detected is already wired.`);
    say(""); say(`  ${err.dim("Next:")} ${err.bold("lmstfy")} to see what is wired`); say("");
    return { code: 0, results: [] };
  }
  const nw = String(steps.length).length;
  say(`  ${err.bold(`${steps.length} step${steps.length > 1 ? "s" : ""}`)}${yes ? err.dim(" (--yes: each runs without asking)") : err.dim(" — each one asks before it runs: Y run · n skip · q stop")}`);
  for (const [i, s] of steps.entries()) {
    say(`   ${err.dim(String(i + 1).padStart(nw) + ".")} ${s.title}`);
    if (s.kind !== "note" && s.touches) para("→ " + s.touches, nw + 5, err.dim);
  }

  const results = [];
  const wired = new Set(); // agents that got a new MCP server: to restart
  let stopped = false;
  for (const [i, s] of steps.entries()) {
    if (stopped) { results.push({ s, r: "not run" }); continue; }
    say(""); say(rule(`Step ${i + 1}/${steps.length} · ${s.title}`));
    const tool = cat.byId[s.tool];
    const name = tool?.name ?? s.tool;
    const m = s.kind === "install" ? MSG.install(s.check?.match(/^command -v\s+(\S+)/)?.[1] ?? tool?.cli?.bin ?? bin(s.run ?? name)) : s.kind === "login" ? MSG.login(name) : MSG.other();

    if (!s.run) { // a note: something to do by hand
      say(`  ${err.yellow("!")} ${err.bold("To do by hand")}`);
      para(s.note ?? s.title);
      results.push({ s, r: "manual" });
      continue;
    }

    // MCP: one command per agent; only those not wired yet run.
    if (s.kind === "mcp") {
      const cmds = s.run.split(/\s*&&\s*/);
      // Agents whose MCP config lmstfy reads are checked for real; for the others (copilot…), the exit code tells.
      const readable = (client) => Boolean(tool && MCP_CLIENTS[client]);
      const has = (client) => readable(client) && mcpMatches(tool, mcpConfigured(det.root), params[s.tool] ?? {}).some((x) => x.split(":")[0] === client);
      // A recipe prepared on another machine may name agents that are not installed here: skipped, not failed.
      const absent = cmds.filter((c) => prog(c) && prog(c) !== "lmstfy" && !which(prog(c)));
      if (absent.length) say(`  ${err.dim(`· ${absent.map(CLIENT_OF).join(", ")} not installed here: skipped`)}`);
      const left = cmds.filter((c) => !absent.includes(c) && !has(CLIENT_OF(c)));
      if (!left.length && absent.length === cmds.length) { results.push({ s, r: "skipped", why: `${absent.map(CLIENT_OF).join(", ")} not installed` }); continue; }
      const wiredHere = cmds.filter((c) => !absent.includes(c) && !left.includes(c));
      if (wiredHere.length) say(`  ${err.green("✓")} Already wired to ${wiredHere.map(CLIENT_OF).join(", ")}`);
      if (!left.length) { results.push({ s, r: "already" }); continue; }
      say(`  ${err.bold("What happens")}`);
      para(`Adds the MCP server to ${left.map((c) => (MCP_CLIENTS[CLIENT_OF(c)] ? `${CLIENT_OF(c)} → ${MCP_CLIENTS[CLIENT_OF(c)]}` : CLIENT_OF(c))).join(", ")}. Nothing else changes.`);
      // Codex starts the OAuth sign-in as soon as a remote server is added, and waits for it.
      const codexNow = /oauth/.test(tool?.mcp?.auth ?? "") && left.some((c) => CLIENT_OF(c) === "codex");
      const hint = codexNow ? `${(s.hint ?? "").replace(/^Nothing to type now\. /, "")} Codex asks right away: it prints a link (a browser tab may open) — approve there and it carries on by itself; or press Ctrl-C to do it later with \`codex mcp login ${/mcp add (\S+)/.exec(left.find((c) => CLIENT_OF(c) === "codex"))?.[1] ?? "<name>"}\` (the server stays added).`.trim() : s.hint;
      if (hint) { say(`  ${err.bold("What you will do")}`); para(hint); }
      for (const c of left) say(`  ${err.dim("$")} ${c}`);
      const a = ask(yes);
      if (a === "q" || a === "eof") { stopped = true; results.push({ s, r: "not run" }); if (a === "eof") say(`  ${err.yellow("!")} No answer (input closed): stopped. ${err.dim("--yes runs every step without asking.")}`); continue; }
      if (a === "n") { say(`  ${err.dim("· skipped")}`); results.push({ s, r: "skipped" }); continue; }
      const bad = [];
      for (const c of left) {
        const who = CLIENT_OF(c);
        const r = runAttached(c, det.root, who);
        if (readable(who) ? has(who) : r.ok) { say(`  ${err.green("✓")} ${who}: MCP server added`); wired.add(who); }
        else { say(`  ${err.red("✗")} ${who}: not added (${r.ok ? "the command succeeded, but its MCP config does not list the server" : r.why}) — retry: ${err.bold(c)}`); bad.push(c); }
      }
      results.push(bad.length ? { s, r: "failed", retry: bad.join(" && ") } : { s, r: "done" });
      continue;
    }

    // Signing in needs the CLI: if it is not there yet (its install step was skipped or failed), say so plainly.
    if (s.kind !== "install" && needs(s, tool) && !which(needs(s, tool))) {
      say(`  ${err.yellow("!")} ${err.bold(`${tool?.cli?.app ?? needs(s, tool)} is not installed yet`)}`);
      para(`${s.kind === "login" ? "You cannot sign in without it. " : ""}Install it first${tool?.cli?.install?.other ? ` (${tool.cli.install.other})` : ""}, then run lmstfy apply again.`);
      results.push({ s, r: "skipped", why: `needs ${tool?.cli?.app ?? needs(s, tool)}` });
      continue;
    }
    const chk = s.check && !unfilled(s.check) ? s.check : null;
    // A sign-in needs the person: with --yes and no terminal (a script, CI), it would wait forever.
    const unattended = yes && !process.stdin.isTTY && s.kind === "login";
    if (chk) {
      const before = await check(chk, det.root, m.checking);
      if (before) { say(`  ${err.green("✓")} ${m.already}`); results.push({ s, r: "already" }); continue; }
      if (before === null) say(`  ${err.yellow("!")} ${err.dim("could not tell (the check took more than 15 s): carrying on")}`);
    }
    if (unattended) {
      say(`  ${err.yellow("!")} Signing in needs you: skipped (--yes without a terminal). Run ${err.bold(`lmstfy apply --tool ${s.tool}`)} in a terminal.`);
      results.push({ s, r: "skipped", why: "needs you, in a terminal" });
      continue;
    }
    if (s.kind === "login") {
      say(`  ${err.bold("What happens")}`);
      para(`${tool?.cli?.app ?? bin(s.run)} signs you in to ${name}${params[s.tool]?.host ? ` (${params[s.tool].host})` : ""} and keeps the token in its own config; lmstfy never sees it.`);
    } else if (s.touches) { say(`  ${err.bold("What happens")}`); para(s.touches.charAt(0).toUpperCase() + s.touches.slice(1) + "."); }
    if (s.hint) { say(`  ${err.bold("What you will do")}`); para(s.hint); }
    say(`  ${err.dim("$")} ${s.run}`);
    const a = ask(yes);
    if (a === "q" || a === "eof") { stopped = true; results.push({ s, r: "not run" }); if (a === "eof") say(`  ${err.yellow("!")} No answer (input closed): stopped. ${err.dim("--yes runs every step without asking.")}`); continue; }
    if (a === "n") { say(`  ${err.dim("· skipped")}`); results.push({ s, r: "skipped" }); continue; }
    const r = runAttached(s.run, det.root, bin(s.run));
    let ok = r.ok;
    if (chk) {
      const after = s.wait && r.ok ? await waitFor(chk, det.root, `Waiting for you in ${tool?.cli?.app ?? name} (Ctrl-C to go on without)`) : await check(chk, det.root, m.checking);
      ok = after === null ? r.ok : after;
    }
    if (ok) { say(`  ${err.green("✓")} ${m.ok}`); results.push({ s, r: "done" }); }
    else { say(`  ${err.red("✗")} ${m.ko}${r.ok ? "" : ` (${r.why})`} — retry: ${err.bold(s.run)}`); results.push({ s, r: "failed", retry: s.run }); }
  }

  // Summary.
  say(""); say(rule("Summary"));
  const icon = { done: err.green("✓"), already: err.green("✓"), skipped: err.dim("·"), failed: err.red("✗"), manual: err.yellow("!"), "not run": err.dim("·") };
  const label = { done: "done", already: "already done", skipped: "skipped", failed: "failed", manual: "to do by hand", "not run": "not run (stopped)" };
  const tw = Math.min(56, Math.max(...results.map((x) => x.s.title.length)));
  for (const x of results) {
    const t = x.s.title.length > tw ? x.s.title.slice(0, tw - 1) + "…" : x.s.title.padEnd(tw);
    say(`  ${icon[x.r]} ${t}  ${err.dim(label[x.r] + (x.why ? ` (${x.why})` : ""))}`);
    if (x.retry) say(`    ${err.dim("retry:")} ${x.retry}`);
  }
  const n = (k) => results.filter((x) => k.includes(x.r)).length;
  say(""); say(`  ${[`${n(["done", "already"])} done`, `${n(["skipped", "not run"])} skipped`, `${n(["failed"])} failed`, n(["manual"]) ? `${n(["manual"])} to do by hand` : null].filter(Boolean).join(err.dim(" · "))}`);
  const next = [];
  if (wired.size) next.push(`restart ${[...wired].join(", ")} so ${wired.size > 1 ? "they load" : "it loads"} the new MCP servers (the first call opens a browser to authorize)`);
  if (n(["failed"])) next.push(`fix what failed (retry commands above), then ${err.bold("lmstfy apply")} again — what is done is skipped`);
  else if (n(["skipped", "not run"])) next.push(`${err.bold("lmstfy apply")} again for what was skipped — what is done is skipped`);
  next.push(`${err.bold("lmstfy")} to check what is wired`);
  say(""); say(`  ${err.dim("Next:")} ${next[0]}`); for (const x of next.slice(1)) say(`        ${x}`);
  say("");
  return { code: n(["failed"]) ? 1 : 0, results: results.map((x) => ({ id: x.s.id, result: x.r })) };
}
