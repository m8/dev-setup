// Interactive Shortcuts settings dialog for Herdr.
// Reads and writes ~/.config/herdr-app/keys.json live (Herdr hot-reloads it on save).
import { View, div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { appHome, commands, readTextFile, writeTextFile, props, closeOverlay, theme, notify, checking } from "herdr";

const GROUPS = [
  ["Panes", /^pane\.|^essentials\.go_/],
  ["Tabs", /^tab\.|^essentials\.last$/],
  ["Spaces", /^space\./],
  ["Agents", /^agent\./],
  ["Terminal", /^terminal\.|^send:|^terminal$/],
  ["Window & Mods", /./],
];

const BARE_MODS = new Set(["control", "shift", "alt", "platform", "cmd", "super", "meta", "fn"]);

function actionText(val) {
  return typeof val === "string" ? val : JSON.stringify(val);
}

function actionLabel(val) {
  const s = actionText(val);
  if (s === "terminal") return "pass key to terminal";
  if (s.startsWith("send:")) return "send " + JSON.stringify(s.slice(5));
  if (typeof val === "object" && val?.command) return `${val.command} ${JSON.stringify(val.args ?? {})}`;
  const [name, arg] = s.split(":");
  const words = name.replace(/[._]/g, " ");
  return arg ? `${words} ${arg}` : words;
}

export default class Shortcuts extends View {
  init(_props, cx) {
    this.path = `${appHome()}/keys.json`;
    this.raw = null;
    this.data = {};
    this.section = "all";
    this.filter = "";
    this.editing = null; // null | { mode: "add" | "edit", section, origKey? }
    this.recording = false;
    this.error = null;
    this.saving = false;
    this.cmds = checking() ? [] : commands();

    this.handle = cx.focus_handle();
    this.recordHandle = cx.focus_handle();

    this.searchInput = InputState.new({ placeholder: "Filter by key or action…" });
    this.searchInput.on("change", (_e, cx) => { this.filter = this.searchInput.value(); cx.notify(); });

    this.keyInput = InputState.new({ placeholder: "e.g. ctrl-shift-left" });
    this.keyInput.on("submit", (_e, cx) => this.save(cx));

    this.actionInput = InputState.new({ placeholder: "e.g. pane.go:left, tab.next" });
    this.actionInput.on("change", (_e, cx) => cx.notify());
    this.actionInput.on("submit", (_e, cx) => this.save(cx));

    if (checking()) return;
    this.searchInput.focus();
    this.load(cx);
  }

  load(cx) {
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(this.path);
        this.raw = text;
        this.data = text ? JSON.parse(text) : { global: {}, terminal: {} };
        this.error = null;
      } catch (e) {
        this.error = `Cannot read keys.json: ${e?.message ?? e}`;
      }
      cx.notify();
    });
  }

  async persist(nextData, message, cx) {
    if (this.saving) return false;
    this.saving = true;
    cx.notify();
    try {
      const text = JSON.stringify(nextData, null, 2) + "\n";
      await writeTextFile(this.path, text, this.raw);
      this.raw = text;
      this.data = nextData;
      this.error = null;
      if (message) notify({ title: "Shortcuts updated", body: message, level: "success" });
      return true;
    } catch (e) {
      // Reload in case keys.json changed externally
      const fresh = await readTextFile(this.path).catch(() => null);
      if (fresh !== null) {
        this.raw = fresh;
        try { this.data = JSON.parse(fresh); } catch {}
      }
      notify({ title: "Could not save keys.json", body: String(e?.message ?? e), level: "error" });
      return false;
    } finally {
      this.saving = false;
      cx.notify();
    }
  }

  startAdd(cx) {
    const section = this.section === "all" ? "global" : this.section;
    this.editing = { mode: "add", section };
    this.recording = false;
    this.keyInput.set_value("");
    this.actionInput.set_value("");
    this.keyInput.focus();
    cx.notify();
  }

  startEdit(section, key, action, cx) {
    this.editing = { mode: "edit", section, origKey: key };
    this.recording = false;
    this.keyInput.set_value(key);
    this.actionInput.set_value(actionText(action));
    this.keyInput.focus();
    cx.notify();
  }

  cancelEdit(cx) {
    this.editing = null;
    this.recording = false;
    this.searchInput.focus();
    cx.notify();
  }

  toggleRecord(cx) {
    this.recording = !this.recording;
    if (this.recording) this.recordHandle.focus();
    else this.keyInput.focus();
    cx.notify();
  }

  save(cx) {
    if (!this.editing || this.saving) return;
    const key = this.keyInput.value().trim().toLowerCase();
    const rawAction = this.actionInput.value().trim();
    if (!key) { notify({ title: "Key is empty", body: "Enter or record a shortcut key first.", level: "warning" }); return; }
    if (!rawAction) { notify({ title: "Action is empty", body: "Enter a Herdr command (e.g. pane.go:left).", level: "warning" }); return; }
    let parsedAction = rawAction;
    if (rawAction.startsWith("{")) {
      try { parsedAction = JSON.parse(rawAction); }
      catch (e) { notify({ title: "Invalid JSON action", body: String(e?.message ?? e), level: "error" }); return; }
    }
    const { mode, section, origKey } = this.editing;
    const next = JSON.parse(JSON.stringify(this.data));
    const sec = (next[section] ??= {});
    if (mode === "edit" && origKey && origKey !== key) delete sec[origKey];
    sec[key] = parsedAction;
    cx.spawn(async (cx) => {
      if (await this.persist(next, `${key} → ${rawAction}`, cx)) {
        this.editing = null;
        this.recording = false;
        this.searchInput.focus();
        cx.notify();
      }
    });
  }

  remove(section, key, cx) {
    if (this.saving) return;
    const next = JSON.parse(JSON.stringify(this.data));
    if (next[section]) delete next[section][key];
    cx.spawn(async (cx) => {
      if (await this.persist(next, `Removed ${key} (${section})`, cx)) {
        if (this.editing?.section === section && this.editing?.origKey === key) {
          this.editing = null;
          this.recording = false;
        }
        cx.notify();
      }
    });
  }

  suggestions() {
    const q = this.actionInput.value().trim().toLowerCase();
    if (!q || q.includes(":") || q.startsWith("{")) return [];
    return this.cmds.filter((c) => c.name.toLowerCase().includes(q) || c.about.toLowerCase().includes(q)).slice(0, 5);
  }

  rows() {
    const f = this.filter.trim().toLowerCase();
    const out = [];
    for (const [sec, map] of Object.entries(this.data ?? {})) {
      if (this.section !== "all" && sec !== this.section) continue;
      if (!map || typeof map !== "object") continue;
      for (const [k, v] of Object.entries(map)) {
        const act = actionText(v);
        if (f && !k.toLowerCase().includes(f) && !act.toLowerCase().includes(f) && !actionLabel(v).toLowerCase().includes(f)) continue;
        out.push({ section: sec, key: k, action: v, actionStr: act });
      }
    }
    return out;
  }

  renderEditor(t) {
    const ed = this.editing;
    const secs = [...new Set(["global", "terminal", ...Object.keys(this.data ?? {})])];
    const sugg = this.suggestions();
    const pill = (id, label, active, onClick) => div().id(id).px(8).py(3).rounded(5).text_size(11.5).cursor_pointer()
      .bg(active ? t.selected : t.background).text_color(active ? t.foreground : t.muted)
      .border_1().border_color(active ? t.accent : t.border)
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(onClick).child(label);
    const btn = (id, label, color, onClick) => div().id(id).px(10).py(5).rounded(6).text_size(12).cursor_pointer()
      .bg(t.background).border_1().border_color(t.border).text_color(color)
      .hover((s) => s.bg(t.hover)).on_click(onClick).child(label);

    return v_flex().p(12).gap(10).rounded(8).bg(t.surface).border_1().border_color(t.accent)
      .child(h_flex().items_center().justify_between()
        .child(div().font_semibold().text_size(12.5).text_color(t.foreground)
          .child(ed.mode === "add" ? "Add shortcut" : `Edit shortcut (${ed.section})`))
        .when(ed.mode === "add", (el) => el.child(h_flex().gap(6).items_center()
          .child(div().text_size(11.5).text_color(t.dim).child("Section:"))
          .children(secs.map((s) => pill(`ed-sec-${s}`, s, ed.section === s, (_e, cx) => { ed.section = s; cx.notify(); }))))))
      .child(h_flex().gap(8).items_center()
        .child(v_flex().w(240).gap(4)
          .child(div().text_size(11).text_color(t.dim).child("Key (type or press Record)"))
          .child(h_flex().gap(6).items_center()
            .child(Input.new(this.keyInput).flex_1().h(32).px(8).rounded(6).border_1().border_color(this.recording ? t.accent : t.border).bg(t.background).text_size(12.5).text_color(t.foreground))
            .child(div().id("sc-record").h(32).px(10).flex().items_center().rounded(6).cursor_pointer().text_size(11.5)
              .bg(this.recording ? t.accent : t.background).text_color(this.recording ? t.background : t.foreground)
              .border_1().border_color(this.recording ? t.accent : t.border)
              .on_click((_e, cx) => this.toggleRecord(cx))
              .child(this.recording ? "Press key…" : "Record"))))
        .child(v_flex().flex_1().min_w(0).gap(4)
          .child(div().text_size(11).text_color(t.dim).child("Action (command or command:arg)"))
          .child(Input.new(this.actionInput).h(32).px(8).rounded(6).border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground))))
      .when(this.recording, (el) => el.child(div().id("sc-capture").track_focus(this.recordHandle)
        .px(10).py(6).rounded(6).bg(t.background).border_1().border_color(t.accent).text_size(11.5).text_color(t.accent)
        .on_key_down((e, cx) => {
          cx.stop_propagation();
          if (e.key === "escape") { this.recording = false; this.keyInput.focus(); cx.notify(); return; }
          if (BARE_MODS.has(e.key?.toLowerCase())) return;
          if (e.keystroke) {
            this.keyInput.set_value(e.keystroke);
            this.recording = false;
            this.actionInput.focus();
            cx.notify();
          }
        })
        .child("Listening for a key combo… Press Esc to cancel (or type global combos directly in the Key box).")))
      .when(sugg.length > 0, (el) => el.child(v_flex().gap(2)
        .children(sugg.map((c, i) => h_flex().id(`sc-sugg-${i}`).px(8).py(4).gap(10).rounded(5).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            const suffix = c.args?.some((a) => a.required) ? ":" : "";
            this.actionInput.set_value(c.name + suffix);
            this.actionInput.focus();
            cx.notify();
          })
          .child(div().text_size(12).text_color(t.accent).child(c.name))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(c.about))))))
      .child(h_flex().gap(8).items_center().justify_between()
        .child(ed.mode === "edit"
          ? btn("sc-delete", "Delete", t.ansi1, (_e, cx) => this.remove(ed.section, ed.origKey, cx))
          : div())
        .child(h_flex().gap(8)
          .child(btn("sc-cancel", "Cancel", t.muted, (_e, cx) => this.cancelEdit(cx)))
          .child(btn("sc-save", this.saving ? "Saving…" : "Save", t.accent, (_e, cx) => this.save(cx)))));
  }

  render() {
    const t = theme();
    const sections = ["all", ...Object.keys(this.data ?? {})];
    const all = this.rows();
    const seen = new Set();
    const groups = GROUPS.map(([name, re]) => {
      const items = all.filter((r) => !seen.has(r) && re.test(r.actionStr) && (seen.add(r) || true));
      return [name, items];
    }).filter(([, items]) => items.length > 0);

    return v_flex().id("shortcuts").track_focus(this.handle).size_full().min_h(0).p(18).gap(12)
      .bg(t.popover).text_size(12).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key !== "escape") return;
        cx.stop_propagation();
        if (this.recording) { this.recording = false; this.keyInput.focus(); cx.notify(); }
        else if (this.editing) this.cancelEdit(cx);
        else closeOverlay(props().overlay);
      })
      .child(h_flex().h(26).items_center().justify_between().gap(8)
        .child(h_flex().gap(10).items_center()
          .child(div().text_size(15).font_semibold().child("Shortcuts"))
          .child(div().text_size(11.5).text_color(t.dim).child("keys.json · click any row to edit")))
        .child(h_flex().gap(8).items_center()
          .child(div().id("sc-add").px(10).py(4).rounded(6).cursor_pointer().text_size(12)
            .bg(t.surface).border_1().border_color(t.border).text_color(t.accent)
            .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.startAdd(cx)).child("+ Add"))
          .child(div().id("sc-close").px(8).py(4).rounded(6).cursor_pointer().text_size(11.5).text_color(t.dim)
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => closeOverlay(props().overlay)).child("Esc"))))
      .child(h_flex().gap(8).items_center()
        .child(Input.new(this.searchInput).flex_1().h(34).px(10).rounded(8).border_1().border_color(t.border).bg(t.background).text_size(12.5).text_color(t.foreground))
        .child(h_flex().gap(4)
          .children(sections.map((s) => div().id(`sc-tab-${s}`).px(9).py(5).rounded(6).cursor_pointer().text_size(11.5)
            .bg(this.section === s ? t.selected : t.background).text_color(this.section === s ? t.foreground : t.muted)
            .hover((st) => st.bg(t.hover)).on_click((_e, cx) => { this.section = s; cx.notify(); })
            .child(s === "all" ? "All" : s)))))
      .when(Boolean(this.error), (el) => el.child(div().px(10).py(6).rounded(6).bg(t.surface).text_color(t.ansi1).child(this.error)))
      .when(Boolean(this.editing), (el) => el.child(this.renderEditor(t)))
      .child(v_flex().id("sc-list").flex_1().min_h(0).overflow_y_scrollbar().gap(10).py(2)
        .children(groups.map(([name, items]) => v_flex().gap(2)
          .child(div().px(6).text_size(11).font_semibold().text_color(t.dim).child(`${name} · ${items.length}`))
          .children(items.map((r, i) => {
            const active = this.editing?.section === r.section && this.editing?.origKey === r.key;
            return h_flex().id(`sc-row-${r.section}-${i}`).h(34).px(8).gap(10).rounded(7).items_center().cursor_pointer()
              .when(active, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
              .on_click((_e, cx) => this.startEdit(r.section, r.key, r.action, cx))
              .child(div().w(175).flex_none().truncate().text_color(t.accent).font_medium().child(r.key))
              .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.actionStr))
              .child(div().max_w(190).truncate().text_size(11.5).text_color(t.dim).child(actionLabel(r.action)))
              .when(this.section === "all" && r.section !== "global", (el) => el.child(
                div().px(6).py(2).rounded(4).bg(t.surface).text_size(10.5).text_color(t.muted).child(r.section)))
              .child(div().id(`sc-del-${r.section}-${i}`).px(6).py(2).rounded(4).text_color(t.dim)
                .hover((s) => s.bg(t.selected).text_color(t.ansi1))
                .tooltip("Delete shortcut")
                .on_click((_e, cx) => { cx.stop_propagation(); this.remove(r.section, r.key, cx); })
                .child("×"));
          }))))
        .when(groups.length === 0, (el) => el.child(div().p(12).text_color(t.dim).child("No matching shortcuts"))));
  }
}
