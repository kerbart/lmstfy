import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { delimiter } from "node:path";
import { platform } from "node:os";

let cache = null;
export function loadCatalog() {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL("../catalog/tools.json", import.meta.url)), "utf8"));
  // Some command lines live inside an app (/Applications/….app), outside the PATH: their folders go at its end, for
  // lmstfy and what it runs. Added even when missing, so that a tool installed during `apply` is found right after.
  const dirs = raw.tools.flatMap((t) => t.cli?.dirs ?? []).filter((d) => !(process.env.PATH ?? "").split(delimiter).includes(d));
  if (dirs.length) process.env.PATH = [process.env.PATH, ...dirs].filter(Boolean).join(delimiter);
  // A sign-in command may differ per system.
  for (const t of raw.tools) if (t.cli?.login && typeof t.cli.login === "object") t.cli.login = t.cli.login[platform()] ?? null;
  raw.byId = Object.fromEntries(raw.tools.map((t) => [t.id, t]));
  return (cache = raw);
}
