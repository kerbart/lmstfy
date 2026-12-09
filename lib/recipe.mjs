// Agentic recipe: the deterministic detection and the base recipe go to a CLI agent, which settles ambiguities,
// fills in parameters and writes .lmstfy/recipe.json + recipe.md. The agent installs nothing: `lmstfy apply` runs
// the recipe, step by step. The agent's own output goes to .lmstfy/agent.log (the terminal shows a spinner).
import { mkdirSync, writeFileSync, readFileSync, existsSync, openSync, closeSync, statSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { loadCatalog } from "./catalog.mjs";
import { which } from "./sh.mjs";

/** In the order `auto` tries them. */
export const AGENTS = ["claude", "codex", "opencode", "agy", "gemini"];

export function buildPrompt(det, base) {
  const cat = loadCatalog();
  const ids = new Set(det.found.flatMap((f) => [f.id, f.via, ...(f.ambiguous ?? [])]).filter(Boolean));
  const tools = cat.tools.filter((t) => ids.has(t.id)).map(({ signals, ...t }) => t);
  return `You are lmstfy ("let me setup that for you"). Goal: the coding agents on this machine are wired to ALL the tools the team uses for this repository (forge, tickets, docs, CI, observability…), with as little friction as possible for the developer.

Repository: ${det.root}

You can run \`lmstfy\` (read-only):
- \`lmstfy detect --json\`: the detection below, again;
- \`lmstfy catalog [id] --json\`: the catalogue of known tools (CLI, MCP, sign-in commands, sign-in hints);
- \`lmstfy check <id>… --json\`: state of a tool (CLI installed, signed in, MCP wired);
- \`lmstfy validate\`: checks \`.lmstfy/recipe.json\` once written (run it).
You may also read the repository's files and run read-only git commands. Run one simple command at a time (no pipes, no `&&`, no scripts): some agents only allow single read-only commands. Install nothing, sign in to nothing, read no token.

## Deterministic detection
\`\`\`json
${JSON.stringify(det, null, 1)}
\`\`\`

## Base recipe (generated without an agent)
\`\`\`json
${JSON.stringify(base, null, 1)}
\`\`\`

## Catalogue entries of the tools involved
\`\`\`json
${JSON.stringify(tools, null, 1)}
\`\`\`

## Work to do
1. Check the weak or ambiguous detections (\`confidence: low\`, \`ambiguous\`) in the repository (README, CONTRIBUTING, PR templates, docs/, CODEOWNERS, git history). Settle them (e.g. ABC-123 keys: Jira, Linear or YouTrack?) and say what you rely on.
2. Fill in the missing parameters when the repository gives them: Atlassian site, Jira project keys, self-hosted GitLab host, Azure DevOps organisation, Datadog region…
3. Drop what does not help the developer (noise); add what is missing if the repository clearly shows it and the catalogue knows it.
4. Order: forge, then tickets, docs, CI, the rest. A shared connection (Atlassian: Jira + Confluence) appears once.
5. Write TWO files, and nothing else:
   - \`.lmstfy/recipe.json\`: same schema as the base recipe ({version, root, generated_by, context, steps:[{id, tool, kind: install|login|mcp|config|note, title, run, check?, touches?, hint?, note?}]}), \`generated_by\` = your agent name. \`run\` is a non-destructive shell command, run as is after the developer confirms (null for a plain note). \`check\` is a command that exits 0 when the step is already done (e.g. the CLI's auth status). \`touches\` says in a few words what the step changes (account, config file). \`hint\` is one or two sentences telling the developer what THEY will have to do while it runs (questions to answer, browser tab, where to create a token and with which scopes) — keep the catalogue's login_hint when there is one. For OpenCode keep \`lmstfy opencode-mcp …\`.
   - \`.lmstfy/recipe.md\`: in English, short, for the developer: what was found (with the evidence), what will be done, what they must do by hand (e.g. ask a Slack admin to approve the app), then "lmstfy apply" to run it.
If your tools do not let you write files, put both files in your final answer instead — recipe.json in a \`\`\`json fenced block, recipe.md in a \`\`\`markdown fenced block — and lmstfy writes them.
End with a one-line summary.`;
}

function agentArgv(agent, prompt) {
  switch (agent) {
    case "claude": return ["claude", ["-p", prompt, "--permission-mode", "acceptEdits", "--allowedTools", "Read", "Grep", "Glob", "Write(.lmstfy/**)", "Edit(.lmstfy/**)", "Bash(lmstfy:*)", "Bash(git log:*)", "Bash(git remote:*)", "Bash(ls:*)"]];
    case "codex": return ["codex", ["exec", "--skip-git-repo-check", "-s", "workspace-write", prompt]];
    case "opencode": return ["opencode", ["run", prompt]];
    // Headless agy denies any shell command line it cannot match to an allow rule (pipes, `||`…) and then stops:
    // no shell at all, it reads files with its own tools and gives the recipe in its answer (lmstfy writes it).
    case "agy": return ["agy", ["-p", prompt + "\n\nIn this session you cannot run shell commands: read files with your file tools, the detection above is current. Give both files in your final answer as fenced blocks.",
      "--mode", "accept-edits", "--settings", JSON.stringify({ permissions: { deny: ["command"] } })]];
    case "gemini": return ["gemini", ["-p", prompt, "--approval-mode", "auto_edit"]];
    default: throw new Error(`unknown agent: ${agent} (one of: auto, ${AGENTS.join(", ")})`);
  }
}

export function pickAgent(wanted) {
  if (wanted && wanted !== "auto") {
    if (!AGENTS.includes(wanted)) throw new Error(`unknown agent: ${wanted} (one of: auto, ${AGENTS.join(", ")})`);
    if (!which(wanted)) throw new Error(`${wanted} is not installed (not in the PATH)`);
    return wanted;
  }
  const env = process.env.LMSTFY_AGENT;
  return [env, ...AGENTS].filter((a) => a && AGENTS.includes(a)).find((a) => which(a)) ?? null;
}

/** Runs the agent in the repository (output → .lmstfy/agent.log), resolves when it exits or after `timeout` ms. */
export async function runAgent(det, base, agent, { timeout = 15 * 60_000 } = {}) {
  const dir = join(det.root, ".lmstfy");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "detect.json"), JSON.stringify(det, null, 2));
  writeFileSync(join(dir, "plan.json"), JSON.stringify(base, null, 2));
  const file = join(dir, "recipe.json"), log = join(dir, "agent.log");
  const mtime = () => { try { return statSync(file).mtimeMs; } catch { return 0; } };
  const before = mtime();
  const [cmd, args] = agentArgv(agent, buildPrompt(det, base));
  const fd = openSync(log, "w");
  const code = await new Promise((res) => {
    const p = spawn(cmd, args, { cwd: det.root, stdio: ["ignore", fd, fd], env: { ...process.env, NO_COLOR: "1" } });
    const t = setTimeout(() => { p.kill("SIGTERM"); res("timeout"); }, timeout);
    p.on("error", () => { clearTimeout(t); res("error"); });
    p.on("exit", (c) => { clearTimeout(t); res(c); });
  });
  closeSync(fd);
  let recipe = null;
  try { recipe = JSON.parse(readFileSync(file, "utf8")); } catch {}
  // The agent could not write (untrusted folder, headless permissions): the files may be in its answer.
  if (!(recipe && Array.isArray(recipe.steps) && mtime() !== before)) {
    let text = ""; try { text = readFileSync(log, "utf8"); } catch {}
    const fromLog = extract(text);
    if (fromLog.recipe) {
      recipe = { ...fromLog.recipe, generated_by: fromLog.recipe.generated_by ?? agent };
      writeFileSync(file, JSON.stringify(recipe, null, 2));
      if (fromLog.md) writeFileSync(join(dir, "recipe.md"), fromLog.md);
    }
  }
  if (!(recipe && Array.isArray(recipe.steps) && mtime() !== before)) {
    // No new recipe: an earlier one is kept as is, otherwise the base recipe is written.
    if (!before || !recipe) writeFileSync(file, JSON.stringify({ ...base, generated_by: `lmstfy plan (fallback: ${agent} did not write a valid recipe)` }, null, 2));
    return { ok: false, kept: Boolean(before && recipe), code, file, log };
  }
  return { ok: true, code, file, log, recipe, md: existsSync(join(dir, "recipe.md")) ? join(dir, "recipe.md") : null };
}

/** The last ```json block holding a recipe ({steps: [...]}) and the last ```markdown block of an agent's answer. */
export function extract(text) {
  let recipe = null, md = null;
  for (const m of text.matchAll(/```(json|markdown|md)[^\n]*\n([\s\S]*?)\n```/g)) {
    if (m[1] === "json") { try { const r = JSON.parse(m[2]); if (Array.isArray(r?.steps)) recipe = r; } catch {} }
    else md = m[2] + "\n";
  }
  return { recipe, md };
}

/** Last lines of the agent's log, for an error message. */
export function logTail(log, n = 5) {
  try { return readFileSync(log, "utf8").trimEnd().split("\n").slice(-n); } catch { return []; }
}
