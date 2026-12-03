// Ctrl-click on a file path in a terminal: open PDFs, images, and text documents
// in a floating Herdr window (works for remote SSH terminals too via scp).
import { exec, openOverlay, home } from "herdr";
import { extOf } from "./transfer.js";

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
  // link.path is null for remote paths; fall back to the raw text.
  let file = link.path ?? link.raw;
  if (file.startsWith("file://")) file = decodeURIComponent(file.replace(/^file:\/\/[^/]*/, ""));
  file = file.replace(/(?::\d+(?:-\d+)?(?::\d+)?|#L\d+(?:-\d+)?)$/, "");
  if (!file || file.endsWith("/")) return "pass";
  if (!file.startsWith("/")) {
    // ~ is not expanded by exec or scp; remote commands already start in that home.
    if (file.startsWith("~/")) file = on ? file.slice(2) : `${home()}/${file.slice(2)}`;
    else if (source.cwd) file = `${source.cwd.replace(/\/+$/, "")}/${file.replace(/^\.\//, "")}`;
    else return "pass";
  }
  if (PASS_EXT.has(extOf(file))) return "pass";
  if (!on && (await exec("test", ["-d", file])).code === 0) return "pass";

  openOverlay({
    mod: "viewer",
    props: { file, on },
    kind: "window",
    key: `viewer:${on ?? ""}:${file}`,
    width: 0.6,
    height: 0.75,
  });
  return "handled";
}
