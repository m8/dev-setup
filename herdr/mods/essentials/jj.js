// Jujutsu (jj) log & quick actions overlay inside Herdr's essentials mod.
// Works locally and over SSH (uses the focused terminal's { cwd, on }).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { exec, theme, settings, notify, checking, closeOverlay } from "herdr";

const SEP = "\t";
const LOG_TEMPLATE =
  '"\\t" ++ change_id.short(8) ++ "\\t" ++ commit_id.short(8) ++ "\\t" ++ ' +
  'if(current_working_copy, "1", "0") ++ "\\t" ++ if(immutable, "1", "0") ++ "\\t" ++ ' +
  'if(conflict, "1", "0") ++ "\\t" ++ if(empty, "1", "0") ++ "\\t" ++ ' +
  'bookmarks.join(",") ++ "\\t" ++ committer.timestamp().ago() ++ "\\t" ++ ' +
  'description.first_line() ++ "\\n"';

const REVSETS = [
  { id: "default", label: "Default", revset: null },
  { id: "mutable", label: "Mutable", revset: "mutable() | trunk()" },
  { id: "bookmarks", label: "Bookmarks", revset: "bookmarks() | @" },
  { id: "all", label: "All", revset: "all()" },
];

function runJj(args, cwd, on, timeout = 30000) {
  // Include common user binary paths so remote non-interactive SSH shells find jj.
  const cmd = 'PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/bin:$PATH" exec jj --color=never --no-pager "$@"';
  return exec("sh", ["-c", cmd, "jj", ...args], { cwd, on, timeout });
}

function parseLog(stdout) {
  const rows = [];
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    const idx = raw.indexOf(SEP);
    if (idx < 0) {
      rows.push({ kind: "graph", graph: raw });
      continue;
    }
    const graph = raw.slice(0, idx);
    const parts = raw.slice(idx + 1).split(SEP);
    rows.push({
      kind: "commit",
      graph,
      changeId: parts[0] ?? "",
      commitId: parts[1] ?? "",
      wc: parts[2] === "1",
      immutable: parts[3] === "1",
      conflict: parts[4] === "1",
      empty: parts[5] === "1",
      bookmarks: (parts[6] ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      ago: parts[7] ?? "",
      desc: parts.slice(8).join(SEP),
    });
  }
  return rows;
}

function lastMsg(r, fallback) {
  const txt = (r.stderr || r.stdout || "").trim();
  return txt ? txt.split("\n").slice(-3).join("\n") : fallback;
}

export class Jj {
  init(p, cx) {
    this.cwd = p.cwd ?? null;
    this.on = p.on ?? null;
    this.overlay = p.overlay ?? null;
    this.closed = false;

    this.revsetId = "default";
    this.rows = [];
    this.commits = [];
    this.selectedId = null;
    this.detail = null; // { id, desc, diffLines, loading, error }
    this.opLog = null; // null | string[]
    this.loading = true;
    this.busy = null;
    this.error = null;
    this.notRepo = false;
    this.prompt = null; // null | { kind: "describe" | "bookmark" | "abandon", rev }

    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "" });
    this.input.on("submit", (_e, cx) => this.submitPrompt(cx));

    if (checking()) {
      this.loading = false;
      return;
    }
    this.handle.focus();
    this.refresh(cx);
  }

  close() {
    this.closed = true;
  }

  selected() {
    return this.commits.find((c) => c.changeId === this.selectedId) ?? this.commits[0] ?? null;
  }

  refresh(cx, keepId = null) {
    if (!this.cwd) {
      this.loading = false;
      this.error = "No working directory for the focused terminal.";
      cx.notify();
      return;
    }
    this.loading = true;
    this.error = null;
    this.notRepo = false;
    cx.notify();
    const revSpec = REVSETS.find((r) => r.id === this.revsetId);
    const args = ["log", "--limit", "80", "-T", LOG_TEMPLATE];
    if (revSpec?.revset) args.push("-r", revSpec.revset);
    cx.spawn(async (cx) => {
      try {
        const r = await runJj(args, this.cwd, this.on);
        if (this.closed) return;
        if (r.code !== 0) {
          const msg = (r.stderr || r.stdout || "").trim();
          this.notRepo = /no jj repo|there is no jj repo/i.test(msg);
          this.error = msg || "jj log failed";
          this.rows = [];
          this.commits = [];
          this.detail = null;
        } else {
          this.rows = parseLog(r.stdout);
          this.commits = this.rows.filter((x) => x.kind === "commit");
          const want = keepId ?? this.selectedId;
          const next = this.commits.find((c) => c.changeId === want)
            ?? this.commits.find((c) => c.wc)
            ?? this.commits[0]
            ?? null;
          this.selectedId = next?.changeId ?? null;
          if (this.selectedId) this.loadDetail(this.selectedId, cx);
          else this.detail = null;
        }
      } catch (e) {
        this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  loadDetail(changeId, cx) {
    this.detail = { id: changeId, desc: "", diffLines: [], loading: true, error: null };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [meta, stat, diff] = await Promise.all([
          runJj(["log", "--no-graph", "-r", changeId, "-T", 'description ++ "\\n"'], this.cwd, this.on),
          runJj(["diff", "--stat", "-r", changeId], this.cwd, this.on),
          runJj(["diff", "--git", "-r", changeId], this.cwd, this.on),
        ]);
        if (this.closed || this.selectedId !== changeId) return;
        if (diff.code !== 0) {
          this.detail = { id: changeId, desc: "", diffLines: [], loading: false, error: lastMsg(diff, "jj diff failed") };
        } else {
          const statLines = stat.code === 0 && stat.stdout.trim() ? [...stat.stdout.trimEnd().split("\n"), ""] : [];
          const diffLines = diff.stdout.trim() ? diff.stdout.split("\n") : [];
          const lines = [...statLines, ...diffLines];
          const truncated = lines.length > 600;
          this.detail = {
            id: changeId,
            desc: meta.code === 0 ? meta.stdout.trim() : "",
            diffLines: truncated ? [...lines.slice(0, 600), `… (${lines.length - 600} more lines truncated)`] : lines,
            loading: false,
            error: null,
          };
        }
      } catch (e) {
        if (this.selectedId === changeId) {
          this.detail = { id: changeId, desc: "", diffLines: [], loading: false, error: String(e?.message ?? e) };
        }
      }
      cx.notify();
    });
  }

  select(changeId, cx) {
    if (!changeId || changeId === this.selectedId) return;
    this.selectedId = changeId;
    this.opLog = null;
    this.loadDetail(changeId, cx);
  }

  step(delta, cx) {
    if (!this.commits.length) return;
    const idx = Math.max(0, this.commits.findIndex((c) => c.changeId === this.selectedId));
    const next = Math.max(0, Math.min(this.commits.length - 1, idx + delta));
    const target = this.commits[next];
    if (target) {
      this.select(target.changeId, cx);
      const rowIdx = this.rows.indexOf(target);
      if (rowIdx >= 0) this.scroll.scroll_to_item(rowIdx);
    }
  }

  act(label, args, cx, opts = {}) {
    if (this.busy) return;
    this.busy = label;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await runJj(args, this.cwd, this.on, opts.timeout ?? 60000);
        if (this.closed) return;
        if (r.code !== 0) {
          notify({ title: `jj ${label} failed`, body: lastMsg(r, "Command failed"), level: "error" });
        } else {
          notify({ title: `jj ${label}`, body: lastMsg(r, "Done"), level: "success" });
          this.refresh(cx, opts.keepId ?? null);
        }
      } catch (e) {
        notify({ title: `jj ${label} failed`, body: String(e?.message ?? e), level: "error" });
      }
      this.busy = null;
      cx.notify();
    });
  }

  toggleOpLog(cx) {
    if (this.opLog) {
      this.opLog = null;
      cx.notify();
      return;
    }
    this.opLog = ["Loading operation log…"];
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await runJj(["op", "log", "--limit", "25"], this.cwd, this.on).catch((e) => ({ code: 1, stderr: String(e) }));
      if (this.closed) return;
      this.opLog = (r.code === 0 ? r.stdout : r.stderr || "jj op log failed").split("\n");
      cx.notify();
    });
  }

  openPrompt(kind, cx) {
    const c = this.selected();
    if (!c) return;
    if ((kind === "describe" || kind === "abandon") && c.immutable) {
      notify({ title: "Immutable commit", body: `${c.changeId} cannot be modified.`, level: "warning" });
      return;
    }
    this.prompt = { kind, rev: c.changeId };
    if (kind === "describe") {
      this.input.set_value(this.detail?.id === c.changeId && this.detail.desc ? this.detail.desc : c.desc);
      this.input.focus();
    } else if (kind === "bookmark") {
      this.input.set_value(c.bookmarks[0] ?? "");
      this.input.focus();
    }
    cx.notify();
  }

  cancelPrompt(cx) {
    this.prompt = null;
    this.handle.focus();
    cx.notify();
  }

  submitPrompt(cx) {
    if (!this.prompt || this.busy) return;
    const { kind, rev } = this.prompt;
    if (kind === "abandon") {
      this.prompt = null;
      this.handle.focus();
      this.act("abandon", ["abandon", rev], cx);
      return;
    }
    const val = this.input.value().trim();
    if (kind === "bookmark" && !val) {
      notify({ title: "Bookmark name required", body: "Enter a bookmark name (e.g. main or feat/x).", level: "warning" });
      return;
    }
    this.prompt = null;
    this.handle.focus();
    if (kind === "describe") this.act("describe", ["describe", "-r", rev, "-m", val], cx, { keepId: rev });
    else if (kind === "bookmark") this.act("bookmark", ["bookmark", "set", val, "-r", rev], cx, { keepId: rev });
  }

  btn(t, id, label, tip, enabled, fn, color = null) {
    return div().id(`jj-${id}`).px(8).py(4).rounded(6).text_size(11.5)
      .bg(t.background).border_1().border_color(t.border)
      .text_color(enabled ? (color ?? t.foreground) : t.dim)
      .tooltip(tip)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => fn(cx)))
      .child(label);
  }

  renderPrompt(t) {
    const p = this.prompt;
    if (p.kind === "abandon") {
      return h_flex().px(12).py(8).gap(8).items_center().justify_between().rounded(7).bg(t.surface).border_1().border_color(t.ansi1)
        .child(div().text_size(12).text_color(t.foreground).child(`Abandon revision ${p.rev}? (recoverable via jj undo)`))
        .child(h_flex().gap(6)
          .child(this.btn(t, "p-cancel", "Cancel", "Esc", true, (cx) => this.cancelPrompt(cx), t.muted))
          .child(this.btn(t, "p-confirm", "Abandon", "Confirm abandon", !this.busy, (cx) => this.submitPrompt(cx), t.ansi1)));
    }
    const title = p.kind === "describe" ? `Describe ${p.rev}` : `Set bookmark on ${p.rev}`;
    return h_flex().px(12).py(8).gap(8).items_center().rounded(7).bg(t.surface).border_1().border_color(t.accent)
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child(title))
      .child(Input.new(this.input).flex_1().h(30).px(8).rounded(6).bg(t.background).border_1().border_color(t.border).text_size(12.5).text_color(t.foreground))
      .child(this.btn(t, "p-cancel", "Cancel", "Esc", true, (cx) => this.cancelPrompt(cx), t.muted))
      .child(this.btn(t, "p-save", "Apply", "Enter", !this.busy, (cx) => this.submitPrompt(cx), t.accent));
  }

  renderDiffLine(line, i, t) {
    let color = t.foreground;
    if (line.startsWith("+") && !line.startsWith("+++")) color = t.ansi2;
    else if (line.startsWith("-") && !line.startsWith("---")) color = t.ansi1;
    else if (line.startsWith("@@")) color = t.ansi6;
    else if (line.startsWith("diff --git") || line.startsWith("Modified ") || line.startsWith("Added ") || line.startsWith("Removed ")) color = t.accent;
    return div().id(`jj-d-${i}`).text_color(color).child(line || " ");
  }

  renderDetail(t, font) {
    if (this.opLog) {
      return v_flex().flex_1().min_w(0).min_h(0).rounded(8).bg(t.background).border_1().border_color(t.border).overflow_hidden()
        .child(h_flex().h(34).px(12).items_center().justify_between().border_b(1).border_color(t.border)
          .child(div().font_semibold().text_size(12).child("Operation log (jj op log)"))
          .child(this.btn(t, "op-close", "Back to diff", "o or Esc", true, (cx) => { this.opLog = null; cx.notify(); }, t.muted)))
        .child(v_flex().id("jj-oplog").flex_1().min_h(0).overflow_scrollbar().p(12).gap(2)
          .font_family(font.font_family).text_size(11.5)
          .children(this.opLog.map((l, i) => div().id(`jj-op-${i}`).text_color(l.startsWith("@") ? t.accent : t.foreground).child(l || " "))));
    }

    const c = this.selected();
    if (!c) {
      return v_flex().flex_1().min_w(0).min_h(0).rounded(8).bg(t.background).border_1().border_color(t.border).p(16)
        .child(div().text_color(t.dim).child(this.loading ? "Loading jj log…" : "Select a revision to inspect its diff."));
    }

    const d = this.detail;
    return v_flex().flex_1().min_w(0).min_h(0).rounded(8).bg(t.background).border_1().border_color(t.border).overflow_hidden()
      .child(v_flex().px(12).py(8).gap(4).border_b(1).border_color(t.border).bg(t.surface)
        .child(h_flex().gap(8).items_center()
          .child(div().font_family(font.font_family).font_semibold().text_color(c.wc ? t.ansi2 : t.accent).child(c.changeId))
          .child(div().font_family(font.font_family).text_size(11).text_color(t.dim).child(c.commitId))
          .when(c.wc, (el) => el.child(div().px(5).py(1).rounded(4).bg(t.selected).text_size(10.5).text_color(t.ansi2).child("@ working copy")))
          .when(c.immutable, (el) => el.child(div().px(5).py(1).rounded(4).bg(t.background).text_size(10.5).text_color(t.dim).child("immutable")))
          .when(c.conflict, (el) => el.child(div().px(5).py(1).rounded(4).bg(t.background).text_size(10.5).text_color(t.ansi1).child("conflict")))
          .children(c.bookmarks.map((b, i) => div().id(`jj-dbm-${i}`).px(6).py(1).rounded(4).bg(t.selected).text_size(10.5).text_color(t.ansi5).child(b)))
          .child(div().flex_1())
          .child(div().text_size(11).text_color(t.dim).child(c.ago)))
        .child(div().text_size(12.5).text_color((d?.desc || c.desc) ? t.foreground : t.dim)
          .child((d?.id === c.changeId && d.desc) ? d.desc : (c.desc || "(no description set)"))))
      .child(v_flex().id("jj-diff").flex_1().min_h(0).overflow_scrollbar().p(12).gap(1)
        .font_family(font.font_family).text_size(11.5)
        .child(d?.loading
          ? div().text_color(t.dim).child("Loading diff…")
          : d?.error
            ? div().text_color(t.ansi1).child(d.error)
            : d?.diffLines?.some((l) => l.trim())
              ? v_flex().gap(1).children(d.diffLines.map((l, i) => this.renderDiffLine(l, i, t)))
              : div().text_color(t.dim).child("(no file changes)")));
  }

  render() {
    const t = theme(), font = settings();
    const sel = this.selected();
    const mutable = Boolean(sel && !sel.immutable && !this.busy);
    const hasSel = Boolean(sel && !this.busy);
    const where = `${this.on ? this.on + ":" : ""}${this.cwd ?? ""}`;

    return v_flex().id("jj-tool").track_focus(this.handle).size_full().min_h(0).p(14).gap(10)
      .bg(t.popover).text_size(12).text_color(t.foreground)
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") {
          cx.stop_propagation();
          if (this.prompt) this.cancelPrompt(cx);
          else if (this.opLog) { this.opLog = null; cx.notify(); }
          else if (this.overlay) closeOverlay(this.overlay);
          return;
        }
        if (this.prompt || e.modifiers.control || e.modifiers.alt || e.modifiers.platform) return;
        if (k === "j" || k === "down") this.step(1, cx);
        else if (k === "k" || k === "up") this.step(-1, cx);
        else if (k === "r") this.refresh(cx);
        else if (k === "n" && hasSel) this.act("new", ["new", sel.changeId], cx);
        else if (k === "e" && mutable) this.act("edit", ["edit", sel.changeId], cx, { keepId: sel.changeId });
        else if (k === "d" && mutable) this.openPrompt("describe", cx);
        else if (k === "s" && mutable) this.act("squash", ["squash", "-r", sel.changeId], cx);
        else if (k === "b" && hasSel) this.openPrompt("bookmark", cx);
        else if (k === "a" && mutable) this.openPrompt("abandon", cx);
        else if (k === "u" && !this.busy && !this.error) this.act("undo", ["undo"], cx);
        else if (k === "f" && !this.busy && !this.error) this.act("git fetch", ["git", "fetch"], cx);
        else if (k === "p" && !this.busy && !this.error) this.act("git push", ["git", "push"], cx);
        else if (k === "o" && !this.error) this.toggleOpLog(cx);
        else return;
        cx.stop_propagation();
      })
      // Header bar
      .child(h_flex().h(28).items_center().justify_between().gap(8)
        .child(h_flex().gap(10).items_center().min_w(0).flex_1()
          .child(div().text_size(15).font_semibold().child("jj"))
          .child(div().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(where))
          .when(Boolean(this.busy), (el) => el.child(div().px(6).py(2).rounded(4).bg(t.surface).text_size(11).text_color(t.accent).child(`Running jj ${this.busy}…`))))
        .child(h_flex().gap(4).items_center()
          .children(REVSETS.map((r) => div().id(`jj-rev-${r.id}`).px(8).py(3).rounded(5).cursor_pointer().text_size(11.5)
            .bg(this.revsetId === r.id ? t.selected : t.background)
            .text_color(this.revsetId === r.id ? t.foreground : t.muted)
            .hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.revsetId = r.id; this.refresh(cx); })
            .child(r.label)))
          .child(div().w(6))
          .child(this.btn(t, "close", "Esc", "Close", true, () => this.overlay && closeOverlay(this.overlay), t.dim))))
      // Action toolbar
      .child(h_flex().gap(6).items_center().flex_wrap()
        .child(this.btn(t, "new", "n New", "Create new change on selected (jj new)", hasSel, (cx) => this.act("new", ["new", sel.changeId], cx), t.ansi2))
        .child(this.btn(t, "edit", "e Edit", "Edit selected revision (jj edit)", mutable, (cx) => this.act("edit", ["edit", sel.changeId], cx, { keepId: sel.changeId })))
        .child(this.btn(t, "desc", "d Describe", "Edit commit message (jj describe)", mutable, (cx) => this.openPrompt("describe", cx)))
        .child(this.btn(t, "squash", "s Squash", "Squash into parent (jj squash)", mutable, (cx) => this.act("squash", ["squash", "-r", sel.changeId], cx)))
        .child(this.btn(t, "bm", "b Bookmark", "Set/move bookmark here (jj bookmark set)", hasSel, (cx) => this.openPrompt("bookmark", cx), t.ansi5))
        .child(this.btn(t, "abandon", "a Abandon", "Abandon revision (jj abandon)", mutable, (cx) => this.openPrompt("abandon", cx), t.ansi1))
        .child(div().w(6))
        .child(this.btn(t, "undo", "u Undo", "Undo last jj operation (jj undo)", !this.busy && !this.error, (cx) => this.act("undo", ["undo"], cx), t.ansi3))
        .child(this.btn(t, "fetch", "f Fetch", "Fetch from git remotes (jj git fetch)", !this.busy && !this.error, (cx) => this.act("git fetch", ["git", "fetch"], cx)))
        .child(this.btn(t, "push", "p Push", "Push bookmarks to git remote (jj git push)", !this.busy && !this.error, (cx) => this.act("git push", ["git", "push"], cx), t.accent))
        .child(div().flex_1())
        .child(this.btn(t, "oplog", "o Op log", "Toggle operation log (jj op log)", !this.error, (cx) => this.toggleOpLog(cx), this.opLog ? t.accent : t.muted))
        .child(this.btn(t, "refresh", "r Refresh", "Reload jj log", !this.busy, (cx) => this.refresh(cx), t.muted)))
      // Optional inline prompt
      .when(Boolean(this.prompt), (el) => el.child(this.renderPrompt(t)))
      // Main split: log graph (left) + diff inspector (right)
      .child(this.error
        ? v_flex().flex_1().min_h(0).p(20).gap(12).rounded(8).bg(t.background).border_1().border_color(t.border)
          .child(div().font_semibold().text_color(t.ansi1).child(this.notRepo ? "Not a jj repository" : "jj error"))
          .child(div().font_family(font.font_family).text_size(12).text_color(t.muted).child(this.error))
          .when(this.notRepo, (el) => el.child(h_flex().gap(8)
            .child(this.btn(t, "init", "Initialize colocated jj repo (jj git init --colocate)", "Run jj git init --colocate in this folder", !this.busy, (cx) => this.act("git init", ["git", "init", "--colocate"], cx), t.accent))))
        : h_flex().flex_1().min_h(0).gap(10)
          .child(v_flex().id("jj-log").w(460).flex_none().min_h(0).rounded(8).bg(t.background).border_1().border_color(t.border)
            .overflow_y_scrollbar().track_scroll(this.scroll).p(6).gap(1)
            .children(this.rows.map((r, i) => {
              if (r.kind === "graph") {
                return div().id(`jj-g-${i}`).h(18).px(6).font_family(font.font_family).text_size(11.5).text_color(t.dim).child(r.graph);
              }
              const active = r.changeId === sel?.changeId;
              return h_flex().id(`jj-c-${r.changeId}-${i}`).h(28).px(6).gap(6).rounded(5).items_center().cursor_pointer()
                .when(active, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.select(r.changeId, cx))
                .child(div().flex_none().font_family(font.font_family).text_size(12)
                  .text_color(r.wc ? t.ansi2 : r.conflict ? t.ansi1 : r.immutable ? t.dim : t.muted).child(r.graph))
                .child(div().flex_none().font_family(font.font_family).text_size(12).font_semibold()
                  .text_color(r.wc ? t.ansi2 : r.immutable ? t.muted : t.accent).child(r.changeId))
                .when(r.conflict, (el) => el.child(div().px(4).rounded(3).bg(t.surface).text_size(10).text_color(t.ansi1).child("conflict")))
                .children(r.bookmarks.map((b, bi) => div().id(`jj-bm-${i}-${bi}`).px(5).rounded(3).bg(t.surface).text_size(10.5).text_color(t.ansi5).child(b)))
                .child(div().flex_1().min_w(0).truncate().text_size(12)
                  .text_color(r.desc ? t.foreground : t.dim)
                  .child(r.desc || (r.empty ? "(empty)" : "(no description)")))
                .child(div().flex_none().text_size(10.5).text_color(t.dim).child(r.ago.replace(" minutes ago", "m").replace(" minute ago", "m").replace(" hours ago", "h").replace(" hour ago", "h").replace(" days ago", "d").replace(" day ago", "d").replace(" seconds ago", "s").replace(" second ago", "s")));
            }))
            .when(!this.loading && this.rows.length === 0, (el) => el.child(div().p(10).text_color(t.dim).child("No revisions match this revset."))))
          .child(this.renderDetail(t, font)));
  }
}
