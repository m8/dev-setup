// Jujutsu (jj) right-side panel inside Herdr's essentials mod.
// Automatically follows the active space/terminal (local or remote SSH).
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, exec, theme, settings, notify, checking, window } from "herdr";

const SEP = "\t";
const LOG_TEMPLATE =
  '"\\t" ++ change_id.short(8) ++ "\\t" ++ commit_id.short(8) ++ "\\t" ++ ' +
  'if(current_working_copy, "1", "0") ++ "\\t" ++ if(immutable, "1", "0") ++ "\\t" ++ ' +
  'if(conflict, "1", "0") ++ "\\t" ++ if(empty, "1", "0") ++ "\\t" ++ ' +
  'bookmarks.join(",") ++ "\\t" ++ committer.timestamp().ago() ++ "\\t" ++ ' +
  'description.first_line() ++ "\\n"';

export function activeLocation() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on };
}

const HAS_JJ = 'd=$1; while [ -n "$d" ]; do [ -d "$d/.jj" ] && exit 0; [ "$d" = "/" ] && break; d=${d%/*}; d=${d:-/}; done; exit 1';
export async function hasJjWorkspace(cwd, on) {
  if (!cwd) return false;
  try {
    const r = await exec("sh", ["-c", HAS_JJ, "jj-check", cwd], { on, timeout: 5000 });
    return r.code === 0;
  } catch { return false; }
}

function runJj(args, cwd, on, timeout = 30000) {
  const cmd = 'PATH="$HOME/.local/bin:$HOME/.cargo/bin:/usr/local/bin:$PATH" exec jj --color=never --no-pager "$@"';
  return exec("sh", ["-c", cmd, "jj", ...args], { cwd, on, timeout });
}

function parseLog(stdout) {
  const rows = [];
  for (const raw of stdout.split("\n")) {
    if (!raw) continue;
    const idx = raw.indexOf(SEP);
    if (idx < 0) {
      const trimmed = raw.trimEnd();
      // Skip bare "~" / "|" noise lines to keep the graph compact; keep branch merges & elided notices.
      if (!trimmed || trimmed === "~" || trimmed === "│" || trimmed === "|") continue;
      rows.push({ kind: "graph", graph: trimmed });
      continue;
    }
    const graph = raw.slice(0, idx).replace(/\s+$/, "");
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

function shortAgo(ago) {
  return ago
    .replace(/ seconds? ago$/, "s")
    .replace(/ minutes? ago$/, "m")
    .replace(/ hours? ago$/, "h")
    .replace(/ days? ago$/, "d")
    .replace(/ weeks? ago$/, "w")
    .replace(/ months? ago$/, "mo")
    .replace(/ years? ago$/, "y");
}

export class Jj {
  init(p, cx) {
    this.closed = false;
    this.bare = Boolean(p?.bare);
    this.loc = { cwd: null, on: null };
    this.locKey = "";
    this.showAll = false;
    this.showMore = false;
    this.rows = [];
    this.commits = [];
    this.selectedId = null;
    this.detail = null;
    this.showDiff = true;
    this.opLog = null;
    this.loading = false;
    this.busy = null;
    this.error = null;
    this.notRepo = false;
    this.prompt = null;
    this.lastPoll = 0;

    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "" });
    this.input.on("submit", (_e, cx) => this.submitPrompt(cx));

    if (checking()) return;
    this.syncLocation(cx, true);
    cx.timer.every(800, (cx) => {
      if (this.closed || window()?.visible === false) return;
      this.syncLocation(cx, false);
    });
  }

  close() {
    this.closed = true;
  }

  syncLocation(cx, force) {
    const next = activeLocation();
    const k = JSON.stringify(next);
    const now = Date.now();
    if (force || k !== this.locKey) {
      this.loc = next;
      this.locKey = k;
      this.selectedId = null;
      this.detail = null;
      this.opLog = null;
      this.prompt = null;
      this.lastPoll = now;
      this.refresh(cx);
    } else if (!this.loading && !this.busy && !this.prompt && !this.notRepo && !this.error && now - this.lastPoll >= 6000) {
      this.lastPoll = now;
      this.refresh(cx, this.selectedId, true);
    }
  }

  selected() {
    return this.commits.find((c) => c.changeId === this.selectedId) ?? this.commits[0] ?? null;
  }

  refresh(cx, keepId = null, silent = false) {
    const { cwd, on } = this.loc;
    const reqKey = this.locKey;
    if (!cwd) {
      this.loading = false;
      this.error = "No working directory for this space.";
      this.rows = [];
      this.commits = [];
      this.detail = null;
      cx.notify();
      return;
    }
    if (!silent) {
      this.loading = true;
      this.error = null;
      this.notRepo = false;
      cx.notify();
    }
    const args = ["log", "--limit", "60", "-T", LOG_TEMPLATE];
    if (this.showAll) args.push("-r", "all()");
    cx.spawn(async (cx) => {
      try {
        const has = await hasJjWorkspace(cwd, on);
        if (this.closed || this.locKey !== reqKey) return;
        if (!has) {
          this.notRepo = true;
          this.error = "No .jj workspace found in this folder.";
          this.rows = [];
          this.commits = [];
          this.detail = null;
          this.loading = false;
          cx.notify();
          return;
        }
        const r = await runJj(args, cwd, on);
        if (this.closed || this.locKey !== reqKey) return;
        if (r.code !== 0) {
          const msg = (r.stderr || r.stdout || "").trim();
          this.notRepo = /no jj repo|there is no jj repo/i.test(msg);
          this.error = msg || "jj log failed";
          this.rows = [];
          this.commits = [];
          this.detail = null;
        } else {
          this.error = null;
          this.notRepo = false;
          this.rows = parseLog(r.stdout);
          this.commits = this.rows.filter((x) => x.kind === "commit");
          const want = keepId ?? this.selectedId;
          const next = this.commits.find((c) => c.changeId === want)
            ?? this.commits.find((c) => c.wc)
            ?? this.commits[0]
            ?? null;
          const prevSel = this.selectedId;
          this.selectedId = next?.changeId ?? null;
          if (this.selectedId && (!silent || this.selectedId !== prevSel || !this.detail)) {
            this.loadDetail(this.selectedId, cx);
          } else if (!this.selectedId) {
            this.detail = null;
          }
        }
      } catch (e) {
        if (!silent) this.error = String(e?.message ?? e);
      }
      this.loading = false;
      cx.notify();
    });
  }

  loadDetail(changeId, cx) {
    const { cwd, on } = this.loc;
    const reqKey = this.locKey;
    this.detail = { id: changeId, desc: "", diffLines: [], loading: true, error: null };
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [meta, stat, diff] = await Promise.all([
          runJj(["log", "--no-graph", "-r", changeId, "-T", 'description ++ "\\n"'], cwd, on),
          runJj(["diff", "--stat", "-r", changeId], cwd, on),
          runJj(["diff", "--git", "-r", changeId], cwd, on),
        ]);
        if (this.closed || this.locKey !== reqKey || this.selectedId !== changeId) return;
        if (diff.code !== 0) {
          this.detail = { id: changeId, desc: "", diffLines: [], loading: false, error: lastMsg(diff, "jj diff failed") };
        } else {
          const statLines = stat.code === 0 && stat.stdout.trim() ? [...stat.stdout.trimEnd().split("\n"), ""] : [];
          const diffLines = diff.stdout.trim() ? diff.stdout.split("\n") : [];
          const lines = [...statLines, ...diffLines];
          const truncated = lines.length > 500;
          this.detail = {
            id: changeId,
            desc: meta.code === 0 ? meta.stdout.trim() : "",
            diffLines: truncated ? [...lines.slice(0, 500), `… (${lines.length - 500} more lines truncated)`] : lines,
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
    const { cwd, on } = this.loc;
    this.busy = label;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await runJj(args, cwd, on, opts.timeout ?? 60000);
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
    const { cwd, on } = this.loc;
    this.opLog = ["Loading operation log…"];
    cx.notify();
    cx.spawn(async (cx) => {
      const r = await runJj(["op", "log", "--limit", "25"], cwd, on).catch((e) => ({ code: 1, stderr: String(e) }));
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
      this.input.set_value(c.bookmarks.find((b) => !b.includes("@")) ?? "");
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

  // Borderless subtle action button (matches Herdr's native toolbar aesthetic).
  actBtn(t, id, label, tip, enabled, fn, color = null) {
    return div().id(`jj-${id}`).px(6).py(3).rounded(5).text_size(11.5)
      .text_color(enabled ? (color ?? t.muted) : t.dim)
      .tooltip(tip)
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(color ?? t.foreground)).on_click((_e, cx) => fn(cx)))
      .child(label);
  }

  renderPrompt(t) {
    const p = this.prompt;
    if (p.kind === "abandon") {
      return v_flex().mx(8).p(8).gap(6).rounded(6).bg(t.surface).border_1().border_color(t.ansi1)
        .child(div().text_size(11.5).text_color(t.foreground).child(`Abandon ${p.rev}? (jj undo reverses it)`))
        .child(h_flex().gap(6).justify_end()
          .child(this.actBtn(t, "p-cancel", "Cancel", "Esc", true, (cx) => this.cancelPrompt(cx), t.muted))
          .child(this.actBtn(t, "p-confirm", "Abandon", "Confirm", !this.busy, (cx) => this.submitPrompt(cx), t.ansi1)));
    }
    const title = p.kind === "describe" ? `Describe ${p.rev}` : `Bookmark ${p.rev}`;
    return v_flex().mx(8).p(8).gap(6).rounded(6).bg(t.surface).border_1().border_color(t.accent)
      .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(title))
      .child(Input.new(this.input).h(28).px(8).rounded(5).bg(t.background).border_1().border_color(t.border).text_size(12).text_color(t.foreground))
      .child(h_flex().gap(6).justify_end()
        .child(this.actBtn(t, "p-cancel", "Cancel", "Esc", true, (cx) => this.cancelPrompt(cx), t.muted))
        .child(this.actBtn(t, "p-save", "Apply", "Enter", !this.busy, (cx) => this.submitPrompt(cx), t.accent)));
  }

  renderDiffLine(line, i, t) {
    let color = t.foreground;
    if (line.startsWith("+") && !line.startsWith("+++")) color = t.ansi2;
    else if (line.startsWith("-") && !line.startsWith("---")) color = t.ansi1;
    else if (line.startsWith("@@")) color = t.ansi6;
    else if (line.startsWith("diff --git") || line.startsWith("Modified ") || line.startsWith("Added ") || line.startsWith("Removed ")) color = t.accent;
    return div().id(`jj-d-${i}`).text_color(color).child(line || " ");
  }

  renderBottom(t, font) {
    if (this.opLog) {
      return v_flex().flex_1().min_h(0).border_t(1).border_color(t.border)
        .child(h_flex().h(28).px(10).items_center().justify_between().bg(t.surface).border_b(1).border_color(t.border)
          .child(div().font_semibold().text_size(11.5).child("Operation log"))
          .child(div().id("jj-op-x").px(5).py(1).rounded(4).cursor_pointer().text_size(11).text_color(t.muted)
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.opLog = null; cx.notify(); }).child("Diff")))
        .child(v_flex().id("jj-oplog").flex_1().min_h(0).overflow_scrollbar().p(8).gap(1)
          .font_family(font.font_family).text_size(11)
          .children(this.opLog.map((l, i) => div().id(`jj-op-${i}`).text_color(l.startsWith("@") ? t.accent : t.foreground).child(l || " "))));
    }

    const c = this.selected();
    if (!c) return div();
    const d = this.detail;

    return v_flex().when(this.showDiff, (el) => el.flex_1().min_h(0)).border_t(1).border_color(t.border)
      .child(h_flex().px(10).py(6).gap(6).items_center().bg(t.surface).border_b(1).border_color(t.border)
        .child(div().id("jj-toggle-diff").cursor_pointer().text_size(11).text_color(t.muted)
          .on_click((_e, cx) => { this.showDiff = !this.showDiff; cx.notify(); })
          .child(this.showDiff ? "▾" : "▸"))
        .child(div().font_family(font.font_family).font_semibold().text_size(11.5).text_color(c.wc ? t.ansi2 : t.accent).child(c.changeId))
        .when(c.conflict, (el) => el.child(div().px(4).rounded(3).bg(t.background).text_size(10).text_color(t.ansi1).child("conflict")))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color((d?.desc || c.desc) ? t.foreground : t.dim)
          .child((d?.id === c.changeId && d.desc) ? d.desc.split("\n")[0] : (c.desc || "(no description)"))))
      .when(this.showDiff, (el) => el.child(v_flex().id("jj-diff").flex_1().min_h(0).overflow_scrollbar().p(8).gap(1)
        .font_family(font.font_family).text_size(11)
        .child(d?.loading
          ? div().text_color(t.dim).child("Loading diff…")
          : d?.error
            ? div().text_color(t.ansi1).child(d.error)
            : d?.diffLines?.some((l) => l.trim())
              ? v_flex().gap(1).children(d.diffLines.map((l, i) => this.renderDiffLine(l, i, t)))
              : div().text_color(t.dim).child("(no file changes)"))));
  }

  render() {
    const t = theme(), font = settings();
    const sel = this.selected();
    const mutable = Boolean(sel && !sel.immutable && !this.busy);
    const hasSel = Boolean(sel && !this.busy);
    const folder = this.loc.cwd ? this.loc.cwd.split(/[\\/]/).pop() : "";

    return v_flex().id("jj-panel").track_focus(this.handle).size_full().min_h(0)
      .bg(t.background).when(!this.bare, (el) => el.rounded(10).overflow_hidden().border_1().border_color(t.border))
      .text_size(12).text_color(t.foreground)
      .on_mouse_down("left", () => { if (!this.prompt) this.handle.focus(); })
      .on_key_down((e, cx) => {
        const k = e.key;
        if (k === "escape") {
          if (this.prompt) { this.cancelPrompt(cx); cx.stop_propagation(); }
          else if (this.opLog) { this.opLog = null; cx.notify(); cx.stop_propagation(); }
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
      // Clean header: title + repo name | All toggle + Refresh
      .child(h_flex().h(38).flex_none().px(12).gap(6).items_center().border_b(1).border_color(t.border)
        .child(div().font_semibold().text_size(13).child("jj"))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
          .child(this.busy ? `running ${this.busy}…` : folder))
        .child(div().id("jj-all").px(6).py(2).rounded(4).cursor_pointer().text_size(11)
          .tooltip("Toggle all revisions vs default revset")
          .when(this.showAll, (el) => el.bg(t.selected))
          .text_color(this.showAll ? t.foreground : t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.showAll = !this.showAll; this.refresh(cx); })
          .child("All"))
        .child(div().id("jj-refresh").px(5).py(2).rounded(4).cursor_pointer().text_size(12).text_color(t.muted)
          .tooltip("Refresh (r)").hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx)).child("↻")))
      // Single clean primary action bar (+ expandable secondary row behind "···")
      .when(!this.error, (el) => el.child(v_flex().border_b(1).border_color(t.border)
        .child(h_flex().px(6).py(4).gap(2).items_center()
          .child(this.actBtn(t, "new", "New", "jj new <rev> (n)", hasSel, (cx) => this.act("new", ["new", sel.changeId], cx), t.ansi2))
          .child(this.actBtn(t, "desc", "Describe", "jj describe (d)", mutable, (cx) => this.openPrompt("describe", cx), t.foreground))
          .child(this.actBtn(t, "squash", "Squash", "jj squash (s)", mutable, (cx) => this.act("squash", ["squash", "-r", sel.changeId], cx), t.foreground))
          .child(this.actBtn(t, "undo", "Undo", "jj undo (u)", !this.busy, (cx) => this.act("undo", ["undo"], cx), t.ansi3))
          .child(this.actBtn(t, "push", "Push", "jj git push (p)", !this.busy, (cx) => this.act("git push", ["git", "push"], cx), t.accent))
          .child(div().flex_1())
          .child(div().id("jj-more").px(6).py(3).rounded(5).cursor_pointer().text_size(11.5)
            .when(this.showMore, (e) => e.bg(t.selected)).text_color(this.showMore ? t.foreground : t.dim)
            .tooltip("More actions: Edit, Bookmark, Drop, Fetch, Ops")
            .hover((s) => s.bg(t.hover).text_color(t.foreground))
            .on_click((_e, cx) => { this.showMore = !this.showMore; cx.notify(); })
            .child("···")))
        .when(this.showMore, (e) => e.child(h_flex().px(6).pb(4).gap(2).items_center()
          .child(this.actBtn(t, "edit", "Edit", "jj edit <rev> (e)", mutable, (cx) => this.act("edit", ["edit", sel.changeId], cx), t.foreground))
          .child(this.actBtn(t, "bm", "Bookmark", "jj bookmark set (b)", hasSel, (cx) => this.openPrompt("bookmark", cx), t.ansi5))
          .child(this.actBtn(t, "abandon", "Drop", "jj abandon (a)", mutable, (cx) => this.openPrompt("abandon", cx), t.ansi1))
          .child(this.actBtn(t, "fetch", "Fetch", "jj git fetch (f)", !this.busy, (cx) => this.act("git fetch", ["git", "fetch"], cx), t.foreground))
          .child(this.actBtn(t, "oplog", "Op log", "jj op log (o)", true, (cx) => this.toggleOpLog(cx), this.opLog ? t.accent : t.muted))))))
      // Optional inline prompt
      .when(Boolean(this.prompt), (el) => el.child(div().pt(6).child(this.renderPrompt(t))))
      // Body: error state OR stacked log + diff inspector
      .child(this.error
        ? v_flex().flex_1().min_h(0).p(14).gap(10)
          .child(div().font_semibold().text_color(this.notRepo ? t.muted : t.ansi1).child(this.notRepo ? "Not a jj workspace" : "jj error"))
          .child(div().font_family(font.font_family).text_size(11.5).text_color(t.dim).child(this.error))
          .when(this.notRepo && Boolean(this.loc.cwd), (el) => el.child(h_flex()
            .child(this.actBtn(t, "init", "Init colocated repo", "Run jj git init --colocate here", !this.busy, (cx) => this.act("git init", ["git", "init", "--colocate"], cx), t.accent))))
        : v_flex().flex_1().min_h(0)
          .child(v_flex().id("jj-log").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(6).gap(1)
            .children(this.rows.map((r, i) => {
              if (r.kind === "graph") {
                return div().id(`jj-g-${i}`).h(16).px(6).font_family(font.font_family).text_size(10.5).text_color(t.dim).child(r.graph);
              }
              const active = r.changeId === sel?.changeId;
              // Prefer local bookmarks first; show remote-tracking (@origin) only in dim if no local ones clutter the row.
              const localBm = r.bookmarks.filter((b) => !b.includes("@"));
              const showBm = localBm.length ? localBm.slice(0, 2) : r.bookmarks.slice(0, 1);
              return h_flex().id(`jj-c-${r.changeId}-${i}`).h(26).px(6).gap(6).rounded(5).items_center().cursor_pointer()
                .when(active, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.select(r.changeId, cx))
                .child(div().flex_none().font_family(font.font_family).text_size(11.5)
                  .text_color(r.wc ? t.ansi2 : r.conflict ? t.ansi1 : r.immutable ? t.dim : t.muted).child(r.graph))
                .child(div().flex_none().font_family(font.font_family).text_size(11.5).font_semibold()
                  .text_color(r.wc ? t.ansi2 : r.immutable ? t.muted : t.accent).child(r.changeId))
                .when(r.conflict, (el) => el.child(div().px(3).rounded(3).bg(t.surface).text_size(9.5).text_color(t.ansi1).child("!")))
                .children(showBm.map((b, bi) => div().id(`jj-bm-${i}-${bi}`).px(4).rounded(3).bg(t.surface).text_size(10)
                  .text_color(b.includes("@") ? t.dim : t.ansi5).child(b)))
                .child(div().flex_1().min_w(0).truncate().text_size(11.5)
                  .text_color(r.desc ? t.foreground : t.dim)
                  .child(r.desc || (r.empty ? "(empty)" : "(no desc)")))
                .child(div().flex_none().text_size(10).text_color(t.dim).child(shortAgo(r.ago)));
            }))
            .when(!this.loading && this.rows.length === 0, (el) => el.child(div().p(8).text_color(t.dim).child("No revisions."))))
          .child(this.renderBottom(t, font)));
  }
}
