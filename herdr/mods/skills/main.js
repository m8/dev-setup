// Skills: the person's own agent configs, the ones they keep in ~/.config/agents on this
// computer (AGENTS.md and skills/<name>/SKILL.md), and which agents each is linked into.
// Nothing else is listed: not the skills agents ship with, not other machines'.
// A click opens the file; a skill whose frontmatter names a `source:` URL (the document the
// person really maintains, such as a Google Slides style sheet) gets a button that opens it.
// The header button runs agentshare, which makes the links.
import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, hc, theme, run, notify, checking, window, spaces, shared, setShared } from "herdr";

const AGENTS = [
  { key: "claude", name: "Claude Code", tint: false }, { key: "codex", name: "Codex", tint: false },
  { key: "pi", name: "Pi", tint: true }, { key: "opencode", name: "OpenCode", tint: true },
];

// Prints the source folder, then one record per config:
// "\x1e<doc|skill>\x1f<path>\x1f<agents it is linked into>\x1f<its start>".
const SCAN = `src=\${AGENTSHARE_HOME:-$HOME/.config/agents}; printf %s "$src"
is() { [ -L "$1" ] && [ "$(readlink "$1")" = "$2" ]; }
if [ -f "$src/AGENTS.md" ]; then d="$src/AGENTS.md"; l=
  is "$HOME/.claude/CLAUDE.md" "$d" && l="$l claude"; is "$HOME/.codex/AGENTS.md" "$d" && l="$l codex"
  is "$HOME/.pi/agent/AGENTS.md" "$d" && l="$l pi"; is "$HOME/.config/opencode/AGENTS.md" "$d" && l="$l opencode"
  printf '\\036doc\\037%s\\037%s\\037' "$d" "$l"; head -c 3000 "$d"; fi
for s in "$src"/skills/*/; do s=\${s%/}; [ -d "$s" ] || continue; n=\${s##*/}; l=
  is "$HOME/.claude/skills/$n" "$s" && l="$l claude opencode"; is "$HOME/.agents/skills/$n" "$s" && l="$l codex pi opencode"
  printf '\\036skill\\037%s\\037%s\\037' "$s/SKILL.md" "$l"; [ -f "$s/SKILL.md" ] && head -c 3000 "$s/SKILL.md"; done; exit 0`;

// Shows the file's tab, or opens one for it. The same record files-plus keeps (its openFile),
// so a file opened from either place has one tab.
const TABS = "files-plus.tabs", opening = new Set();
function openFile(file, name, cx) {
  const key = JSON.stringify([null, file]), all = spaces(), open = { ...(shared(TABS) ?? {}) };
  for (const [k, v] of Object.entries(open)) if (!all.find((s) => s.id === v.space)?.tabs.some((t) => t.id === v.tab)) delete open[k];
  const hit = open[key];
  if (hit) { run("space.select", { id: hit.space }); run("tab.select", { id: hit.tab }); return; }
  const space = all.find((s) => s.active);
  if (opening.has(key) || !space) return;
  opening.add(key);
  const before = new Set(space.tabs.map((t) => t.id));
  run("tab.new", { name, mod: "files-plus", props: { file } });
  cx.spawn(async (cx) => {
    for (let i = 0; i < 60; i++) {
      await cx.sleep(50);
      const fresh = spaces().find((s) => s.id === space.id)?.tabs.find((t) => !before.has(t.id));
      if (fresh) { setShared(TABS, { ...open, [key]: { space: space.id, tab: fresh.id } }); break; }
    }
    opening.delete(key);
  });
}

const unquote = (s) => /^(["']).*\1$/.test(s) ? s.slice(1, -1) : s;
// name and description from a SKILL.md's frontmatter; a description may run over indented lines.
function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)(\r?\n---|$)/.exec(text), out = {};
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const kv = /^(name|description):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^[>|][+-]?$/.test(value)) value = "";
    while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) value += (value ? " " : "") + lines[++i].trim();
    out[kv[1]] = unquote(value);
  }
  return out;
}

function parse(stdout) {
  const [src, ...records] = stdout.split("\x1e");
  const items = records.map((rec) => {
    const [kind, path, linked, head = ""] = rec.split("\x1f"), readers = new Set(linked.split(" ").filter(Boolean));
    if (kind === "doc") return { kind, path, readers, name: "AGENTS.md", about: head.trim() ? "The instructions every agent starts with" : "Empty: the instructions every agent starts with" };
    const meta = frontmatter(head);
    return { kind, path, readers, source: /^\s*source:\s*(https?:\/\/\S+)/m.exec(head.split(/\n---/)[0])?.[1] ?? null, name: meta.name || path.split("/").slice(-2)[0], about: meta.description || (head ? "" : "No SKILL.md in this folder yet") };
  });
  return { src, items };
}

export default class Skills extends View {
  init(_props, cx) {
    this.items = []; this.loading = true; this.src = "";
    if (checking()) return;
    this.refresh(cx);
    cx.timer.every(15000, (cx) => { if (window()?.visible !== false) this.refresh(cx); });
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      try {
        const r = await exec("sh", ["-c", SCAN], { timeout: 20000 });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop() || "Cannot read the configs");
        Object.assign(this, parse(r.stdout)); this.error = null;
      } catch (e) { this.error = String(e?.message ?? e); }
      this.loading = false;
      cx.notify();
    });
  }

  // agentshare makes the links here, then copies the folder to every machine Herdr reaches
  // over plain ssh and makes them there. It never replaces a file that has content of its own.
  link(cx) {
    if (this.linking) return;
    this.linking = true; cx.notify();
    cx.spawn(async (cx) => {
      const share = (args, timeout) => exec("sh", ["-c", 'exec "$HOME/.local/bin/agentshare" "$@"', "agentshare", ...args], { timeout });
      const skipped = [], failed = [], done = ["this computer"];
      const note = (r, where) => {
        if (r.code !== 0) return failed.push(`${where}: ${(r.stderr || r.stdout).trim().split("\n").pop() ?? "failed"}`), false;
        for (const l of r.stdout.split("\n")) if (l.startsWith("skipped")) skipped.push(`${where}: ${l.replace(/^skipped\s+/, "")}`);
        return true;
      };
      try {
        note(await share([], 30000), "this computer") || done.pop();
        const ls = await hc(["machine", "ls", "--json"]);
        for (const m of ls.code === 0 ? JSON.parse(ls.stdout).machines ?? [] : []) {
          if (m.via) continue;
          if (note(await share(["push", m.target || m.host], 120000), m.name)) done.push(m.name);
        }
        if (failed.length) notify({ title: "Some machines did not get your configs", body: failed.join("\n"), level: "error" });
        else if (skipped.length) notify({ title: "Some places were left alone", body: skipped.join("\n"), level: "warning" });
        else notify({ title: "Configs synced to your agents", body: `On ${done.join(", ")}`, level: "success" });
      } catch (e) { notify({ title: "agentshare failed", body: String(e?.message ?? e), level: "error" }); }
      this.linking = false;
      this.refresh(cx);
    });
  }

  row(s, i, t) {
    const readers = AGENTS.filter((a) => s.readers.has(a.key));
    const mark = (a) => (a.tint ? svg(`icons/${a.key}.svg`).text_color(t.muted) : image(`icons/${a.key}.svg`)).size(13).flex_none();
    return v_flex().id(`skill-${i}`).px(8).py(6).gap(2).rounded(6).cursor_pointer().hover((st) => st.bg(t.hover))
      .tooltip(`${s.path}\n${readers.length ? "Linked into " + readers.map((a) => a.name).join(", ") : "Not linked into any agent yet"}`)
      .on_click((_e, cx) => openFile(s.path, s.name, cx))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(s.name))
        .when(Boolean(s.source), (el) => el.child(div().id(`skill-src-${i}`).flex_none().p(2).rounded(4).text_color(t.muted)
          .hover((st) => st.bg(t.selected).text_color(t.foreground)).tooltip(`Open its source\n${s.source}`)
          .on_click((_e, cx) => { cx.stop_propagation(); exec("xdg-open", [s.source]).catch((e) => notify({ title: "Cannot open it", body: String(e?.message ?? e), level: "error" })); })
          .child(svg("mods/files-plus/open.svg").size(13))))
        .children(readers.map(mark))
        .when(!readers.length, (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child("not linked"))))
      .when(Boolean(s.about), (el) => el.child(div().max_h(34).overflow_hidden().text_size(12).text_color(t.dim).child(s.about)));
  }

  render() {
    const t = theme(), docs = this.items.filter((s) => s.kind === "doc"), skills = this.items.filter((s) => s.kind === "skill");
    const section = (title, list) => list.length
      ? [div().px(8).pt(10).pb(4).text_size(11).font_semibold().text_color(t.dim).child(title), ...list.map((s, i) => this.row(s, `${title}-${i}`, t))]
      : [];
    const where = this.src.replace(/^\/home\/[^/]+/, "~") || "~/.config/agents";
    const empty = this.error || (this.loading ? "Reading your configs…" : `Nothing in ${where} yet. Put AGENTS.md and skills/<name>/SKILL.md there.`);
    const head = (id, icon, tip, act, spin) => div().id(id).flex_none().p(4).rounded(5).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => act(cx))
      .child(spin ? svg(`mods/skills/${icon}.svg`).size(14).spin(900) : svg(`mods/skills/${icon}.svg`).size(14));
    return v_flex().id("skills").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().child("Skills"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(where))
        .child(head("skills-link", "refresh", "Sync everything to your agents, here and on your machines", (cx) => this.link(cx), this.linking)))
      .child(v_flex().id("skills-list").flex_1().min_h(0).overflow_y_scrollbar().px(6).pb(6)
        .children([...section("Instructions", docs), ...section(`Skills · ${skills.length}`, skills)])
        .when(Boolean(this.error) || !this.items.length, (el) => el.child(div().p(8).text_size(12).text_color(this.error ? t.ansi1 : t.dim).child(empty))));
  }
}
