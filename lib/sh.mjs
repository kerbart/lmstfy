import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { join, delimiter } from "node:path";
import { homedir } from "node:os";

// An app started from the Dock has neither ~/.local/bin nor Homebrew in its PATH.
const EXTRA = [join(homedir(), ".local/bin"), join(homedir(), ".local/share/node/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
process.env.PATH = [...new Set([...(process.env.PATH ?? "").split(delimiter), ...EXTRA])].filter(Boolean).join(delimiter);

export function sh(cmd, args, { timeout = 10000, cwd } = {}) {
  return new Promise((res) => {
    execFile(cmd, args, { timeout, cwd, maxBuffer: 8 << 20, env: { ...process.env, NO_COLOR: "1", GH_PROMPT_DISABLED: "1" } }, (err, stdout, stderr) =>
      res({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
  });
}

export function which(bin) {
  for (const d of process.env.PATH.split(delimiter)) {
    const p = join(d, bin);
    try { accessSync(p, constants.X_OK); return p; } catch {}
  }
  return null;
}
