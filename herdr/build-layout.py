"""Generate Herdr's essentials layout dynamically from the currently shipped main.json.

Re-run after any Herdr update (via ./herdr/setup.sh) to pick up Herdr's latest UI
while keeping link_handlers, the jj & pomo right panels, the top-right Pomodoro button
next to Files/Changes, and the essentials command host.
"""
import json
import os
import sys
import tempfile
from pathlib import Path


def find_node(node, target_id):
    if isinstance(node, dict):
        if node.get("id") == target_id:
            return node
        for child in node.get("children", []):
            found = find_node(child, target_id)
            if found is not None:
                return found
    return None


def write_atomic(path: Path, text: str) -> bool:
    if path.exists() and path.read_text() == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        f.write(text)
    os.replace(f.name, path)
    return True


def build_tabs_mod(herdr_dir: Path) -> bool:
    """Generate mods/essentials-tabs from Herdr's shipped mods/sheet-tabs with a Pomo button
    placed right next to Files and Changes. Returns True on success, False to fall back.
    """
    src_dir = herdr_dir / "mods" / "sheet-tabs"
    src_main = src_dir / "main.js"
    if not src_main.exists():
        return False

    src = src_main.read_text()
    changes_anchor = '.when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))'
    width_anchor = 'const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);'
    icon_anchor = 'const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;'
    sync_anchor = "const now = shownPanel(panel, body);"

    if changes_anchor not in src or width_anchor not in src or icon_anchor not in src:
        return False

    pomo_btn_code = """.when(panelIcons, el => {
          const pst = shared("essentials.pomo");
          const prun = Boolean(pst?.running && pst?.endAt);
          const prem = prun ? Math.max(0, pst.endAt - Date.now()) : 0;
          const psec = Math.ceil(prem / 1000);
          const pclock = `${String(Math.floor(psec / 60)).padStart(2, "0")}:${String(psec % 60).padStart(2, "0")}`;
          const paccent = pst?.mode === "short" ? t.ansi6 : pst?.mode === "long" ? t.accent : t.ansi1;
          const pon = panel && !panel.hidden && body?.active === "pomo";
          return el.child(h_flex().id("panel-pomo").h(28).px(9).gap(6).flex_none().items_center().rounded(7)
            .accessibility_label("Pomofocus").when(!panelLabels && !prun, x => x.tooltip("Pomofocus (Ctrl+Shift+M)"))
            .text_size(12.5).when(pon, x => x.bg(t.selected))
            .text_color(prun ? paccent : pon ? t.foreground : t.muted)
            .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
            .on_click((_e, cx) => this.choosePanel(space, pon ? null : "pomo", cx))
            .child(svg("mods/essentials/pomo.svg").size(14).flex_none())
            .when(panelLabels || prun, x => x.child(div().w(42).flex_none()
              .when(prun, d => d.font_family(settings().font_family))
              .child(prun ? pclock : "Pomo"))));
        })"""

    patched = src.replace(width_anchor, width_anchor.replace(";", " + 78;"), 1)
    patched = patched.replace(icon_anchor, icon_anchor.replace(";", " + 32;"), 1)
    if sync_anchor in patched:
        patched = patched.replace(
            sync_anchor,
            sync_anchor + '\n    if (now === "pomo" || now === "jj") return;',
            1,
        )
    patched = patched.replace(
        changes_anchor,
        changes_anchor + "\n        " + pomo_btn_code,
        1,
    )

    dst_dir = herdr_dir / "mods" / "essentials-tabs"
    dst_dir.mkdir(parents=True, exist_ok=True)
    for item in src_dir.iterdir():
        if item.name in ("main.js", "gpui-kit.d.ts", "jsconfig.json") or not item.is_file():
            continue
        dst = dst_dir / item.name
        if dst.is_symlink():
            dst.unlink()
        raw = item.read_bytes()
        if not dst.exists() or dst.read_bytes() != raw:
            dst.write_bytes(raw)

    if write_atomic(dst_dir / "main.js", patched):
        print(f"built {dst_dir / 'main.js'} from sheet-tabs")
    return True


main_path = Path(sys.argv[1])
out_path = Path(sys.argv[2])

if not main_path.exists():
    sys.exit(0)

herdr_dir = main_path.parent.parent
data = json.loads(main_path.read_text())
data["name"] = "Essentials"

# 1. Register essentials as terminal link handler
handlers = list(data.get("link_handlers") or [])
if "essentials" not in handlers:
    handlers.insert(0, "essentials")
data["link_handlers"] = handlers

# 2. Add jj and pomo blocks to the right-side panel stack (matching sibling bare prop)
panel_body = find_node(data, "panel-body")
if panel_body and isinstance(panel_body.get("children"), list):
    children = panel_body["children"]
    use_bare = any(
        isinstance(c.get("content"), dict) and c["content"].get("props", {}).get("bare")
        for c in children
    )
    for block_id in ("jj", "pomo"):
        if not any(c.get("id") == block_id for c in children):
            props = {block_id: True, "bare": True} if use_bare else {block_id: True}
            children.append({
                "id": block_id,
                "type": "block",
                "content": {"mod": "essentials", "props": props},
            })

# 3. Place the Pomofocus button right next to Files and Changes in the top-right bar
#    (generated live from Herdr's shipped sheet-tabs; falls back to a left chip if upstream changes)
tabs_node = find_node(data, "tabs")
if tabs_node and tabs_node.get("content", {}).get("mod") == "sheet-tabs" and build_tabs_mod(herdr_dir):
    tabs_node["content"] = {"mod": "essentials-tabs"}
else:
    work = find_node(data, "work")
    if work and isinstance(work.get("children"), list):
        for i, child in enumerate(work["children"]):
            if child.get("id") == "tabs" and child.get("type") == "block":
                bar_size = child.get("size", {"px": 46})
                tabs_block = dict(child)
                tabs_block["size"] = {"weight": 1}
                work["children"][i] = {
                    "id": "tabs-row",
                    "type": "row",
                    "size": bar_size,
                    "resizable": False,
                    "children": [
                        {
                            "id": "pomo-chip",
                            "type": "block",
                            "size": {"px": 90},
                            "window_drag": True,
                            "content": {"mod": "essentials", "props": {"pomoChip": True}},
                        },
                        tabs_block,
                    ],
                }
                break

# 4. Mount a zero-height essentials host block so global mod commands work without forking tabs
host_parent = find_node(data, "work") or data
if isinstance(host_parent.get("children"), list):
    if not any(c.get("id") == "essentials-host" for c in host_parent["children"]):
        host_parent["children"].append({
            "id": "essentials-host",
            "type": "block",
            "size": {"px": 0},
            "content": {"mod": "essentials"},
        })

text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
if write_atomic(out_path, text):
    print(f"built {out_path} from {main_path.name}")
