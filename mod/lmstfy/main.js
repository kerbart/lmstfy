// « lmstfy » tile (let me setup that for you): the tools the repository of the active terminal uses (forge, tickets,
// docs, CI…), and whether they are installed, signed in and wired to the agents.
// Detection is deterministic (`lmstfy detect --json`, read-only). « Prepare » opens a tab where an agent writes the
// recipe; « Wire » runs it step by step in a terminal tab (real TTY: glab, gh… can ask their questions), asking before
// each step. A click on a row wires that tool alone. An « update » chip shows when a newer lmstfy is out.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, theme, window, checking, run, focused, spaces } from "herdr";
import { updateChip, commandVersion } from "./update-chip.js"; // copy of herdr-fg/lib/update-chip.js

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const HEAD = "Lexend Deca";
const MONO = "Roboto Mono";
// An app started from the Dock has neither ~/.local/bin nor Homebrew in its PATH.
const ENV = 'PATH="$HOME/.local/bin:$HOME/.local/share/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH; ';
const PAUSE = '; r=$?; echo; [ $r -eq 0 ] && echo "Done. Press Enter to close this tab." || echo "Stopped with exit code $r. Press Enter to close this tab."; read _';
// Downloaded first, then run: with « curl | sh » a failed download would look like a success.
const INSTALL = 'i=$(mktemp) && curl -fsSL https://sdlc-forge.com/lmstfy/install.sh -o "$i" && sh "$i"; r=$?; rm -f "$i"; (exit $r)';
const LABEL = { forge: "Code", tracker: "Tickets", docs: "Docs", ci: "CI", chat: "Chat", observability: "Errors", quality: "Quality", design: "Design", deploy: "Deploy" };
const TIP_PREPARE = "Prepare: an agent (claude, codex, opencode, agy or gemini) reads this repository and writes the recipe,\n.lmstfy/recipe.json + recipe.md — it settles ambiguities and fills in hosts and sites.\nNothing is installed or signed in. Opens in a tab.";
const TIP_WIRE = "Wire: runs the recipe in a terminal tab, step by step — install the CLIs, sign in\n(you answer the tool's questions, a browser tab may open), add the MCP servers to your agents.\nEach step says what you will do and asks Y/n/q first, then checks it worked.";

// ok: everything is wired · part: detected, a step is left · none: nothing to wire (signal only)
function state(f) {
  const s = f.status ?? {};
  const todo = [];
  if (s.cli && !s.cli.installed) todo.push(`install ${s.cli.bin}`);
  else if (s.cli && s.cli.auth === "missing") todo.push(`sign in (${s.cli.bin})`);
  if (s.mcp && !s.mcp.configured.length) todo.push("wire MCP");
  if (!s.cli && !s.mcp) return { k: "none", text: f.via ? `via ${f.via}` : "—" };
  return todo.length ? { k: "part", text: todo.join(" · ") } : { k: "ok", text: "wired" };
}

export default class Lmstfy extends View {
  init(_props, cx) {
    this.d = null;        // output of lmstfy detect --json
    this.missing = false; // lmstfy is not installed
    this.error = null;
    this.busy = false;
    this.key = null;
    // lmstfy installed on its own (sdlc-forge.com/lmstfy/install.sh) updates itself; the one the layout brought comes
    // with the layout's update (which keeps its MCP wired to the agent chosen then, and nothing else).
    const how = 'c="${XDG_CONFIG_HOME:-$HOME/.config}/sdlc-forge/installed/lmstfy"; [ -f "$c" ] && exit 0; [ -d "${HERDR_FG_DIR:-$HOME/.local/share/herdr-fg}" ] && exit 1; exit 0';
    this.up = updateChip({ tool: "lmstfy", installed: () => commandVersion("lmstfy"),
      command: async () => ((await exec("sh", ["-c", how])).code === 0 ? "lmstfy update" : "sdlc-forge update herdr") });
    if (checking()) return;
    this.up.poll(cx);
    let ticks = 0;
    cx.timer.every(4000, (cx) => {
      if (window()?.visible === false) return;
      ticks += 1;
      // After Prepare / Wire: look again every 20 s for 15 minutes, so the rows follow what the tab does.
      const watching = Date.now() < (this.watchUntil ?? 0) && ticks % 5 === 0;
      if (this.targetKey() !== this.key || ticks % 30 === 0 || watching) this.refresh(cx);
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
    const key = this.key = this.targetKey();
    if (!cwd) { this.d = null; this.error = null; this.missing = false; this.shown = this.key; cx.notify(); return; }
    this.busy = true; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", ENV + 'command -v lmstfy >/dev/null || exit 127; exec lmstfy detect --json "$1"', "sh", cwd], { on: machine ?? undefined, timeout: 60000 });
        this.missing = r.code === 127;
        if (!this.missing && r.code !== 0) throw new Error((r.stderr || "lmstfy failed").trim().split("\n").pop());
        this.d = this.missing ? null : JSON.parse(r.stdout);
        this.error = null;
      } catch (e) { this.error = e instanceof Error ? e.message : String(e); }
      this.busy = false;
      if (this.targetKey() !== key) { this.refresh(cx); return; }   // the person moved on meanwhile
      this.shown = key; cx.notify();
    });
  }

  // Is what is shown about the active terminal? If not, no action: it would target the other repository.
  current() { return this.shown === this.targetKey(); }

  tab(name, cmd) {
    if (!this.current()) return;
    this.watchUntil = Date.now() + 15 * 60_000;
    run("tab.new", { name, folder: this.d?.root ?? this.target().cwd, argv: ["sh", "-c", ENV + cmd + PAUSE] });
  }

  button(t, id, label, primary, action, tip) {
    return div().id(id).when(Boolean(tip), (el) => el.tooltip(tip)).px(12).h(28).flex().items_center().justify_center().rounded(6).text_size(12).font_family(HEAD).font_semibold()
      .when(primary, (el) => el.bg(t.solid).text_color(t.solid_foreground).hover((s) => s.opacity(0.88)))
      .when(!primary, (el) => el.border(1).border_color(t.border).text_color(t.foreground).hover((s) => s.border_color(t.accent)))
      .on_click(action).child(label);
  }

  row(t, f) {
    const st = state(f);
    const color = st.k === "ok" ? t.ansi2 : st.k === "part" ? t.ansi3 : t.dim;
    return h_flex().id(`lmstfy-${f.id}`).h(26).px(8).gap(8).items_center().rounded(6)
      .hover((s) => s.bg(t.surface))
      .tooltip(`${f.name} · ${f.confidence} confidence\n${f.evidence.join("\n")}${st.k === "part" ? `\nClick: wire ${f.name} alone (lmstfy apply --tool ${f.id})` : ""}`)
      .when(st.k === "part", (el) => el.on_click(() => this.tab(`lmstfy ${f.id}`, `lmstfy apply --tool ${f.id}`)))
      .child(div().size(7).rounded(4).flex_none().bg(color))
      .child(div().flex_none().w(62).text_size(10).font_family(MONO).text_color(t.dim).truncate().child(LABEL[f.category] ?? f.category))
      .child(div().flex_1().min_w(0).text_size(11.5).truncate().child(f.name))
      .child(div().flex_none().text_size(10).font_family(MONO).text_color(st.k === "part" ? t.ansi3 : t.dim).child(st.text));
  }

  body(t) {
    const text = (c, v) => div().px(14).text_size(11.5).text_color(c).child(v);
    if (!this.current()) return [text(t.dim, this.target().cwd ? "Looking at the repository…" : "No active terminal.")];
    if (this.missing) return [text(t.muted, "lmstfy is not installed."),
      h_flex().px(14).child(this.button(t, "lmstfy-install", "Install", true, () => this.tab("lmstfy install", INSTALL), "Installs the lmstfy command (Node.js ≥ 22) into ~/.local/bin, in a tab"))];
    if (this.error) return [text(t.ansi1, this.error)];
    const d = this.d;
    if (!d) return [text(t.dim, this.target().cwd ? "Looking at the repository…" : "No active terminal.")];
    if (d.skipped === "home") return [text(t.dim, "This is your home folder: open a project to see its tools.")];
    if (!d.found.length) return [text(t.dim, d.git ? "No tool detected in this repository." : "Not a git repository.")];
    const todo = d.found.filter((f) => state(f).k === "part").length;
    const status = todo ? `${todo} to wire` : "All wired ✓";
    const recipe = d.recipe ? ` · recipe by ${String(d.recipe.generated_by ?? "?").split(" ")[0]}` : "";
    return [
      v_flex().id("lmstfy-list").flex_1().min_h(0).px(6).overflow_y_scrollbar().children(d.found.map((f) => this.row(t, f))),
      h_flex().px(14).pt(6).gap(8).flex_none().items_center()
        .child(div().id("lmstfy-status").flex_1().min_w(0).text_size(11).text_color(todo ? t.ansi3 : t.muted).truncate()
          .tooltip(d.recipe ? `Recipe: ${d.recipe.file}, ${d.recipe.steps} steps, prepared by ${d.recipe.generated_by}` : "No recipe yet: Wire uses the base recipe (Prepare lets an agent refine it)")
          .child(status + recipe))
        .child(this.button(t, "lmstfy-recipe", "Prepare", false, () => this.tab("lmstfy recipe", "lmstfy recipe"), TIP_PREPARE))
        .when(todo > 0, (el) => el.child(this.button(t, "lmstfy-apply", "Wire", true, () => this.tab("lmstfy wire", "lmstfy apply"), TIP_WIRE))),
    ];
  }

  render() {
    const t = theme();
    const d = this.d;
    return v_flex().size_full().bg(t.chrome).text_color(t.foreground).pb(10)
      .child(h_flex().id("lmstfy-head").h(38).px(14).gap(8).flex_none().items_center()
        .tooltip("lmstfy — let me setup that for you\nThe tools this repository uses, and what is wired to your agents.\nClick: look again")
        .on_click((_e, cx) => this.refresh(cx))
        .child(div().text_size(10.5).font_family(MONO).font_semibold().text_color(t.accent).child("LMSTFY"))
        .when(Boolean(d?.root), (el) => el.child(div().flex_1().min_w(0).text_size(10.5).font_family(MONO).text_color(t.dim).truncate().child(d.root.split("/").pop())))
        .when(!d?.root, (el) => el.child(div().flex_1()))
        .children(this.up.render(t))
        .child(div().text_size(11).text_color(t.dim).when(this.busy, (el) => el.frames(SPIN, 90)).when(!this.busy, (el) => el.child("↻"))))
      .children(this.body(t));
  }
}
