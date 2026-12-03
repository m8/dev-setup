"""Merge custom shortcuts into Herdr's keys.json."""
import json
import os
import sys
import tempfile
from pathlib import Path

OURS = {
    "ctrl-space": "mod.open:navigation",
    "ctrl-shift-left": "pane.go:left",
    "ctrl-shift-right": "pane.go:right",
    "ctrl-shift-up": "pane.go:up",
    "ctrl-shift-down": "pane.go:down",
}

path = Path(sys.argv[1])
keys = json.loads(path.read_text()) if path.exists() else {}
section = keys.setdefault("global", {})
if any(section.get(k) != v for k, v in OURS.items()):
    section.update(OURS)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        json.dump(keys, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(f.name, path)
