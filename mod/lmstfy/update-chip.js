// sdlc forge — « update » chip for the Herdr tiles: tells the user, in Herdr, that a newer version is out.
// Same mechanism as the CLIs (lib/ui.mjs updateNotice, lib/ui.sh ui_update_notice, see CONVENTIONS.md « Updates »):
//   ~/.cache/sdlc-forge/<tool>.update-check — line 1 = epoch of the last check, line 2 = latest version seen —
//   refreshed at most once a day from https://sdlc-forge.com/<tool>/version (3 s max, failures are silent).
// Canonical copy: herdr-fg/lib/update-chip.js. build.sh copies it into every tile package (fg-lmstfy included) —
// never fetched at run time, do not edit the copies.
//
//   import { updateChip, tileVersion, commandVersion, tileCommand } from "./update-chip.js";
//   init(props, cx)  { this.up = updateChip({ tool: "burn", installed: () => tileVersion("fg-burn"),
//                                             command: () => tileCommand("burn", "fg-burn update") });
//                      if (!checking()) this.up.poll(cx); }
//   render()         { … header.children(this.up.render(t)) … }        // [] or [chip]
//
// Clicking the chip opens a tab running the update in a real terminal, then re-reads the installed version every
// few seconds for a while: once the installer has run (it rewrites the cache), the chip disappears.
import { div } from "gpui-kit";
import { exec, run, appHome, home, checking, spaces } from "herdr";

export const BASE = "https://sdlc-forge.com";
const DAY = 86400;
const PATHX = 'PATH="$HOME/.local/bin:$HOME/.local/share/node/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH';
const MONO = "Roboto Mono";
const ORANGE = "#ff5f00";

/** 1 if a > b, 0 if equal, -1 if a < b — numeric fields left to right, leading "v" ignored (= ui.mjs cmpVersion). */
export function cmpVersion(a, b) {
  const f = (v) => String(v).replace(/^v/, "").split(/[^0-9]+/).map((x) => Number(x) || 0);
  const x = f(a), y = f(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}

const sh = async (script, args = [], timeout = 10000) => {
  const r = await exec("sh", ["-c", script, "sh", ...args], { timeout });
  return r.code === 0 ? r.stdout : "";
};
const clean = (v) => { const s = String(v ?? "").split("\n")[0].trim(); return /^v?[0-9][0-9A-Za-z.+-]*$/.test(s) ? s.replace(/^v/, "") : ""; };

// Prints the latest version from the cache; refreshes it first when older than a day (unless $3 = "cached").
// Off with SDLC_FORGE_QUIET or CI, like the CLI notices.
const CHECK = `[ -n "\${SDLC_FORGE_QUIET:-}" ] || [ -n "\${CI:-}" ] && exit 0
c="\${XDG_CACHE_HOME:-$HOME/.cache}/sdlc-forge/$1.update-check"
ts=$(sed -n 1p "$c" 2>/dev/null); lv=$(sed -n 2p "$c" 2>/dev/null)
case "$ts" in ""|*[!0-9]*) ts=0 ;; esac
now=$(date +%s)
if [ "$3" != cached ] && [ $((now - ts)) -ge ${DAY} ]; then
  v=$(curl -fsS --max-time 3 "$2/$1/version" 2>/dev/null | head -n 1 | tr -d ' \\r')
  case "$v" in ""|*[!0-9A-Za-z.+-]*) v=$lv ;; esac
  mkdir -p "\${c%/*}" && printf '%s\\n%s\\n' "$now" "$v" >"$c.$$" && mv "$c.$$" "$c"; lv=$v
fi
printf '%s\\n' "$lv"`;

/** Version of a Herdr tile: its VERSION file (written by build.sh), "" if absent. */
export async function tileVersion(mod) {
  try { return clean(await sh('cat "$1" 2>/dev/null', [`${appHome()}/mods/${mod}/VERSION`])); } catch { return ""; }
}
/** Version of the herdr-fg layout (~/.local/share/herdr-fg/VERSION), "" if not installed. */
export async function layoutVersion() {
  try { return clean(await sh('cat "${HERDR_FG_DIR:-$HOME/.local/share/herdr-fg}/VERSION" 2>/dev/null')); } catch { return ""; }
}
/** Version printed by `<command> --version` (first version-looking word), "" if not installed. */
export async function commandVersion(command) {
  try {
    const out = await sh(`${PATHX}; command -v "$1" >/dev/null 2>&1 || exit 0; "$1" --version 2>/dev/null | head -n 1`, [command]);
    for (const w of out.split(/\s+/)) if (/^v?[0-9]+\.[0-9]/.test(w)) return w.replace(/^v/, "");
  } catch {}
  return "";
}

/**
 * The command that updates a tile, depending on how it got into Herdr:
 * installed on its own with --herdr (~/.config/sdlc-forge/installed/<tool>) → its own command (e.g. "fg-burn update");
 * brand installed on its own → "sdlc-forge update brand"; otherwise the tile came with the layout → "sdlc-forge update herdr".
 */
export async function tileCommand(tool, standalone) {
  try {
    const rec = await sh('f="${XDG_CONFIG_HOME:-$HOME/.config}/sdlc-forge/installed/$1"; [ -f "$f" ] && { echo yes; cat "$f"; }', [tool]);
    if (rec.startsWith("yes")) {
      if (tool === "brand") return "sdlc-forge update brand";
      if (/(^|\s)--herdr(\s|$)/.test(rec.slice(3))) return standalone;
    }
  } catch {}
  return "sdlc-forge update herdr";
}

/**
 * Opens a tab on this computer. tab.new goes to the shown space, which may live on another machine: then the first
 * local space is used, or a new one.
 */
export function localTab({ name, folder, ...rest }) {
  const all = spaces() ?? [], sp = all.find((s) => s.active && !s.machine) ?? all.find((s) => !s.machine);
  if (sp) run("tab.new", { name, folder, space: sp.id, ...rest });
  else run("space.new", { name, folder, machine: "", ...rest });   // "": this computer (default: the shown space's machine)
}

/** Tool behind an update command, for the fallback installer: "sdlc-forge update herdr" → herdr. */
const installerOf = (command, tool) => /^sdlc-forge update (\S+)/.exec(command)?.[1] ?? tool;

const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The script of the update tab: the command, then the installer directly if it failed (or is missing).
 *  HERDR_APP_HOME: the update goes to the Herdr folder of this window, not to the default one. */
export function updateScript(command, tool, dir = appHome()) {
  const t = installerOf(command, tool);
  return `${PATHX}
HERDR_APP_HOME=${quote(dir)}; export HERDR_APP_HOME
if ! { ${command}; }; then
  echo; echo "Trying the installer directly…"
  i=$(mktemp) && curl -fsSL ${BASE}/${t}/install.sh -o "$i" && sh "$i" --update
  r=$?; rm -f "$i"
else r=0; fi
echo; if [ "$r" -eq 0 ]; then echo 'Done. Press Enter to close.'; else echo "Not updated (exit code $r). Press Enter to close."; fi; read _`;
}

/**
 * updateChip({ tool, installed, command, label? })
 *   tool:      name on sdlc-forge.com (/<tool>/version) and of the cache file: herdr, burn, lmstfy…
 *   installed: () => version string (or a promise of one); "" = not installed → no chip.
 *   command:   update command, a string or () => string | Promise<string>.
 *   label:     name shown in the tooltip (default: tool).
 * Returns { poll(cx), check(cx, cached?), render(t) → [] | [chip], visible, latest, current, command }.
 */
export function updateChip({ tool, installed, command, label = tool }) {
  const st = {
    tool, latest: "", current: "", command: typeof command === "string" ? command : "", busy: false, watch: null,
    get visible() { return Boolean(this.current && this.latest && cmpVersion(this.latest, this.current) > 0); },

    /** One check: cache (refreshed when a day old), installed version, update command. */
    check(cx, cached = false) {
      if (checking() || this.busy) return;
      this.busy = true;
      cx.spawn(async (cx) => {
        const was = this.visible;
        try {
          const [latest, current, cmd] = await Promise.all([
            sh(CHECK, [tool, BASE, cached ? "cached" : ""], 8000).then(clean).catch(() => ""),
            Promise.resolve(installed()).then(clean).catch(() => ""),
            Promise.resolve(typeof command === "function" ? command() : command).catch(() => ""),
          ]);
          this.latest = latest; this.current = current; if (cmd) this.command = cmd;
        } catch {}
        this.busy = false;
        if (was !== this.visible) cx.notify();
      });
    },

    /** From init (after `if (checking()) return;`): checks now, then every hour (the fetch happens once a day). */
    poll(cx) {
      if (checking()) return;
      this.check(cx);
      cx.timer.every(3600000, (cx) => this.check(cx));
    },

    /** Opens a tab that runs the update, then re-checks every 5 s for 10 minutes (until the chip is gone). */
    update(cx) {
      if (!this.command) return;
      localTab({ name: `update ${label}`, folder: home(), argv: ["sh", "-c", updateScript(this.command, tool)] });
      this.watch?.cancel();
      let n = 0;
      this.watch = cx.timer.every(5000, (cx) => {
        this.check(cx, true);
        if (++n >= 120 || (n > 1 && !this.visible)) { this.watch?.cancel(); this.watch = null; }
      });
    },

    /** [] or [the chip]: put it in a header with `.children(up.render(t))`. */
    render(t) {
      if (!this.visible) return [];
      const accent = t?.accent || ORANGE;
      return [div().id(`fg-update-${tool}`).flex_none().px(6).h(17).flex().items_center().rounded(9)
        .bg(accent).text_color("#ffffff").text_size(10).font_family(MONO).font_semibold()
        .hover((s) => s.opacity(0.85))
        .tooltip(`${label} ${this.latest} is available (you have ${this.current}) — click to update`)
        .on_click((_e, cx) => { cx.stop_propagation(); this.update(cx); cx.notify(); })
        .child("update")];
    },
  };
  return st;
}
