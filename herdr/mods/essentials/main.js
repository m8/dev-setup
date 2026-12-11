// Essentials: update-proof Herdr mod with zero forks of Herdr's built-in UI.
//  1. Smart Ctrl+Shift+Arrow navigation (panes first, then tabs/spaces)
//  2. Ctrl+Tab Alt+Tab-style toggle to the most recently used tab (across spaces)
//  3. Document viewer in a right split / tab when Ctrl-clicking file links (link.js + viewer.js)
//  4. Pomofocus right-side panel toggled with Ctrl+Shift+M (pomo.js)
import { View, div } from "gpui-kit";
import { spaces, panes, focused, run, layout, props, nextCommand, checking } from "herdr";
import { Viewer } from "./viewer.js";
import { Pomo, PomoChip, loadPomoState, tickPomo } from "./pomo.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Invisible host mounted in layouts/essentials.json to receive global mod commands.
class Host {
  init(_props, cx) {
    this.closed = false;
    this.history = [];
    this.rightClickSet = new Set();
    if (checking()) return;
    this.recordActive();
    this.syncRightClick();
    loadPomoState();
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const cmd = await nextCommand();
        if (this.closed) break;
        if (cmd.startsWith("go_")) await this.smartGo(cmd.slice(3), cx);
        else if (cmd === "last") this.switchLast();
        else if (cmd === "pomo") this.toggleSidePanel("pomo");
      }
    });
    cx.spawn(async (cx) => {
      while (!this.closed) {
        tickPomo();
        await cx.sleep(1000);
      }
    });
  }

  close() {
    this.closed = true;
  }

  activeTabId() {
    const sp = spaces().find((s) => s.active);
    return sp?.tabs?.find((t) => t.active)?.id ?? focused()?.tab ?? null;
  }

  recordActive() {
    const id = this.activeTabId();
    if (!id || this.history[0] === id) return id;
    this.history = [id, ...this.history.filter((x) => x !== id)].slice(0, 30);
    return id;
  }

  switchLast() {
    const current = this.recordActive();
    const live = new Set();
    for (const sp of spaces()) {
      for (const tab of sp.tabs ?? []) live.add(tab.id);
    }
    this.history = this.history.filter((id) => live.has(id));
    const target = this.history.find((id) => id !== current);
    if (target) {
      this.history = [target, ...this.history.filter((x) => x !== target)];
      run("tab.select", { id: target });
    } else {
      run("tab.next");
    }
  }

  // Move to an adjacent split pane first; at the edge (or single-pane tab),
  // continue to the previous/next tab (left/right) or space (up/down).
  async smartGo(dir, cx) {
    const before = focused();
    const tabPanes = before?.tab ? panes().filter((p) => p.tab === before.tab) : [];
    if (tabPanes.length > 1) {
      run("pane.go", { direction: dir });
      await cx.sleep(20);
      if (focused()?.pane !== before?.pane) return;
    }
    if (dir === "left") run("tab.prev");
    else if (dir === "right") run("tab.next");
    else if (dir === "up") run("space.prev");
    else if (dir === "down") run("space.next");
  }

  toggleSidePanel(childId) {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === childId) {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: childId });
      run("layout.show", { id: "panel" });
    }
  }

  syncRightClick() {
    for (const p of panes()) {
      if (!p.terminal || this.rightClickSet.has(p.terminal)) continue;
      const prog = `${p.program?.key ?? ""} ${p.program?.name ?? ""}`;
      if (/nvim|neovim/i.test(prog)) {
        this.rightClickSet.add(p.terminal);
        run("terminal.right_click", { to: "program", terminal: p.terminal });
      }
    }
  }

  render() {
    if (!checking()) {
      this.recordActive();
      this.syncRightClick();
    }
    return div();
  }
}

export default class Essentials extends View {
  init(given, cx) {
    const p = props() ?? given;
    this.face = p?.pomo ? new Pomo() : p?.pomoChip ? new PomoChip() : p?.file ? new Viewer() : new Host();
    this.face.init(p ?? {}, cx);
  }
  render(cx) { return this.face.render(cx); }
  async close() { this.face.close?.(); }
}
