// Essentials: update-proof Herdr mod with zero forks of Herdr's built-in UI.
//  1. Smart Ctrl+Shift+Arrow navigation (panes first, then tabs/spaces)
//  2. Document viewer in a new tab when Ctrl-clicking file links (link.js + viewer.js)
//  3. Jujutsu (jj) right-side panel toggled with Ctrl+Shift+J (jj.js)
import { View, div } from "gpui-kit";
import { panes, focused, run, layout, props, nextCommand, checking } from "herdr";
import { Viewer } from "./viewer.js";
import { Jj } from "./jj.js";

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
    if (checking()) return;
    cx.spawn(async (cx) => {
      while (!this.closed) {
        const cmd = await nextCommand();
        if (this.closed) break;
        if (cmd.startsWith("go_")) await this.smartGo(cmd.slice(3), cx);
        else if (cmd === "jj") this.toggleJjPanel();
      }
    });
  }

  close() {
    this.closed = true;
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

  toggleJjPanel() {
    const root = layout(), panel = find(root, "panel"), body = find(root, "panel-body");
    if (panel && !panel.hidden && body?.active === "jj") {
      run("layout.hide", { id: "panel" });
    } else {
      run("layout.select", { stack: "panel-body", child: "jj" });
      run("layout.show", { id: "panel" });
    }
  }

  render() {
    return div();
  }
}

export default class Essentials extends View {
  init(given, cx) {
    const p = props() ?? given;
    this.face = p?.jj ? new Jj() : p?.file ? new Viewer() : new Host();
    this.face.init(p ?? {}, cx);
  }
  render(cx) { return this.face.render(cx); }
  async close() { this.face.close?.(); }
}
