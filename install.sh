#!/bin/sh
# lmstfy — installation : le CLI dans ~/.local/bin, la tuile dans Herdr (si présent), le serveur MCP pour les agents.
#   ./install.sh            depuis un clone
#   curl -fsSL https://sdlc-forge.com/herdr/lmstfy.sh | sh
#   --no-mod    sans la tuile Herdr      --no-mcp   sans brancher `lmstfy mcp` aux agents
set -eu
NO_MOD=0; NO_MCP=0
for a in "$@"; do case "$a" in --no-mod) NO_MOD=1 ;; --no-mcp) NO_MCP=1 ;; esac; done
PATH="$HOME/.local/bin:$HOME/.local/share/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH

ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }

command -v node >/dev/null 2>&1 || { echo "lmstfy a besoin de Node.js ≥ 22 (https://nodejs.org)"; exit 1; }
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || { echo "Node.js ≥ 22 requis (trouvé $(node -v))"; exit 1; }

SRC=$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)
if [ ! -f "$SRC/bin/lmstfy.mjs" ]; then
  # Lancé par curl | sh : on récupère l'archive.
  SRC="$HOME/.local/share/lmstfy"
  rm -rf "$SRC.tmp" && mkdir -p "$SRC.tmp"
  # L'archive est publiée avec herdr-fg ; sa somme SHA-256 est vérifiée avant extraction (LMSTFY_SHA256 pour l'imposer).
  BASE=${LMSTFY_BASE:-https://sdlc-forge.com/herdr}
  curl -fsSL "$BASE/lmstfy.tar.gz" -o "$SRC.tmp/lmstfy.tar.gz"
  want=${LMSTFY_SHA256:-$(curl -fsSL "$BASE/SHA256SUMS" | sed -n 's/^\([0-9a-f]\{64\}\)  lmstfy\.tar\.gz$/\1/p')}
  got=$( (sha256sum "$SRC.tmp/lmstfy.tar.gz" 2>/dev/null || shasum -a 256 "$SRC.tmp/lmstfy.tar.gz") | cut -d' ' -f1)
  [ -n "$want" ] && [ "$got" = "$want" ] || { echo "Somme SHA-256 de lmstfy.tar.gz incorrecte ou introuvable (attendue ${want:-?}, obtenue $got)" >&2; rm -rf "$SRC.tmp"; exit 1; }
  ok "lmstfy.tar.gz vérifié (SHA-256 $got)"
  tar -xzf "$SRC.tmp/lmstfy.tar.gz" -C "$SRC.tmp" --strip-components=1 && rm "$SRC.tmp/lmstfy.tar.gz"
  rm -rf "$SRC" && mv "$SRC.tmp" "$SRC"
fi
chmod +x "$SRC/bin/lmstfy.mjs"
mkdir -p "$HOME/.local/bin"
ln -sf "$SRC/bin/lmstfy.mjs" "$HOME/.local/bin/lmstfy"
ok "lmstfy $(lmstfy --version) → ~/.local/bin/lmstfy"

if [ "$NO_MOD" = 0 ]; then
  DST=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
  if [ -d "$DST" ]; then
    mkdir -p "$DST/mods" && rm -rf "$DST/mods/lmstfy" && cp -R "$SRC/mod/lmstfy" "$DST/mods/lmstfy"
    ok "tuile Herdr → $DST/mods/lmstfy"
    command -v herdr-app >/dev/null 2>&1 && { herdr-app check "$DST/mods/lmstfy" >/dev/null 2>&1 || warn "herdr-app check a signalé un souci"; }
    echo '    à déclarer dans le layout : { "id": "lmstfy", "type": "block", "size": { "px": 220 }, "content": { "mod": "lmstfy" } }'
  else
    warn "Herdr absent : tuile non installée"
  fi
fi

if [ "$NO_MCP" = 0 ]; then
  BIN="$HOME/.local/bin/lmstfy"
  command -v claude >/dev/null 2>&1 && { claude mcp add --scope user lmstfy -- "$BIN" mcp >/dev/null 2>&1 && ok "MCP lmstfy → Claude Code" || ok "MCP lmstfy déjà dans Claude Code"; }
  for c in codex slingdex; do
    command -v "$c" >/dev/null 2>&1 && { "$c" mcp add lmstfy -- "$BIN" mcp >/dev/null 2>&1 && ok "MCP lmstfy → $c" || warn "MCP lmstfy : à ajouter à $c"; }
  done
  if command -v opensling >/dev/null 2>&1 || command -v opencode >/dev/null 2>&1; then lmstfy opencode-mcp lmstfy -- "$BIN" mcp >/dev/null && ok "MCP lmstfy → opencode/opensling"; fi
fi
echo
echo "Dans un dépôt : lmstfy (ce qui est détecté) · lmstfy recipe (un agent prépare) · lmstfy apply (on branche)"
