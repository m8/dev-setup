// Ctrl-click on a file path in a terminal: open PDFs, images, and text documents
// in a tab (reusing an existing tab if that file is already open). Works over SSH via scp.
import { exec, run, home, spaces, panes, shared, setShared } from "herdr";
import { base, extOf } from "./transfer.js";

const TABS = "essentials.tabs";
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
  const all = spaces();
  const viewerTabs = new Set(panes().filter((p) => p.mod === "essentials").map((p) => p.tab));
  const open = { ...(shared(TABS) ?? {}) };
  let pruned = false;
  for (const [k, v] of Object.entries(open)) {
    const alive = viewerTabs.has(v.tab) && all.find((s) => s.id === v.space)?.tabs.some((t) => t.id === v.tab);
    if (!alive) {
      delete open[k];
      pruned = true;
    }
  }
  if (pruned) setShared(TABS, open);

  const hit = open[key];
  if (hit) {
    run("space.select", { id: hit.space });
    run("tab.select", { id: hit.tab });
    return "handled";
  }

  const before = [...viewerTabs];
  run("tab.new", {
    name: base(file),
    space: source.space,
    mod: "essentials",
    props: on ? { file, on, before, targetSpace: source.space } : { file, before, targetSpace: source.space },
  });
  return "handled";
}
