// Deterministic detection: what the repository uses (forge, tickets, docs, CI…), what is installed and signed in
// on this machine. Read-only: no token is read, only the CLIs' « status » commands run.
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { homedir } from "node:os";
import { sh, which } from "./sh.mjs";
import { loadCatalog } from "./catalog.mjs";

const CATS = ["forge", "tracker", "docs", "ci", "chat", "observability", "quality", "design", "deploy"];
const SKIP = new Set([".git", "node_modules", "vendor", "dist", "build", "target", ".venv", "venv", "__pycache__", ".next", ".terraform", ".gradle", ".idea", "coverage", "Pods"]);
const TEXT = /\.(md|mdx|markdown|txt|rst|adoc|ya?ml|json5?|toml|cfg|ini|properties|html?)$|^(CODEOWNERS|OWNERS|Jenkinsfile|Makefile)$/i;
const LOCK = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|go\.sum)$/;
const MANIFEST = /^(package\.json|requirements[\w.-]*\.txt|pyproject\.toml|Pipfile|go\.mod|Gemfile|pom\.xml|build\.gradle(\.kts)?|composer\.json|Cargo\.toml|\w+\.csproj)$/;
// « ABC-123 » ticket keys: usual false positives.
const NOT_KEYS = new Set(["UTF", "SHA", "ISO", "RFC", "CVE", "GHSA", "HTTP", "TLS", "SSL", "AES", "RSA", "MD", "WIP", "TODO", "COVID", "ES", "X", "V", "PEP", "JSR", "CWE", "GPL", "LGPL", "BSD", "MIT", "APACHE", "CC", "BY", "SA", "POSIX", "IEEE", "ECMA", "WCAG", "ARIA", "AB", "SC", "CU"]);

// Hidden folders: only those the catalogue reads (.github/, .gitlab/, .circleci/…) are walked. The others
// (.oh-my-zsh, .cache, .npm, .cargo…) hold other projects' code and docs: false positives.
function walk(root, maxDepth = 4, max = 6000, dots = new Set()) {
  const out = [];
  const go = (dir, rel, depth) => {
    if (out.length >= max) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= max) return;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP.has(e.name) || (e.name.startsWith(".") && !(rel === "" && dots.has(e.name)))) continue;
        out.push(r + "/");
        if (depth < maxDepth) go(join(dir, e.name), r, depth + 1);
      } else if (e.isFile()) out.push(r);
    }
  };
  go(root, "", 1);
  return out;
}

// « .github/workflows/ » is read from the root; « Chart.yaml », « k8s/ » or « *.tf » at any depth.
function fileMatch(paths, pattern) {
  if (pattern.startsWith("*.")) { const ext = pattern.slice(1); return paths.filter((p) => p.endsWith(ext)).slice(0, 3); }
  const anchored = pattern.replace(/\/$/, "").includes("/");
  return paths.filter((p) => p === pattern || (!anchored && (p.endsWith("/" + pattern)))).slice(0, 3);
}

export function parseRemote(url) {
  let m = /^(?:\w+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/.exec(url.trim());
  if (!m) return { url, host: null, path: null };
  let [, host, path] = m;
  host = host.toLowerCase().replace(/^ssh\./, "");
  const parts = path.replace(/^v3\//, "").replace(/^scm\//, "").split("/").filter(Boolean);
  const r = { url, host, path, owner: parts[0] ?? null, repo: parts.at(-1) ?? null };
  if (/dev\.azure\.com$/.test(host)) { r.org = parts[0]; r.project = parts[1]; }
  const vs = /^([\w-]+)\.visualstudio\.com$/.exec(host); if (vs) r.org = vs[1];
  return r;
}

const git = (root, args) => sh("git", ["-C", root, ...args], { timeout: 8000 });

async function repoInfo(root) {
  const top = await git(root, ["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) return { git: false, toplevel: root, remotes: [], log: "", branches: "" };
  const toplevel = top.stdout.trim();
  const [rem, br, log, branches] = await Promise.all([
    git(toplevel, ["remote", "-v"]),
    git(toplevel, ["branch", "--show-current"]),
    git(toplevel, ["log", "-n", "400", "--format=%s%n%b"]),
    git(toplevel, ["branch", "-a", "--format=%(refname:short)"]),
  ]);
  const seen = new Map();
  for (const line of rem.stdout.split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+\(fetch\)/.exec(line);
    if (m && !seen.has(m[1])) seen.set(m[1], { name: m[1], ...parseRemote(m[2]) });
  }
  return { git: true, toplevel, branch: br.stdout.trim() || null, remotes: [...seen.values()], log: log.stdout, branches: branches.stdout };
}

function scanRefs(text) {
  const keys = {};
  for (const m of text.matchAll(/(?<![\w./-])([A-Z][A-Z0-9]{1,9})-(\d{1,6})(?![\w-])/g)) {
    if (NOT_KEYS.has(m[1])) continue;
    keys[m[1]] = (keys[m[1]] ?? 0) + 1;
  }
  const count = (re) => (text.match(re) ?? []).length;
  return {
    keys: Object.fromEntries(Object.entries(keys).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 8)),
    hash: count(/(?:^|[\s(])(?:#|GH-|closes #|fixes #)\d+\b/gim),
    ab: count(/\bAB#\d+/g),
    sc: count(/\bsc-\d+\b/g),
    cu: count(/\bCU-[a-z0-9]{6,}\b/g),
  };
}

function readSafe(path, max = 200_000) {
  try { const st = statSync(path); if (st.size > max) return readFileSync(path, "utf8").slice(0, max); return readFileSync(path, "utf8"); } catch { return ""; }
}

// MCP servers already declared for the agents (name + raw config, to recognise the tool).
export function mcpConfigured(root) {
  const out = [];
  const add = (client, name, cfg) => out.push({ client, name, blob: `${name} ${JSON.stringify(cfg ?? "")}`.toLowerCase() });
  const json = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
  const home = homedir();
  const cj = json(join(home, ".claude.json"));
  for (const [n, c] of Object.entries(cj?.mcpServers ?? {})) add("claude", n, c);
  for (const [n, c] of Object.entries(cj?.projects?.[root]?.mcpServers ?? {})) add("claude", n, c);
  for (const [n, c] of Object.entries(json(join(root, ".mcp.json"))?.mcpServers ?? {})) add("claude:project", n, c);
  for (const [n, c] of Object.entries(json(join(root, ".vscode", "mcp.json"))?.servers ?? {})) add("vscode", n, c);
  for (const [n, c] of Object.entries(json(join(home, ".cursor", "mcp.json"))?.mcpServers ?? {})) add("cursor", n, c);
  for (const f of [join(home, ".config", "opencode", "opencode.json"), join(root, "opencode.json")]) {
    const mcp = json(f)?.mcp ?? {};
    // OpenCode 2: mcp.servers.<name>; OpenCode 1: mcp.<name>.
    for (const [n, c] of Object.entries({ ...mcp, ...(mcp.servers ?? {}) })) if (n !== "servers") add("opencode", n, c);
  }
  const toml = readSafe(join(home, ".codex", "config.toml"));
  for (const m of toml.matchAll(/^\[mcp_servers\.("?)([\w.-]+)\1\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)) add("codex", m[2], m[3]);
  for (const [n, c] of Object.entries(json(join(home, ".gemini", "config", "mcp_config.json"))?.mcpServers ?? {})) add("agy", n, c);
  for (const [n, c] of Object.entries(json(join(home, ".gemini", "settings.json"))?.mcpServers ?? {})) add("gemini", n, c);
  for (const [n, c] of Object.entries(json(join(root, ".gemini", "settings.json"))?.mcpServers ?? {})) add("gemini:project", n, c);
  return out;
}

export function mcpMatches(tool, configured, params = {}) {
  if (!tool.mcp) return [];
  // A server whose URL depends on the host (self-hosted GitLab, Jenkins…) is wired only if that host is in its config:
  // a gitlab.com MCP server does not serve git.example.com.
  if (tool.mcp.url?.includes("{host}") && params.host) {
    const h = params.host.toLowerCase();
    return configured.filter((c) => c.blob.includes(h)).map((c) => `${c.client}:${c.name}`);
  }
  const needles = [tool.id, tool.via].filter(Boolean);
  const u = tool.mcp.url && !tool.mcp.url.includes("{") ? new URL(tool.mcp.url).host : null;
  if (u) needles.push(u);
  if (tool.mcp.command) needles.push(tool.mcp.command.split(/\s+/).find((w) => /^[@\w][\w./@-]*mcp|mcp[\w./-]*$/.test(w)) ?? "~");
  if (tool.mcp.url?.includes("atlassian")) needles.push("atlassian");
  return configured.filter((c) => needles.some((n) => n && n !== "~" && c.blob.includes(n.toLowerCase()))).map((c) => `${c.client}:${c.name}`);
}

/** `force`: ids to report even without evidence in the repository (`lmstfy apply --tool teams`). */
export async function detect(path, { checks = true, force = [] } = {}) {
  const root0 = resolve(path ?? ".");
  const catalog = loadCatalog();
  const repo = await repoInfo(root0);
  const root = repo.toplevel;
  // Outside a repository, the home folder (or /) is not a project: nothing to report, like ctxq refuses to index it.
  if (!repo.git && (root === resolve(homedir()) || root === "/")) {
    return { root, git: false, skipped: "home", branch: null, remotes: [], refs: scanRefs(""), found: [], mcp_configured: [], agents: await agentsPresent(), scanned: { files: 0, text: 0 } };
  }
  const dots = new Set(catalog.tools.flatMap((t) => t.signals?.files ?? []).filter((f) => f.startsWith(".")).map((f) => f.split("/")[0]));
  const paths = walk(root, 4, 6000, dots);
  const textFiles = paths.filter((p) => !p.endsWith("/") && TEXT.test(basename(p)) && !LOCK.test(p)).slice(0, 400);
  const corpus = textFiles.map((p) => readSafe(join(root, p))).join("\n");
  const manifests = paths.filter((p) => MANIFEST.test(basename(p)) && p.split("/").length <= 3).map((p) => readSafe(join(root, p))).join("\n");
  const urlText = corpus + "\n" + repo.log;
  const refs = scanRefs(repo.log + "\n" + repo.branches);
  const configured = mcpConfigured(root);

  const found = [];
  for (const t of catalog.tools) {
    const s = t.signals ?? {};
    const ev = [];
    const params = {};
    let score = 0;
    for (const r of repo.remotes) {
      if (r.host && (s.hosts ?? []).some((h) => new RegExp(h, "i").test(r.host))) {
        ev.push(`remote ${r.name} → ${r.host}/${r.path}`); score += 3;
        Object.assign(params, { host: r.host, owner: r.owner, repo: r.repo }, r.org ? { org: r.org, project: r.project } : {});
      }
    }
    for (const f of s.files ?? []) { const hit = fileMatch(paths, f); if (hit.length) { ev.push(`file ${hit.join(", ")}`); score += 2; } }
    const hosts = new Set();
    for (const u of s.urls ?? []) {
      const re = new RegExp(`https?://(${u})`, "gi");
      for (const m of urlText.matchAll(re)) { hosts.add(m[1].replace(/^https?:\/\//, "").split("/")[0].toLowerCase()); if (hosts.size > 4) break; }
    }
    if (hosts.size) { ev.push(`links to ${[...hosts].join(", ")}`); score += 2; params.host ??= [...hosts][0]; if (hosts.size > 1) params.hosts = [...hosts]; }
    const deps = (s.deps ?? []).filter((d) => manifests.includes(d));
    if (deps.length) { ev.push(`dependency ${deps.join(", ")}`); score += 1; }
    for (const kind of s.refs ?? []) {
      if (kind === "key" && Object.keys(refs.keys).length) { params.keys = Object.keys(refs.keys); if (score) ev.push(`ticket keys ${params.keys.join(", ")}`); }
      else if (kind !== "key" && refs[kind] >= 3) { ev.push(`${refs[kind]} ${kind === "hash" ? "#123" : kind} references in the history`); score += 1; }
    }
    if (!score) continue;
    found.push({ id: t.id, name: t.name, category: t.category, via: t.via ?? null, confidence: score >= 3 ? "high" : score >= 2 ? "medium" : "low", evidence: ev, params });
  }
  // A self-hosted forge found through its files (.gitlab-ci.yml, bitbucket-pipelines.yml…) while the remote's host
  // names no known forge (git.example.com): that host is the forge's.
  const forgeHost = (h) => catalog.tools.some((t) => t.category === "forge" && (t.signals?.hosts ?? []).some((x) => new RegExp(x, "i").test(h)));
  const origin = repo.remotes.find((r) => r.name === "origin") ?? repo.remotes[0];
  for (const f of found) {
    if (f.category !== "forge" || f.params.host || !origin?.host || forgeHost(origin.host)) continue;
    Object.assign(f.params, { host: origin.host, owner: origin.owner, repo: origin.repo });
    f.evidence.push(`remote ${origin.name} → ${origin.host}/${origin.path} (self-hosted, assumed)`);
  }
  for (const f of found) if (f.via && !f.params.host) { const forge = found.find((x) => x.id === f.via); if (forge?.params.host) f.params.host = forge.params.host; }
  // A sub-feature (Issues, CI…) only makes sense when its forge is there.
  for (let i = found.length - 1; i >= 0; i--) if (found[i].via && found[i].category !== "quality" && !found.some((f) => f.id === found[i].via)) found.splice(i, 1);

  // « ABC-123 » keys without an identified tool: Jira, Linear or YouTrack. The agent settles it.
  const keyTools = ["jira", "linear", "youtrack"];
  if (Object.keys(refs.keys).length && !found.some((f) => keyTools.includes(f.id))) {
    const keys = `ticket keys ${Object.entries(refs.keys).map(([k, n]) => `${k} (${n})`).join(", ")} in commits/branches`;
    const site = found.find((f) => /\.atlassian\.net$/.test(f.params.host ?? ""));
    found.push(site
      ? { id: "jira", name: "Jira (Atlassian)", category: "tracker", via: null, confidence: "medium", evidence: [keys, `same Atlassian site as ${site.name}: ${site.params.host}`], params: { host: site.params.host, keys: Object.keys(refs.keys) } }
      : { id: "jira", name: "Jira (assumed)", category: "tracker", via: null, confidence: "low", ambiguous: keyTools, evidence: [`${keys}, no link to the tool`], params: { keys: Object.keys(refs.keys) } });
  }
  for (const id of force) {
    const t = catalog.byId[id];
    if (t && !found.some((f) => f.id === id)) found.push({ id, name: t.name, category: t.category, via: t.via ?? null, confidence: "high", evidence: ["asked for with --tool"], params: {} });
  }
  found.sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category));

  if (checks) await Promise.all(found.map(async (f) => { f.status = await toolStatus(catalog.byId[f.id], f.params, configured); }));
  return {
    root, git: repo.git, branch: repo.branch, remotes: repo.remotes.map(({ name, url, host, owner, repo: r }) => ({ name, url, host, owner, repo: r })),
    refs, found, mcp_configured: configured.map((c) => `${c.client}:${c.name}`), agents: await agentsPresent(), scanned: { files: paths.length, text: textFiles.length },
    recipe: recipeInfo(root),
  };
}

/** The recipe prepared for this repository, if any: who wrote it and how many steps. */
export function recipeInfo(root) {
  try {
    const r = JSON.parse(readFileSync(join(root, ".lmstfy", "recipe.json"), "utf8"));
    return { file: ".lmstfy/recipe.json", generated_by: r.generated_by ?? null, steps: Array.isArray(r.steps) ? r.steps.length : 0 };
  } catch { return null; }
}

export const fill = (s, params = {}) => s?.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);
/** A {placeholder} is left (docker's « {{.Server.Version}} » is not one). */
export const unfilled = (s) => /(?<!\{)\{\w+\}(?!\})/.test(s ?? "");

export async function toolStatus(tool, params = {}, configured = null) {
  const lookup = tool.via && !tool.cli ? null : tool;
  const st = { cli: null, mcp: null };
  const cli = lookup?.cli;
  if (cli) {
    const bin = [cli.bin, ...(cli.alt_bins ?? [])].map((b) => ({ b, p: which(b) })).find((x) => x.p);
    st.cli = { bin: cli.bin, installed: Boolean(bin), path: bin?.p ?? null, auth: null };
    if (bin && cli.auth_check) {
      const cmd = fill(bin.b === cli.bin ? cli.auth_check : cli.auth_check.replace(cli.bin, bin.b), params);
      if (!unfilled(cmd)) { const r = await sh("sh", ["-c", cmd + " </dev/null"], { timeout: 10000 }); st.cli.auth = r.code === 0 ? "ok" : "missing"; }
    }
  }
  if (tool.mcp) st.mcp = { configured: mcpMatches(tool, configured ?? mcpConfigured(process.cwd()), params) };
  return st;
}

export async function agentsPresent() {
  return ["claude", "codex", "opencode", "agy", "gemini", "copilot", "cursor-agent"].filter((b) => which(b));
}

export { existsSync };
