"""Merge custom shortcuts from dev-setup's keys.json into Herdr's keys.json."""
import json
import os
import sys
import tempfile
from pathlib import Path

src_path = Path(sys.argv[1])
dst_path = Path(sys.argv[2])

ours = json.loads(src_path.read_text())
keys = json.loads(dst_path.read_text()) if dst_path.exists() else {}

changed = False
for section_name, bindings in ours.items():
    section = keys.setdefault(section_name, {})
    for k, v in bindings.items():
        if section.get(k) != v:
            section[k] = v
            changed = True

if changed:
    with tempfile.NamedTemporaryFile(mode="w", dir=dst_path.parent, delete=False) as f:
        json.dump(keys, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(f.name, dst_path)
