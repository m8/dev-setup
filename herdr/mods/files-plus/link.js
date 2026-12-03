// Ctrl-click on a picture or PDF path in a terminal: show it in a floating Herdr window.
// Works for terminals on other machines too: the viewer copies the file here with scp.
import { openOverlay, home } from "herdr";

export async function handleLink({ link, source }) {
  if (link.kind !== "file") return "pass";
  const on = source.machine ?? null;
  // link.path is null for remote paths; then use the text as printed.
  let file = link.path ?? link.raw;
  if (file.startsWith("file://")) file = decodeURIComponent(file.replace(/^file:\/\/[^/]*/, ""));
  file = file.replace(/:\d+(:\d+)?$/, "");
  if (!file.startsWith("/")) {
    // ~ is not expanded by exec or scp; a remote command already starts in that home.
    if (file.startsWith("~/")) file = on ? file.slice(2) : `${home()}/${file.slice(2)}`;
    else if (source.cwd) file = `${source.cwd.replace(/\/+$/, "")}/${file.replace(/^\.\//, "")}`;
    else return "pass";
  }
  openOverlay({
    mod: "files-plus",
    props: { file, on, window: true },
    kind: "window",
    key: `files-plus-view:${on ?? ""}:${file}`,
    width: 0.6,
    height: 0.75,
  });
  return "handled";
}
