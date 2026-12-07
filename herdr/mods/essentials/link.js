// Ctrl-click on a file path in a terminal:
//  - PDFs & images open in a split pane on the right of the current tab (beside nvim/terminal)
//  - Text/code documents open in a new tab
// Reuses an existing pane/tab if that exact file is already open. Works over SSH via scp.
import { exec, run, home, spaces, panes, shared, setShared } from "herdr";
import { base, extOf, kindOf } from "./transfer.js";

const VIEWS = "essentials.views";
const PASS_EXT = new Set([
  "zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst",
  "deb", "rpm", "iso", "dmg", "exe", "appimage",
  "so", "o", "a", "dylib", "dll", "pyc", "class", "wasm",
  "mp4", "mkv", "mov", "avi", "webm", "mp3", "wav", "flac", "ogg",
  "docx", "xlsx", "pptx", "odt", "ods", "odp",
]);

export async function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";
  const on = source.machine ?? null;
  let file = link.path ?? link.raw;
  if (file.startsWith("file://")) file = decodeURIComponent(file.replace(/^file:\/\/[^/]*/, ""));
  file = file.replace(/(?::\d+(?:-\d+)?(?::\d+)?|#L\d+(?:-\d+)?)$/, "");
  if (!file || file.endsWith("/")) return "pass";
  if (!file.startsWith("/")) {
    if (file.startsWith("~/")) file = on ? file.slice(2) : `${home()}/${file.slice(2)}`;
    else if (source.cwd) file = `${source.cwd.replace(/\/+$/, "")}/${file.replace(/^\.\//, "")}`;
    else return "pass";
  }
  if (PASS_EXT.has(extOf(file))) return "pass";
  if (!on && (await exec("test", ["-d", file])).code === 0) return "pass";

  const key = JSON.stringify([on, file]);
  const allSpaces = spaces();
  const viewerPanes = new Set(panes().filter((p) => p.mod === "essentials").map((p) => p.pane));
  const open = { ...(shared(VIEWS) ?? {}) };
  let pruned = false;
  for (const [k, v] of Object.entries(open)) {
    const alive = viewerPanes.has(v.pane) && allSpaces.find((s) => s.id === v.space)?.tabs.some((t) => t.id === v.tab);
    if (!alive) {
      delete open[k];
      pruned = true;
    }
  }
  if (pruned) setShared(VIEWS, open);

  const hit = open[key];
  if (hit) {
    run("space.select", { id: hit.space });
    run("tab.select", { id: hit.tab });
    run("pane.focus", { pane: hit.pane });
    return "handled";
  }

  const before = [...viewerPanes];
  const kind = kindOf(file);
  const props = on
    ? { file, on, before, targetSpace: source.space, targetTab: source.tab }
    : { file, before, targetSpace: source.space, targetTab: source.tab };

  // PDFs and images open in a split pane on the right of the current tab (great beside nvim).
  if ((kind === "pdf" || kind === "image") && source.pane) {
    run("pane.split", {
      direction: "right",
      pane: source.pane,
      mod: "essentials",
      props,
    });
  } else {
    run("tab.new", {
      name: base(file),
      space: source.space,
      mod: "essentials",
      props,
    });
  }
  return "handled";
}
