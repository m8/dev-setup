// Files plus: Herdr's Files panel with an icon per kind of file, uploads (a button, a
// folder's own button, or files dropped on the panel), downloads from other machines,
// and PDFs and pictures opened in a tab (viewer.js). Text still previews in the panel.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, run, notify, pickFiles, props } from "herdr";
import { base, extOf, kindOf, upload, download, openFile } from "./transfer.js";
import { Viewer } from "./viewer.js";

// The panels share data in one VM, but their host tasks belong to separate copies.
const scans = globalThis[Symbol.for("herdr.repoStatus.v2")] ??= new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.status?.code === 0 && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let both listeners for a watch batch join before starting Git.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          next.status = await exec("git", ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], { cwd: root, on });
        } catch (error) {
          next.error = error;
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(10000, delay);
          if (next.status?.code !== 0 && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

// A viewer tab is a mod pane and has no folder: while one is focused the tree keeps
// the last terminal folder of its space, not where the space's first shell started.
const lastRoot = new Map();
function location() {
  const space = spaces().find(s => s.active), f = focused();
  const pane = f?.pane ? panes().find(p => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  let here = { cwd: pane?.cwd || f?.cwd, on, space: space?.id };
  if (here.cwd) { if (space) lastRoot.set(space.id, here); }
  else if (space) {
    const tabs = new Set(space.tabs.map(t => t.id));
    here = lastRoot.get(space.id) ?? { ...here, cwd: panes().find(p => p.terminal && p.cwd && tabs.has(p.tab))?.cwd || space.folder };
  }
  return here;
}

// An icon and a theme color per kind of file.
const ICONS = [
  ["file-pdf", "ansi1", ["pdf"]],
  ["file-image", "ansi5", ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "tiff", "heic", "eps"]],
  ["file-text", "ansi4", ["md", "markdown", "mdx", "txt", "rst", "tex", "bib", "org", "log", "doc", "docx", "odt"]],
  ["file-data", "ansi2", ["csv", "tsv", "json", "jsonl", "xml", "xlsx", "xls", "parquet", "sql", "db", "sqlite", "dat", "npy"]],
  ["file-archive", "ansi3", ["zip", "tar", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar", "deb", "rpm", "iso"]],
  ["file-config", "muted", ["yaml", "yml", "toml", "ini", "conf", "cfg", "env", "lock", "config"]],
  ["file-code", "ansi6", ["c", "h", "cc", "cpp", "hpp", "rs", "go", "py", "js", "mjs", "cjs", "ts", "tsx", "jsx", "java", "kt", "rb", "php", "sh", "bash", "zsh", "fish", "lua", "pl", "swift", "zig", "asm", "s", "html", "css", "scss", "vue", "svelte", "ipynb", "r", "jl", "hs", "ml", "nix", "cmake", "mk", "patch", "diff"]],
];
const BY_EXT = new Map(ICONS.flatMap(([icon, color, exts]) => exts.map(e => [e, { icon, color }])));
const BY_NAME = { makefile: "file-code", dockerfile: "file-code", kconfig: "file-config", license: "file-text", readme: "file-text" };
function iconOf(name) {
  const named = BY_NAME[name.toLowerCase()];
  if (named) return { icon: named, color: "muted" };
  return BY_EXT.get(extOf(name)) ?? (name.startsWith(".") ? { icon: "file-config", color: "dim" } : { icon: "file", color: "muted" });
}
const key = () => JSON.stringify(location());
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000;

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows") return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

class Tree {
  init(_props, cx) {
    this.saved = new Map(); this.jobs = new Set(); this.hovered = null;
    this.entries = new Map(); this.folders = new Set(); this.pending = new Set(); this.marks = {};
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? `${root}/${path}` : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.pending = new Set(); this.marks = {}; this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + 10000;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now + 1 : context.dirtyAt || (context.lastStatus ?? -1) + 1,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = false;
    context.pollAt = context.watchAt = now + 10000;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
        if (!this.current(context)) return;
        const marks = {};
        let covered = dirtyAtListing;
        if (top?.code === 0) {
          const root = top.stdout.trim();
          const scan = await repoStatus(root, on, request, cx, () => this.context === context);
          if (!scan || !this.current(context)) return;
          const { status, started, pollAt, watchAt } = scan;
          context.lastStatus = started;
          context.pollAt = pollAt;
          context.watchAt = watchAt;
          covered = Math.min(dirtyAtListing, started);
          if (request.urgent && request.after > started) context.catchUp = true;
          if (status?.code === 0) for (const entry of status.stdout.split("\0").filter(Boolean).slice(0, TOTAL)) {
            const xy = entry.slice(0, 2);
            marks[`${root}/${entry.slice(3)}`] = xy === "??" || xy.includes("A") ? "A" : xy.includes("U") ? "U" : xy.includes("D") ? "D" : "M";
          }
        } else {
          context.watchAt = Date.now();
        }
        if (!this.current(context)) return;
        if (context.dirtyAt <= covered) context.dirtyAt = 0;
        this.marks = marks; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async cx => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  // Local files and folders into the folder `rel` of the tree ("" is the folder shown).
  startUpload(paths, rel, cx) {
    const root = this.root, on = this.on, context = this.context;
    if (!root || !paths?.length) return;
    const dir = rel ? `${root}/${rel}` : root, job = { label: `Uploading ${paths.length === 1 ? base(paths[0]) : paths.length + " items"}…` };
    this.jobs.add(job);
    cx.spawn(async cx => {
      try {
        const names = await upload(paths, dir, on, name => { job.label = `Uploading ${name}…`; cx.notify(); });
        notify({ title: names.length === 1 ? `Uploaded ${names[0]}` : `Uploaded ${names.length} items`, body: `to ${on ? on + ":" : ""}${dir}`, level: "success" });
      } catch (e) {
        notify({ title: "Upload failed", body: String(e?.message ?? e), level: "error" });
      } finally {
        this.jobs.delete(job);
        if (this.context === context) {
          context.catchUp = true;
          if (rel && !this.folders.has(rel)) this.toggle(rel, cx);
          this.refresh(cx);
        }
        cx.notify();
      }
    });
    cx.notify();
  }

  pick(rel, cx) {
    cx.spawn(async cx => {
      try {
        const paths = await pickFiles({ prompt: "Upload", multiple: true });
        if (paths?.length) this.startUpload(paths, rel, cx);
      } catch (e) { notify({ title: "Cannot pick files", body: String(e?.message ?? e), level: "error" }); }
    });
  }

  // A drop on a folder row reaches the panel too: the first one to see it takes it.
  drop(paths, rel, cx) {
    const sig = paths.join("\0"), now = Date.now();
    if (this.lastDrop?.sig === sig && now - this.lastDrop.at < 400) return;
    this.lastDrop = { sig, at: now };
    this.startUpload(paths, rel, cx);
  }

  startDownload(path, cx) {
    const on = this.on, file = `${this.root}/${path}`, job = { label: `Downloading ${base(path)}…` };
    this.jobs.add(job);
    cx.spawn(async cx => {
      try { notify({ title: `Downloaded ${base(path)}`, body: await download(file, on), level: "success" }); }
      catch (e) { notify({ title: "Download failed", body: String(e?.message ?? e), level: "error" }); }
      finally { this.jobs.delete(job); cx.notify(); }
    });
    cx.notify();
  }

  openTab(path, cx) {
    openFile(`${this.root}/${path}`, this.on, base(path), cx);
  }

  show(path, cx) {
    // PDFs and pictures get a tab of their own; the panel is too narrow to read them.
    if (path && cx && kindOf(path) !== "text") return this.openTab(path, cx);
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(`${root}/${path}`, { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path), mark = this.marks[`${this.root}/${path}`];
      const hot = this.hovered === path, kind = entry.dir ? { icon: "folder", color: "muted" } : iconOf(entry.name);
      const button = (id, icon, tip, act) => div().id(`${id}-${path}`).flex_none().p(3).rounded(4).text_color(t.dim).cursor_pointer()
        .hover(s => s.bg(t.raised).text_color(t.foreground)).tooltip(tip)
        .on_click((_e, cx) => { cx.stop_propagation(); act(cx); })
        .child(svg(`mods/files-plus/${icon}.svg`).size(13));
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.show(path, cx))
        .on_hover((over, cx) => { if (over) this.hovered = path; else if (this.hovered === path) this.hovered = null; cx.notify(); })
        // Dragged onto a terminal, the row pastes its path there.
        .drag_paths([`${this.root}/${path}`], { on: this.on })
        .when(entry.dir, el => el.on_drop((e, cx) => this.drop(e.paths, path, cx)))
        .child(entry.dir ? svg(`mods/files-plus/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files-plus/${kind.icon}.svg`).size(14).flex_none().text_color(t[kind.color] ?? t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .when(hot && entry.dir, el => el.child(button("up", "upload", "Upload files into this folder", cx => this.pick(path, cx))))
        .when(hot && Boolean(this.on), el => el.child(button("down", "download", "Download to ~/Downloads", cx => this.startDownload(path, cx))))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "D" || mark === "U" ? t.ansi1 : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const head = (id, icon, tip, act) => div().id(id).flex_none().p(4).rounded(5).text_color(t.muted).cursor_pointer()
      .hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(tip).on_click((_e, cx) => act(cx))
      .child(svg(`mods/files-plus/${icon}.svg`).size(14));
    return v_flex().id("files").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .on_drop((e, cx) => this.drop(e.paths, "", cx))
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border)
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child(div().font_semibold().child("Files"))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.dim).child(this.file ?? this.root?.split(/[\\/]/).pop() ?? ""))
        .when(Boolean(this.file), el => el.child(head("files-tab", "open", "Open in a tab to edit it", cx => this.openTab(this.file, cx))))
        .when(!this.file && Boolean(this.root), el => el.child(head("files-upload", "upload", "Upload files here (or drop them on the panel)", cx => this.pick("", cx)))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")))
      .children([...this.jobs].map((job, i) => h_flex().id(`files-job-${i}`).h(26).flex_none().px(12).gap(8).items_center().border_t(1).border_color(t.border).text_size(12).text_color(t.muted)
        .child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900))
        .child(div().flex_1().min_w(0).truncate().child(job.label))));
  }
}

// One mod, two faces: the panel, or (given a file) the viewer in a tab.
export default class FilesPlus extends View {
  init(given, cx) {
    const p = props() ?? given;
    this.face = p?.file ? new Viewer() : new Tree();
    this.face.init(p ?? {}, cx);
  }
  render(cx) { return this.face.render(cx); }
  async close() { this.face.close?.(); }
}
