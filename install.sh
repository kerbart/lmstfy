#!/bin/sh
# lmstfy — local install, from a clone or from the unpacked package: the command in ~/.local/bin, the Herdr tile
# (if Herdr is there), and `lmstfy mcp` registered with the agents found (claude, codex, opencode, agy, gemini).
# The public installer (curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh) downloads the release, then runs this.
#   ./install.sh                 command + tile + MCP
#   ./install.sh --no-mod        without the Herdr tile       --no-mcp   without registering the MCP server
#   ./install.sh --uninstall     removes the command, the tile it put, and the MCP entries
set -eu
NO_MOD=0; NO_MCP=0; UNINSTALL=0
for a in "$@"; do case "$a" in
  --no-mod) NO_MOD=1 ;; --no-mcp) NO_MCP=1 ;; --uninstall) UNINSTALL=1 ;;
  -h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "unknown option: $a (try: ./install.sh --help)" >&2; exit 2 ;;
esac; done
PATH="$HOME/.local/bin:$HOME/.local/share/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH

if [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then G=$(printf '\033[32m'); Y=$(printf '\033[33m'); R=$(printf '\033[31m'); N=$(printf '\033[0m'); else G=""; Y=""; R=""; N=""; fi
ok() { printf '  %s✓%s %s\n' "$G" "$N" "$1" >&2; }
warn() { printf '  %s!%s %s\n' "$Y" "$N" "$1" >&2; }
die() { printf '  %s✗%s %s\n' "$R" "$N" "$1" >&2; [ -n "${2:-}" ] && printf '    Try: %s\n' "$2" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

SRC=$(cd "$(dirname "$0")" && pwd)
BIN="$HOME/.local/bin/lmstfy"
DST=${HERDR_APP_HOME:-$HOME/.config/herdr-app}

if [ "$UNINSTALL" = 1 ]; then
  has claude && { claude mcp remove --scope user lmstfy >/dev/null 2>&1 || true; }
  has codex && { codex mcp remove lmstfy >/dev/null 2>&1 || true; }
  has agy && { agy mcp remove lmstfy >/dev/null 2>&1 || true; }
  has gemini && { gemini mcp remove --scope user lmstfy >/dev/null 2>&1 || true; }
  [ -x "$BIN" ] && { "$BIN" opencode-mcp lmstfy --remove >/dev/null 2>&1 || true; }
  ok "MCP server lmstfy removed from the agents (Claude Code, Codex, OpenCode, agy, Gemini CLI)"
  rm -f "$BIN"; ok "command removed from ~/.local/bin"
  [ -d "$DST/mods/lmstfy" ] && { rm -rf "${DST:?}/mods/lmstfy"; ok "Herdr tile removed"; }
  exit 0
fi

has node || die "lmstfy needs Node.js ≥ 22" "install it from https://nodejs.org, then run this again"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "lmstfy needs Node.js ≥ 22 (found $(node -v))" "update Node.js from https://nodejs.org"
[ -f "$SRC/bin/lmstfy.mjs" ] || die "bin/lmstfy.mjs not found next to install.sh" "curl -fsSL https://sdlc-forge.com/lmstfy/install.sh | sh"

chmod +x "$SRC/bin/lmstfy.mjs"
mkdir -p "$HOME/.local/bin"
ln -sf "$SRC/bin/lmstfy.mjs" "$BIN"
ok "$("$BIN" --version) → ~/.local/bin/lmstfy"

if [ "$NO_MOD" = 0 ]; then
  if [ -d "$DST" ]; then
    mkdir -p "$DST/mods" && rm -rf "$DST/mods/lmstfy" && cp -R "$SRC/mod/lmstfy" "$DST/mods/lmstfy"
    ok "Herdr tile → $DST/mods/lmstfy"
    has herdr-app && { herdr-app check "$DST/mods/lmstfy" >/dev/null 2>&1 || warn "herdr-app check reported a problem with the tile"; }
    echo '    add it to a layout: { "id": "lmstfy", "type": "block", "size": { "px": 220 }, "content": { "mod": "lmstfy" } }' >&2
  else
    warn "Herdr not found: no tile installed"
  fi
fi

if [ "$NO_MCP" = 0 ]; then
  done=""
  if has claude; then claude mcp get lmstfy >/dev/null 2>&1 || claude mcp add --scope user lmstfy -- "$BIN" mcp >/dev/null 2>&1 || true; done="$done Claude Code,"; fi
  if has codex; then codex mcp add lmstfy -- "$BIN" mcp >/dev/null 2>&1 && done="$done Codex," || warn "MCP server lmstfy: add it to Codex by hand (codex mcp add lmstfy -- $BIN mcp)"; fi
  if has opencode; then "$BIN" opencode-mcp lmstfy -- "$BIN" mcp >/dev/null 2>&1 && done="$done OpenCode," || warn "MCP server lmstfy: could not write ~/.config/opencode/opencode.json"; fi
  if has agy; then agy mcp add lmstfy "$BIN" mcp >/dev/null 2>&1 && done="$done agy," || warn "MCP server lmstfy: add it to agy by hand (agy mcp add lmstfy $BIN mcp)"; fi
  if has gemini; then gemini mcp add --scope user lmstfy "$BIN" mcp >/dev/null 2>&1 && done="$done Gemini CLI," || warn "MCP server lmstfy: add it to Gemini CLI by hand"; fi
  if [ -n "$done" ]; then ok "MCP server lmstfy →${done%,}"; else warn "no agent found (claude, codex, opencode, agy, gemini): MCP server not registered"; fi
fi
