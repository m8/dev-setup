import { View, div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { spaces, panes, focused, shared, run, theme, props, closeOverlay } from "herdr";

export default class Navigation extends View {
  init(_props, cx) {
    this.page = "menu";
    this.index = 0;
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.input = InputState.new({ placeholder: "Type a name or row number" });
    this.input.on("change", (_e, cx) => { this.index = 0; this.scroll.scroll_to_item(0); cx.notify(); });
    this.input.on("submit", () => this.choose(this.rows()[this.index]));
  }

  rows() {
    const all = spaces();
    const current = all.find(s => s.active);
    const focus = focused();
    const allPanes = panes();
    if (this.page === "menu") {
      const previous = (shared("navigation.recentPanes") ?? [])
        .filter(id => id !== focus?.pane)
        .map(id => allPanes.find(p => p.pane === id && p.terminal)).find(Boolean);
      return [
        { key: "s", label: "Choose a space", page: "spaces" },
        { key: "t", label: "Choose a terminal", page: "terminals" },
        { key: "Space", label: "Previous terminal", detail: previous?.name || previous?.title || previous?.terminal || "No previous terminal", pane: previous?.pane },
      ];
    }
    let items;
    if (this.page === "spaces") {
      items = all.map(s => ({ label: s.name, detail: s.machine || "Local", current: s.active, space: s.id }));
    } else {
      items = (current?.tabs ?? []).flatMap(tab => allPanes.filter(p => p.tab === tab.id && p.terminal).map(p => ({
        label: p.name || p.title || p.program?.name || p.terminal,
        detail: `Tab ${tab.name} · ${p.terminal}`, current: p.pane === focus?.pane, pane: p.pane,
      })));
    }
    const query = this.input.value().trim().toLowerCase();
    return items.map((row, i) => ({ ...row, key: String(i + 1) }))
      .filter(row => row.key === query || (row.label + " " + row.detail).toLowerCase().includes(query))
      .sort((a, b) => Number(b.key === query) - Number(a.key === query));
  }

  choose(row, cx) {
    if (!row) return;
    if (row.page) {
      this.page = row.page;
      this.index = 0;
      cx.notify();
      this.input.focus();
    } else if (row.space || row.pane) {
      closeOverlay(props().overlay);
      if (row.space) run("space.select", { id: row.space });
      else run("pane.focus", { pane: row.pane });
    }
  }

  render() {
    const t = theme(), rows = this.rows(), menu = this.page === "menu";
    this.index = Math.max(0, Math.min(this.index, rows.length - 1));
    const title = menu ? "Navigate" : this.page === "spaces" ? "Spaces" : "Terminals in this space";
    return v_flex().id("navigation").track_focus(this.handle).w_full().min_h(0).p(12).gap(7).bg(t.popover).text_size(13)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        const k = e.key;
        if (k === "escape") closeOverlay(props().overlay);
        else if (menu && ["s", "t", "space", " "].includes(k)) this.choose(rows[k === "s" ? 0 : k === "t" ? 1 : 2], cx);
        else if (menu && k === "enter") this.choose(rows[this.index], cx);
        else if ((k === "up" || k === "down") && rows.length) {
          this.index = (this.index + (k === "up" ? -1 : 1) + rows.length) % rows.length;
          this.scroll.scroll_to_item(this.index);
        } else return;
        cx.stop_propagation();
        cx.notify();
      })
      .child(h_flex().items_center().justify_between().child(div().font_semibold().text_color(t.foreground).child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc to close")))
      .when(!menu, el => el.child(h_flex().h(32).px(8).items_center().rounded(5).border_1().border_color(t.accent)
        .child(Input.new(this.input).flex_1().h_full().text_color(t.foreground))))
      .child(v_flex().id("nav-list").track_scroll(this.scroll).overflow_y_scrollbar().h(Math.min(264, Math.max(1, rows.length) * 33))
        .children(rows.map((r, i) => h_flex().id("nav-" + r.key).h(33).flex_none().px(6).gap(8).items_center().rounded(5)
          .when(i === this.index, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).on_click((_e, cx) => this.choose(r, cx))
          .child(div().w(40).text_size(12).text_color(t.muted).child(r.key))
          .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.label))
          .child(div().max_w(180).truncate().text_size(11).text_color(t.dim).child([r.current ? "Current" : "", r.detail].filter(Boolean).join(" · ")))))
        .when(rows.length === 0, el => el.child(div().p(6).text_color(t.dim).child("No matches"))));
  }
}
