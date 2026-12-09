// Document viewer opened in a tab when Ctrl-clicking a file link in a terminal:
// PDFs as pages, images with zoom, and text/code in an editable view (ctrl-s or Save).
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, v_virtual_list, Scrollbar, VirtualListScrollHandle, Editor, EditorState } from "gpui-base";
import { appHome, exec, run, readTextFile, writeTextFile, theme, settings, notify, checking, window, spaces, panes, shared, setShared, closeOverlay } from "herdr";
import { base, extOf, kindOf, stamp, localCopy, prune, pdfInfo, renderPages, imageSize, cacheDir, shown, download, saveText } from "./transfer.js";

const VIEWS = "essentials.views";
const PAGES = "essentials.pdf_pages";
const PAGES_FILE = () => `${appHome()}/pdf-pages.json`;
const BATCH = 4, MAX = 500, GAP = 14;
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
let views = 0;
let pagesLoaded = false;

async function ensurePagesLoaded() {
  if (pagesLoaded || checking()) return;
  pagesLoaded = true;
  try {
    const raw = await readTextFile(PAGES_FILE());
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === "object") {
      setShared(PAGES, { ...saved, ...(shared(PAGES) ?? {}) });
    }
  } catch {}
}

function getSavedPage(key) {
  const n = (shared(PAGES) ?? {})[key];
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

function setSavedPage(key, page) {
  const map = shared(PAGES) ?? {};
  if (map[key] === page) return;
  const next = { ...map, [key]: page };
  // Keep file bounded to the 100 most recent entries.
  const keys = Object.keys(next);
  if (keys.length > 100) delete next[keys[0]];
  setShared(PAGES, next);
  if (!checking()) {
    writeTextFile(PAGES_FILE(), JSON.stringify(next, null, 2) + "\n").catch(() => {});
  }
}

export class Viewer {
  init(p, cx) {
    this.file = p.file ?? "";
    this.on = p.on ?? null;
    this.fileKey = JSON.stringify([this.on, this.file]);
    this.kind = this.file ? kindOf(this.file) : "text";
    this.overlay = p.overlay ?? null;
    if (this.overlay) this.handle = cx.focus_handle();
    this.id = `essentials-view-${Date.now().toString(36)}-${++views}`;
    this.zoom = 1;
    this.size = { width: 900, height: 700 };
    this.restoring = null;
    this.status = this.file ? (this.on ? `Copying from ${this.on}…` : "Loading…") : "No file selected";
    if (checking() || !this.file) return;
    if (this.kind === "pdf") this.visible = getSavedPage(this.fileKey);
    if (!this.overlay) {
      const before = new Set(Array.isArray(p.before) ? p.before : []);
      const targetSpace = p.targetSpace ?? null;
      const targetTab = p.targetTab ?? null;
      const wantName = base(this.file);
      const key = JSON.stringify([this.on, this.file]);
      cx.spawn(async (cx) => {
        for (let i = 0; i < 60 && !this.closed; i++) {
          const allSpaces = spaces();
          const claimed = new Set(
            Object.entries(shared(VIEWS) ?? {}).filter(([k]) => k !== key).map(([, v]) => v?.pane),
          );
          const candidates = panes()
            .filter((pn) => pn.mod === "essentials" && !before.has(pn.pane) && !claimed.has(pn.pane))
            .map((pn) => {
              const sp = allSpaces.find((s) => s.tabs.some((t) => t.id === pn.tab));
              const tab = sp?.tabs.find((t) => t.id === pn.tab);
              return sp && tab ? { sp, tab, pane: pn.pane } : null;
            })
            .filter(Boolean);
          const match =
            candidates.find((c) => targetTab && c.tab.id === targetTab)
            ?? candidates.find((c) => (!targetSpace || c.sp.id === targetSpace) && c.tab.name === wantName)
            ?? candidates.find((c) => !targetSpace || c.sp.id === targetSpace)
            ?? candidates[0];
          if (match) {
            this.viewRecord = { key, space: match.sp.id, tab: match.tab.id, pane: match.pane };
            setShared(VIEWS, { ...(shared(VIEWS) ?? {}), [key]: { space: match.sp.id, tab: match.tab.id, pane: match.pane } });
            cx.notify();
            break;
          }
          await cx.sleep(50);
        }
      });
    }
    cx.spawn(async (cx) => {
      if (this.kind === "pdf") {
        await ensurePagesLoaded();
        this.visible = getSavedPage(this.fileKey);
      }
      try { this.show(await this.load(cx), cx); this.status = null; }
      catch (e) { this.error = String(e?.message ?? e); this.status = null; }
      finally { cx.notify(); }
      this.follow(cx);
      cx.spawn(async (cx) => {
        while (!this.closed) {
          const i = this.ready ? this.wanted() : -1;
          if (i < 0) { await cx.sleep(250); continue; }
          try { await this.draw(i); } catch (e) { this.error = String(e?.message ?? e); await cx.sleep(2000); }
          cx.notify();
        }
      });
    });
  }

  async load(cx) {
    const { file, on, kind } = this, key = await stamp(file, on);
    if (kind === "text") {
      const text = await readTextFile(file, { on });
      if (text === null) throw new Error("This file is no longer available");
      if (text.includes("\0")) throw new Error("Binary file · no preview");
      return { key, text };
    }
    prune();
    if (kind === "image") {
      const local = await localCopy(file, on, key);
      return { key, local, dims: await imageSize(local) };
    }
    const local = on ? await localCopy(file, on, key) : file;
    if (!this.ready) { this.status = "Drawing pages…"; cx.notify(); }
    const info = await pdfInfo(local, MAX), prefix = `${cacheDir()}/${key}`;
    const ready = new Array(info.dims.length).fill(false);
    const at = Math.min(this.visible ?? 0, ready.length - 1), from = Math.floor(at / BATCH) * BATCH, to = Math.min(from + BATCH, ready.length);
    await renderPages(local, prefix, from + 1, to);
    for (let k = from; k < to; k++) ready[k] = true;
    return { key, local, prefix, ready, count: info.count, dims: info.dims };
  }

  show(next, cx) {
    if (next.text !== undefined) {
      const t = theme(), ext = extOf(this.file) || "txt", big = next.text.length > 400000;
      const make = (readonly) => EditorState.new({ language: LANG[ext] ?? ext, readonly,
        value: big ? next.text.slice(0, 400000) + "\n… (file truncated)" : next.text,
        syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      this.saved = next.text;
      if (this.code && !this.locked && !big) this.code.set_value(next.text);
      else { this.code?.release(); this.code = make(big); }
      this.locked = big ? "Too large to edit here" : this.code.value() !== next.text ? "Read only: the editor would change this file's line endings" : null;
      if (this.locked && !big) { this.code.release(); this.code = make(true); }
      if (!this.locked) this.code.on("change", (_e, cx) => {
        const dirty = this.code.value() !== this.saved;
        if (dirty !== this.dirty) { this.dirty = dirty; cx.notify(); }
      });
      this.dirty = false; this.conflict = false;
    } else {
      const firstPdf = this.kind === "pdf" && !this.ready;
      const prevLen = this.ready?.length ?? 0;
      const prevPage = this.visible ?? getSavedPage(this.fileKey);
      this.scroll ??= VirtualListScrollHandle.new();
      Object.assign(this, next);
      if (this.ready) {
        const target = Math.max(0, Math.min(prevPage, this.ready.length - 1));
        this.visible = target;
        setSavedPage(this.fileKey, target);
        if (target > 0 && cx && (firstPdf || prevLen !== this.ready.length)) {
          this.restoreScroll(target, cx);
        } else if (target > 0 && cx) {
          // Live reload with same page count: keep pixel offset unless the list reset to top.
          cx.spawn(async (cx) => {
            await cx.sleep(60);
            if (!this.closed && this.visible === 0 && target > 0) {
              this.restoreScroll(target, cx);
            }
          });
        }
      }
    }
    this.key = next.key; this.error = null;
  }

  restoreScroll(target, cx) {
    this.restoring = target;
    this.visible = target;
    this.scroll?.scroll_to_item(target, "top");
    cx.spawn(async (cx) => {
      for (const delay of [30, 90, 200]) {
        await cx.sleep(delay);
        if (this.closed) return;
        this.scroll?.scroll_to_item(target, "top");
        this.visible = target;
        cx.notify();
      }
      this.restoring = null;
      cx.notify();
    });
  }

  follow(cx) {
    cx.spawn(async (cx) => {
      let pending = null;
      while (!this.closed) {
        await cx.sleep(this.on ? 4000 : 1500);
        if (this.closed) return;
        if (window()?.visible === false) continue;
        let key;
        try { key = await stamp(this.file, this.on); } catch { continue; }
        if (key === this.key && !this.error) { pending = null; if (this.conflict) { this.conflict = false; cx.notify(); } continue; }
        if (this.ready && key !== pending) { pending = key; continue; }
        if (this.dirty) { pending = null; if (!this.conflict) { this.conflict = true; cx.notify(); } continue; }
        try {
          const next = await this.load(cx);
          if (this.closed) return;
          this.show(next, cx); this.status = null;
          cx.notify();
        } catch { /* retry on next poll */ }
        pending = null;
      }
    });
  }

  save(cx, overwrite = false) {
    if (this.kind !== "text" || this.locked || this.saving || !this.code || (!this.dirty && !overwrite)) return;
    this.saving = true; cx.notify();
    cx.spawn(async (cx) => {
      try {
        const text = this.code.value();
        if (!overwrite && await stamp(this.file, this.on).catch(() => null) !== this.key) { this.conflict = true; return; }
        await saveText(this.file, this.on, text);
        this.key = await stamp(this.file, this.on);
        this.saved = text; this.dirty = this.code.value() !== text; this.conflict = false;
      } catch (e) { notify({ title: `Cannot save ${base(this.file)}`, body: String(e?.message ?? e), level: "error" }); }
      finally { this.saving = false; cx.notify(); }
    });
  }

  revert(cx) {
    if (this.reloading) return;
    this.reloading = true;
    this.error = null;
    if (!this.ready && this.kind !== "text") this.status = this.on ? `Copying from ${this.on}…` : "Loading…";
    cx.notify();
    cx.spawn(async (cx) => {
      try { this.show(await this.load(cx), cx); this.status = null; }
      catch (e) {
        this.status = null;
        this.error = String(e?.message ?? e);
        notify({ title: `Cannot read ${base(this.file)}`, body: this.error, level: "error" });
      } finally {
        this.reloading = false;
        cx.notify();
      }
    });
  }

  wanted() {
    const v = this.visible, n = this.ready.length;
    for (const i of [v, v + 1, v + 2, v + 3, v + 4, v + 5, v - 1, v - 2]) if (i >= 0 && i < n && !this.ready[i]) return i;
    return -1;
  }

  async draw(i) {
    const { ready, local, prefix } = this;
    const from = Math.floor(i / BATCH) * BATCH, to = Math.min(from + BATCH, ready.length);
    await renderPages(local, prefix, from + 1, to);
    for (let k = from; k < to; k++) ready[k] = true;
  }

  jump(n) {
    n = Math.max(1, Math.min(this.ready.length, n));
    this.restoring = null;
    this.visible = n - 1;
    setSavedPage(this.fileKey, this.visible);
    this.scroll.scroll_to_item(n - 1, "top");
  }

  dockToRight() {
    const rec = this.viewRecord;
    if (!rec) return;
    const sp = spaces().find((s) => s.id === rec.space);
    if (!sp || sp.tabs.length < 2) return;
    const idx = sp.tabs.findIndex((t) => t.id === rec.tab);
    const targetTab = sp.tabs[idx > 0 ? idx - 1 : idx + 1];
    const targetPane = targetTab && panes().find((p) => p.tab === targetTab.id);
    if (!targetTab || !targetPane) return;

    const before = panes().filter((p) => p.mod === "essentials").map((p) => p.pane);
    const open = { ...(shared(VIEWS) ?? {}) };
    if (open[rec.key]?.pane === rec.pane) {
      delete open[rec.key];
      setShared(VIEWS, open);
    }
    run("space.select", { id: sp.id });
    run("tab.select", { id: targetTab.id });
    run("pane.split", {
      direction: "right",
      pane: targetPane.pane,
      mod: "essentials",
      props: this.on
        ? { file: this.file, on: this.on, before, targetSpace: sp.id, targetTab: targetTab.id }
        : { file: this.file, before, targetSpace: sp.id, targetTab: targetTab.id },
    });
    run("tab.close", { id: rec.tab, confirmed: true });
  }

  popOutToTab() {
    const rec = this.viewRecord;
    if (!rec) return;
    const before = panes().filter((p) => p.mod === "essentials").map((p) => p.pane);
    const open = { ...(shared(VIEWS) ?? {}) };
    if (open[rec.key]?.pane === rec.pane) {
      delete open[rec.key];
      setShared(VIEWS, open);
    }
    run("tab.new", {
      name: base(this.file),
      space: rec.space,
      mod: "essentials",
      props: this.on ? { file: this.file, on: this.on, before, targetSpace: rec.space } : { file: this.file, before, targetSpace: rec.space },
    });
    run("pane.close", { pane: rec.pane });
  }

  close() {
    this.closed = true;
    this.code?.release();
    if (this.viewRecord) {
      const open = { ...(shared(VIEWS) ?? {}) };
      if (open[this.viewRecord.key]?.pane === this.viewRecord.pane) {
        delete open[this.viewRecord.key];
        setShared(VIEWS, open);
      }
    }
  }

  button(t, id, label, enabled, tip, fn) {
    return div().id(`${this.id}-${id}`).min_w(24).h(24).px(5).flex().items_center().justify_center().rounded(5)
      .text_color(enabled ? t.muted : t.dim).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .when(enabled, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { fn(cx); cx.notify(); }))
      .child(label);
  }

  toolbar(t) {
    const zi = ZOOMS.indexOf(this.zoom), where = this.file ? (this.file.slice(0, this.file.length - base(this.file).length - 1) || "/") : "";
    const pdf = this.kind === "pdf" && this.ready, zoomable = !this.status && !this.error && this.kind !== "text" && (pdf || this.dims);
    const page = (this.visible ?? 0) + 1, last = this.ready?.length ?? 0;
    return h_flex().h(40).flex_none().px(12).gap(10).items_center().border_b(1).border_color(t.border).text_size(12.5)
      .child(div().flex_none().max_w(360).truncate().font_semibold().child(`${this.file ? base(this.file) : "Viewer"}${this.dirty ? " •" : ""}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`${this.on ? this.on + ":" : ""}${where}`))
      .when(this.kind === "text" && Boolean(this.locked), (el) => el.child(div().flex_none().text_color(t.dim).child(this.locked)))
      .when(this.kind === "text" && Boolean(this.conflict), (el) => el.child(h_flex().flex_none().gap(2).items_center()
        .child(div().px(4).text_color(t.blocked).child("Changed on disk"))
        .child(this.button(t, "revert", "Reload", true, "Drop edits and reload from disk", (cx) => this.revert(cx)))
        .child(this.button(t, "overwrite", "Overwrite", !this.saving, "Save over the changed file", (cx) => this.save(cx, true)))))
      .when(this.kind === "text" && !this.locked && !this.conflict && Boolean(this.code), (el) => el.child(
        this.button(t, "save", this.saving ? "Saving…" : "Save", this.dirty && !this.saving, "Save (ctrl-s)", (cx) => this.save(cx))))
      .when(Boolean(pdf), (el) => el.child(h_flex().flex_none().gap(2).items_center()
        .child(this.button(t, "prev", "‹", page > 1, "Previous page", () => this.jump(page - 1)))
        .child(div().min_w(70).text_center().child(`${page} / ${this.count}`))
        .child(this.button(t, "next", "›", page < last, "Next page", () => this.jump(page + 1)))))
      .when(Boolean(zoomable), (el) => el.child(h_flex().flex_none().gap(2).items_center()
        .child(this.button(t, "out", "−", zi > 0, "Zoom out", () => { this.zoom = ZOOMS[zi - 1]; }))
        .child(this.button(t, "fit", this.zoom === 1 ? "Fit" : `${Math.round(this.zoom * 100)}%`, this.zoom !== 1, "Back to fit", () => { this.zoom = 1; }))
        .child(this.button(t, "in", "+", zi < ZOOMS.length - 1, "Zoom in", () => { this.zoom = ZOOMS[zi + 1]; }))))
      .when(this.kind !== "text", (el) => el.child(this.button(t, "reload", "↻", !this.reloading, "Reload file", (cx) => this.revert(cx))))
      .when(Boolean(this.on), (el) => el.child(this.button(t, "dl", svg("mods/essentials/download.svg").size(14), true, "Download to ~/Downloads", (cx) => {
        const { file, on } = this;
        cx.spawn(async () => {
          try { notify({ title: `Downloaded ${base(file)}`, body: await download(file, on), level: "success" }); }
          catch (e) { notify({ title: "Download failed", body: String(e?.message ?? e), level: "error" }); }
        });
      })))
      .when(Boolean(this.local), (el) => el.child(this.button(t, "ext", svg("mods/essentials/open.svg").size(14), true, "Open with the default app", () => {
        exec("xdg-open", [this.local]).catch((e) => notify({ title: "Cannot open it", body: String(e?.message ?? e), level: "error" }));
      })))
      .when(!this.overlay && Boolean(this.viewRecord), (el) => {
        const count = panes().filter((p) => p.tab === this.viewRecord.tab).length;
        const canDock = count === 1 && (spaces().find((s) => s.id === this.viewRecord.space)?.tabs.length ?? 0) > 1;
        return count > 1
          ? el.child(this.button(t, "popout", "Tab ↗", true, "Move to its own full tab", () => this.popOutToTab()))
          : canDock
            ? el.child(this.button(t, "dock", "Split →", true, "Move onto the right side of the adjacent tab", () => this.dockToRight()))
            : el;
      })
      .when(Boolean(this.overlay), (el) => el.child(this.button(t, "close", "✕", true, "Close (Esc)", () => closeOverlay(this.overlay))));
  }

  pages(t) {
    const pane = this.size.width, width = Math.max(160, Math.min(pane, 1100) - 48) * this.zoom;
    const height = (i) => width * this.dims[i].h / this.dims[i].w;
    const page = (i) => div().h(height(i) + GAP).w_full().flex().justify_center().pt(GAP)
      .child(this.ready[i]
        ? image(shown(`${this.prefix}-${i + 1}.png`)).w(width).h(height(i)).flex_none().rounded(2)
        : div().w(width).h(height(i)).flex_none().rounded(2).bg(t.surface).flex().items_center().justify_center().text_color(t.dim).child(`Page ${i + 1}`));
    return v_flex().id(`${this.id}-pdf`).flex_1().min_h(0).relative().bg(t.canvas)
      .on_scroll_wheel((_e, cx) => cx.notify())
      .child(div().id(`${this.id}-x`).size_full().overflow_x_scrollbar()
        .child(v_flex().min_w(width + 48).h_full()
          .child(v_virtual_list(this.id, this.ready.length, this.ready.map((_r, i) => height(i) + GAP), (i) => `p${i}`,
            (range) => {
              if (this.restoring == null) {
                this.visible = range.start;
                setSavedPage(this.fileKey, range.start);
              }
              return Array.from({ length: range.end - range.start }, (_, k) => page(range.start + k));
            })
            .track_scroll(this.scroll).flex_1().min_h(0))
          .when(this.count > MAX, (el) => el.child(div().p(8).text_color(t.dim).child(`Showing the first ${MAX} of ${this.count} pages`)))))
      .child(Scrollbar.vertical(this.id).viewport_from_layout().absolute().inset_0());
  }

  picture(t) {
    if (!this.dims) return div().flex_1().min_h(0).p(16).bg(t.canvas).child(image(shown(this.local)).size_full());
    const w = Math.max(50, this.size.width - 32), h = Math.max(50, this.size.height - 72);
    const fit = Math.min(w / this.dims.w, h / this.dims.h, 1) * this.zoom;
    return div().id(`${this.id}-img`).flex_1().min_h(0).bg(t.canvas).overflow_scrollbar()
      .child(div().min_w_full().min_h_full().p(16).flex().items_center().justify_center()
        .child(image(shown(this.local)).w(this.dims.w * fit).h(this.dims.h * fit).flex_none()));
  }

  render() {
    const t = theme(), font = settings(), zoom = Number(font.zoom) || 1;
    return v_flex().id(this.id).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { this.size = { width: size.width / zoom, height: size.height / zoom }; cx.notify(); })
      .when(Boolean(this.overlay), (el) => el.track_focus(this.handle).bg(t.popover).rounded(8).border_1().border_color(t.border).overflow_hidden())
      .on_key_down((e, cx) => {
        if (this.overlay && e.key === "escape") { closeOverlay(this.overlay); cx.stop_propagation(); return; }
        if (e.key !== "s" || !(e.modifiers.control || e.modifiers.platform) || this.kind !== "text") return;
        this.save(cx); cx.stop_propagation();
      })
      .child(this.toolbar(t))
      .child(div().flex_1().min_h(0).flex().flex_col()
        .when(Boolean(this.overlay), (el) => el.on_mouse_down("left", (_e, cx) => { this.handle.focus(); cx.stop_propagation(); }))
        .child(this.error || this.status
          ? div().p(16).text_color(this.error ? t.ansi1 : t.dim).child(this.error || this.status)
          : this.kind === "pdf" ? this.pages(t)
          : this.kind === "image" ? this.picture(t)
          : Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)));
  }
}
