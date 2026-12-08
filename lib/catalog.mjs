import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let cache = null;
export function loadCatalog() {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL("../catalog/tools.json", import.meta.url)), "utf8"));
  raw.byId = Object.fromEntries(raw.tools.map((t) => [t.id, t]));
  return (cache = raw);
}
