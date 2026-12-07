"""Generate Herdr's essentials layout dynamically from the currently shipped main.json.

Re-run after any Herdr update (via ./herdr/setup.sh) to pick up Herdr's latest UI
while keeping link_handlers, the jj right panel, and the essentials command host.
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


main_path = Path(sys.argv[1])
out_path = Path(sys.argv[2])

if not main_path.exists():
    sys.exit(0)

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

# 3. Add a compact Pomofocus toggle button in the top bar right beside the tabs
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
if not out_path.exists() or out_path.read_text() != text:
    with tempfile.NamedTemporaryFile(mode="w", dir=out_path.parent, delete=False) as f:
        f.write(text)
    os.replace(f.name, out_path)
    print(f"built {out_path} from {main_path.name}")
