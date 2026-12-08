// Tuile « lmstfy » (let me setup that for you) : les outils que le dépôt du terminal actif utilise
// (forge, tickets, docs, CI…), et s'ils sont installés, connectés et branchés aux agents.
// La détection est déterministe (`lmstfy detect --json`, lecture seule). « Préparer » ouvre un onglet où un agent
// écrit la recette ; « Brancher » l'exécute étape par étape, avec confirmation. Un clic sur une ligne ne traite que cet outil.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, theme, window, checking, run, focused, spaces } from "herdr";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const HEAD = "Lexend Deca";
const MONO = "Roboto Mono";
// Une app lancée depuis le Dock n'a ni ~/.local/bin ni Homebrew dans son PATH.
const ENV = 'PATH="$HOME/.local/bin:$HOME/.local/share/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH; ';
const PAUSE = '; echo; echo "Terminé. Entrée pour fermer cet onglet."; read _';
const INSTALL = "curl -fsSL https://sdlc-forge.com/herdr/lmstfy.sh | sh";
const LABEL = { forge: "Code", tracker: "Tickets", docs: "Docs", ci: "CI", chat: "Chat", observability: "Prod", quality: "Qualité", design: "Design", deploy: "Déploiement" };

// ok : tout est branché · part : détecté, il reste une étape · none : rien à brancher (signal seul)
function state(f) {
  const s = f.status ?? {};
  const todo = [];
  if (s.cli && !s.cli.installed) todo.push(`${s.cli.bin} à installer`);
  else if (s.cli && s.cli.auth !== "ok") todo.push(`${s.cli.bin} à connecter`);
  if (s.mcp && !s.mcp.configured.length) todo.push("MCP à brancher");
  if (!s.cli && !s.mcp) return { k: "none", text: f.via ? `via ${f.via}` : "—" };
  return todo.length ? { k: "part", text: todo.join(" · ") } : { k: "ok", text: "branché" };
}

export default class Lmstfy extends View {
  init(_props, cx) {
    this.d = null;        // sortie de lmstfy detect --json
    this.missing = false; // lmstfy absent du poste
    this.error = null;
    this.busy = false;
    this.key = null;
    if (checking()) return;
    let ticks = 0;
    cx.timer.every(4000, (cx) => {
      if (window()?.visible === false) return;
      ticks += 1;
      if (this.targetKey() !== this.key || ticks % 30 === 0) this.refresh(cx);
    });
    this.refresh(cx);
  }

  target() {
    const sp = spaces().find((s) => s.active);
    return { cwd: focused()?.cwd ?? sp?.folder ?? null, machine: sp?.machine ?? null };
  }
  targetKey() { const t = this.target(); return `${t.machine ?? ""}|${t.cwd ?? ""}`; }

  refresh(cx) {
    if (this.busy) return;
    const { cwd, machine } = this.target();
    this.key = this.targetKey();
    if (!cwd) { this.d = null; cx.notify(); return; }
    this.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", ENV + 'command -v lmstfy >/dev/null || exit 127; exec lmstfy detect --json "$1"', "sh", cwd], { on: machine ?? undefined, timeout: 60000 });
        this.missing = r.code === 127;
        if (!this.missing && r.code !== 0) throw new Error((r.stderr || "lmstfy a échoué").trim().split("\n").pop());
        this.d = this.missing ? null : JSON.parse(r.stdout);
        this.error = null;
      } catch (e) { this.error = e instanceof Error ? e.message : String(e); }
      this.busy = false; cx.notify();
    });
  }

  tab(name, cmd) {
    run("tab.new", { name, folder: this.d?.root ?? this.target().cwd, argv: ["sh", "-c", ENV + cmd + PAUSE] });
  }

  button(t, id, label, primary, action) {
    return div().id(id).px(12).h(28).flex().items_center().justify_center().rounded(6).text_size(12).font_family(HEAD).font_semibold()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.88)))
      .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.border_color(t.accent)))
      .on_click(action).child(label);
  }

  row(t, f) {
    const st = state(f);
    const color = st.k === "ok" ? t.ansi2 : st.k === "part" ? t.ansi3 : t.dim;
    return h_flex().id(`lmstfy-${f.id}`).h(26).px(8).gap(8).items_center().rounded(6)
      .hover((s) => s.bg(t.surface))
      .tooltip(`${f.name} · ${f.confidence}\n${f.evidence.join("\n")}${st.k === "part" ? "\nclic : brancher cet outil" : ""}`)
      .when(st.k === "part", (el) => el.on_click(() => this.tab(`lmstfy ${f.id}`, `lmstfy apply --tool ${f.id}`)))
      .child(div().size(7).rounded(4).flex_none().bg(color))
      .child(div().flex_none().w(62).text_size(10).font_family(MONO).text_color(t.dim).truncate().child(LABEL[f.category] ?? f.category))
      .child(div().flex_1().min_w(0).text_size(11.5).truncate().child(f.name))
      .child(div().flex_none().text_size(10).font_family(MONO).text_color(st.k === "part" ? t.ansi3 : t.dim).child(st.text));
  }

  body(t) {
    const text = (c, v) => div().px(14).text_size(11.5).text_color(c).child(v);
    if (this.missing) return [text(t.muted, "lmstfy n'est pas installé."),
      h_flex().px(14).child(this.button(t, "lmstfy-install", "Installer", true, () => this.tab("lmstfy install", INSTALL)))];
    if (this.error) return [text(t.ansi1, this.error)];
    const d = this.d;
    if (!d) return [text(t.dim, this.target().cwd ? "Relevé en cours…" : "Aucun terminal actif.")];
    if (d.skipped === "home") return [text(t.dim, "C'est ton dossier personnel : ouvre un projet pour voir ses outils.")];
    if (!d.found.length) return [text(t.dim, d.git ? "Aucun outil détecté dans ce dépôt." : "Pas un dépôt git.")];
    const todo = d.found.filter((f) => state(f).k === "part").length;
    return [
      v_flex().id("lmstfy-list").flex_1().min_h(0).px(6).overflow_y_scrollbar().children(d.found.map((f) => this.row(t, f))),
      h_flex().px(14).pt(6).gap(8).flex_none().items_center()
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.muted).truncate().child(todo ? `${todo} à brancher` : "Tout est branché ✓"))
        .child(this.button(t, "lmstfy-recipe", "Préparer", false, () => this.tab("lmstfy recette", "lmstfy recipe")))
        .when(todo > 0, (el) => el.child(this.button(t, "lmstfy-apply", "Brancher", true, () => this.tab("lmstfy", "lmstfy apply")))),
    ];
  }

  render() {
    const t = theme();
    const d = this.d;
    return v_flex().size_full().bg(t.chrome).text_color(t.foreground).pb(10)
      .child(h_flex().id("lmstfy-head").h(38).px(14).gap(8).flex_none().items_center()
        .tooltip("Let me setup that for you · clic : relever")
        .on_click((_e, cx) => this.refresh(cx))
        .child(div().text_size(10.5).font_family(MONO).font_semibold().text_color(t.accent).child("LMSTFY"))
        .when(Boolean(d?.root), (el) => el.child(div().flex_1().min_w(0).text_size(10.5).font_family(MONO).text_color(t.dim).truncate().child(d.root.split("/").pop())))
        .when(!d?.root, (el) => el.child(div().flex_1()))
        .child(div().text_size(11).text_color(t.dim).when(this.busy, (el) => el.frames(SPIN, 90)).when(!this.busy, (el) => el.child("↻"))))
      .children(this.body(t));
  }
}
