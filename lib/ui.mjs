// sdlc forge — shared terminal UI for Node ≥ 22 CLIs: fg-burn, fg-transcripts, lmstfy. Zero dependencies.
// Rules (see CONVENTIONS.md): everything for humans goes to stderr, stdout stays clean for data (table, --json);
// colours only on a terminal and never with NO_COLOR. Same behaviour as lib/ui.sh.
// Canonical copy: herdr-fg/lib/ui.mjs. build.sh copies it into each package — do not edit the copies.
import { readFileSync, writeFileSync, mkdirSync, renameSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";

export const BASE = process.env.SDLC_FORGE_BASE || "https://sdlc-forge.com";
const env = process.env;
const colorable = (s) => Boolean(s.isTTY) && !env.NO_COLOR && env.TERM !== "dumb";
const paint = (on) => {
  const c = (n) => (s) => (on ? `\x1b[${n}m${s}\x1b[0m` : String(s));
  return { bold: c(1), dim: c(2), green: c(32), red: c(31), yellow: c(33), cyan: c(36), orange: c("38;5;202") };
};
/** Colours for stdout (tables) and for stderr (steps, notices). */
export const out = paint(colorable(process.stdout));
export const err = paint(colorable(process.stderr));
export const tty = { out: Boolean(process.stdout.isTTY), err: Boolean(process.stderr.isTTY) };

/** --json asked, or stdout is not a terminal (piped into a script). */
export const wantJson = (argv = process.argv.slice(2)) => argv.includes("--json") || !tty.out;
export const printJson = (o) => process.stdout.write(JSON.stringify(o, null, 2) + "\n");

// Steps: on a terminal only (CLIs). Errors are always printed. `always()` turns steps on without a terminal.
let on = tty.err;
const say = (s) => { if (on) process.stderr.write(s + "\n"); };
const EL = tty.err ? "\r\x1b[2K" : "";
export const ui = {
  always() { on = true; },
  header: (sub) => { say(""); say(`  ${err.orange("▍")} ${err.bold("sdlc forge")} ${err.dim("·")} ${sub}`); say(""); },
  ok: (m) => say(`${EL}  ${err.green("✓")} ${m}`),
  skip: (m) => say(`${EL}  ${err.dim(`· ${m}`)}`),
  warn: (m) => say(`${EL}  ${err.yellow("!")} ${m}`),
  note: (m) => say(`    ${err.dim(m)}`),
  next: (m) => { say(""); say(`  ${err.dim("Next:")} ${m}`); },
  fail: (m, hint) => { process.stderr.write(`${EL}  ${err.red("✗")} ${m}\n`); if (hint) process.stderr.write(`    Try: ${hint}\n`); },
  /** Error, then exit (1 = failure, 2 = usage). */
  die: (m, hint, code = 1) => { ui.fail(m, hint); process.exit(code); },
};

const FRAMES = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
/** Spinner with seconds while async work runs: const s = spinner("Reading logs"); …; s.stop(true, "Read 3 logs"). */
export function spinner(label) {
  if (!on || !tty.err) return { stop: (ok = true, m = label) => (ok ? ui.ok(m) : ui.fail(m)), update() {} };
  const t0 = Date.now(); let i = 0;
  const draw = () => process.stderr.write(`${EL}  ${err.orange(FRAMES[i++ % 10])} ${label} ${err.dim(Math.floor((Date.now() - t0) / 1000) + "s")}`);
  draw(); const h = setInterval(draw, 100);
  return {
    update(l) { label = l; },
    stop(ok = true, m = label) { clearInterval(h); process.stderr.write(EL); ok ? ui.ok(m) : ui.fail(m); },
  };
}

const visible = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, "").length;
/** Readable table on stdout: table(rows, [{ key: "name", label: "Name" }, …]). The first column is bold. */
export function table(rows, cols) {
  const cell = (r, c) => String(c.format ? c.format(r[c.key], r) : r[c.key] ?? "—");
  const w = cols.map((c) => Math.max(visible(c.label), ...rows.map((r) => visible(cell(r, c)))));
  const pad = (s, n, last) => (last ? s : s + " ".repeat(Math.max(0, n - visible(s))));
  const line = (vals, head) => "  " + vals.map((v, i) => {
    const s = pad(v, w[i], i === vals.length - 1);
    return head ? out.dim(s) : i === 0 ? out.bold(s) : s;
  }).join("   ");
  const lines = [line(cols.map((c) => c.label.toUpperCase()), true), ...rows.map((r) => line(cols.map((c) => cell(r, c))))];
  process.stdout.write(lines.join("\n") + "\n");
}

/** 1 if a > b, 0 if equal, -1 if a < b — numeric fields left to right, leading "v" ignored. */
export function cmpVersion(a, b) {
  const f = (v) => String(v).replace(/^v/, "").split(/[^0-9]+/).map((x) => Number(x) || 0);
  const x = f(a), y = f(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

/** Version of a package: the VERSION file next to the script (written by build.sh), else "dev". */
export function packageVersion(dirUrl) {
  try { return readFileSync(new URL("VERSION", dirUrl), "utf8").trim() || "dev"; } catch { return "dev"; }
}

const cacheFile = (tool) => join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "sdlc-forge", `${tool}.update-check`);

/**
 * Passive update check, at most once a day, never blocking: reads ~/.cache/sdlc-forge/<tool>.update-check
 * (line 1 = time of last check, line 2 = latest version seen); when older than a day, a detached process refreshes it
 * from sdlc-forge.com/<tool>/version (3 s max, silent). The notice comes from the cache, on a terminal only.
 * Off with SDLC_FORGE_QUIET=1, in CI, or when stdout/stderr is not a terminal.
 */
export function updateNotice(tool, current, cmd = tool) {
  try {
    if (!tty.out || !tty.err || env.SDLC_FORGE_QUIET || env.CI || !current || current === "dev") return;
    const file = cacheFile(tool);
    let ts = 0, latest = "";
    try { [ts, latest = ""] = readFileSync(file, "utf8").split("\n"); ts = Number(ts) || 0; } catch {}
    const now = Math.floor(Date.now() / 1000);
    if (now - ts >= 86400) {
      const code = `const [f,u,now,prev]=process.argv.slice(1);const fs=require("node:fs");
        (async()=>{let v=prev;try{const r=await fetch(u,{signal:AbortSignal.timeout(3000)});if(r.ok){const t=(await r.text()).split("\\n")[0].trim();if(/^[0-9A-Za-z.+-]+$/.test(t))v=t}}catch{}
        try{fs.mkdirSync(require("node:path").dirname(f),{recursive:true});fs.writeFileSync(f+".tmp",now+"\\n"+v+"\\n");fs.renameSync(f+".tmp",f)}catch{}})()`;
      spawn(process.execPath, ["-e", code, file, `${BASE}/${tool}/version`, String(now), latest], { detached: true, stdio: "ignore" }).unref();
    }
    if (latest && cmpVersion(latest, current) > 0)
      process.stderr.write(err.dim(`${cmd} ${latest} is available (you have ${current}) — run: `) + err.bold(`${cmd} update`) + "\n");
  } catch {}
}

/** After an install or update: « checked now, latest = this version ». */
export function markChecked(tool, version) {
  try { const f = cacheFile(tool); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f + ".tmp", `${Math.floor(Date.now() / 1000)}\n${version}\n`); renameSync(f + ".tmp", f); } catch {}
}

/**
 * `<command> update [--force]`: runs the tool's installer from the latest release with --update (the installer keeps
 * the options of the first install). Downloaded with curl (proxies, corporate CA), then run with sh. Exits with its code.
 */
export function selfUpdate(tool, args = []) {
  const dir = mkdtempSync(join(tmpdir(), "sdlc-forge-")), f = join(dir, "install.sh");
  const get = spawnSync("curl", ["-fsSL", "--max-time", "30", `${BASE}/${tool}/install.sh`, "-o", f], { stdio: ["ignore", "ignore", "inherit"] });
  if (get.status !== 0) { rmSync(dir, { recursive: true, force: true }); ui.die(`cannot reach ${BASE}/${tool}/install.sh`, "check your network or proxy, then retry"); }
  const r = spawnSync("sh", [f, "--update", ...args], { stdio: "inherit" });
  rmSync(dir, { recursive: true, force: true });
  process.exit(r.status ?? 1);
}
