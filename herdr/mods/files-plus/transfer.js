// Copies between this computer and the machines Herdr reaches over ssh, and the local
// copies the viewer draws from. Nothing is ever overwritten: a taken name gets " (1)".
import { exec, hc, home, appHome, run, spaces, shared, setShared, writeTextFile } from "herdr";

const LONG = 600000; // exec's cap: 10 minutes a file
const SCP = ["-r", "-p", "-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--"];

export const base = (p) => p.replace(/\/+$/, "").split("/").pop();
export const extOf = (p) => { const b = base(p), i = b.lastIndexOf("."); return i > 0 ? b.slice(i + 1).toLowerCase() : ""; };

const KINDS = {
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"],
};
/** "pdf", "image" or "text": which viewer shows it. */
export function kindOf(path) {
  const ext = extOf(path);
  return Object.keys(KINDS).find((k) => KINDS[k].includes(ext)) ?? "text";
}

async function must(promise, what) {
  const r = await promise;
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || what);
  return r;
}

// Prints a name in folder $1 that nothing has yet: "a.pdf", else "a (1).pdf", "a (2).pdf"…
const FREE = 'dst=$1; b=$2; n=$b; i=1; while [ -e "$dst/$n" ] || [ -L "$dst/$n" ]; do case $b in ?*.*) n="${b%.*} ($i).${b##*.}";; *) n="$b ($i)";; esac; i=$((i+1)); done; printf "%s" "$n"; test -d "$dst"';
async function freeName(dir, name, on) {
  const r = await must(exec("sh", ["-c", FREE, "free", dir, name], { on }), `Cannot write to ${dir}`);
  return r.stdout;
}

/** The ssh address Herdr uses for a machine, for scp. */
export async function sshTarget(on) {
  const r = await must(hc(["machine", "ls", "--json"]), "Cannot list machines");
  const m = (JSON.parse(r.stdout).machines ?? []).find((m) => m.name === on);
  if (!m) throw new Error(`Unknown machine ${on}`);
  if (m.via) throw new Error(`${on} is not reached over plain ssh, so scp cannot copy`);
  return m.target || m.host;
}

/** Copies local files and folders into `dir` (on machine `on`, or here). Resolves the names they got. */
export async function upload(paths, dir, on, progress) {
  const host = on ? await sshTarget(on) : null, done = [];
  for (const raw of paths) {
    const src = raw.replace(/\/+$/, "") || "/";
    const name = await freeName(dir, base(src), on);
    progress?.(name);
    if (host) await must(exec("scp", [...SCP, src, `${host}:${dir}/${name}`], { timeout: LONG }), "scp failed");
    else await must(exec("cp", ["-R", "--", src, `${dir}/${name}`], { timeout: LONG }), "cp failed");
    done.push(name);
  }
  return done;
}

/** Copies a file or folder from machine `on` into ~/Downloads. Resolves where it landed. */
export async function download(path, on) {
  const dir = `${home()}/Downloads`;
  await exec("mkdir", ["-p", dir]);
  const host = await sshTarget(on), name = await freeName(dir, base(path), null);
  await must(exec("scp", [...SCP, `${host}:${path}`, `${dir}/${name}`], { timeout: LONG }), "scp failed");
  return `${dir}/${name}`;
}

// image() draws only files inside the Herdr home, so pages and pictures land here.
export const CACHE = "data/files-plus/cache";
export const cacheDir = () => `${appHome()}/${CACHE}`;
/** The name image() takes for a file in the cache: relative to the Herdr home. */
export const shown = (path) => path.startsWith(`${appHome()}/`) ? path.slice(appHome().length + 1) : path;

function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, "0") + (a >>> 0).toString(16).padStart(8, "0");
}

// The cache holds copies of what was read: for this user only.
const ownCache = () => must(exec("sh", ["-c", 'mkdir -p "$1" && chmod 700 "$1"', "cache", cacheDir()]), "Cannot make the cache folder");

/** A key that changes when the file does: its machine, path, modification time and size. */
export async function stamp(path, on) {
  const r = await must(exec("stat", ["-c", "%Y %s", "--", path], { on }), "Cannot read this file");
  return hash(`${on ?? ""}\0${path}\0${r.stdout.trim()}`);
}

/** A copy of the file in the cache (fetched over scp from another machine). Resolves its path. */
export async function localCopy(path, on, key) {
  const dir = cacheDir(), out = `${dir}/${key}.${extOf(path) || "bin"}`;
  await ownCache();
  if ((await exec("test", ["-s", out])).code === 0) return out;
  const part = `${out}.part`;
  if (on) await must(exec("scp", [...SCP, `${await sshTarget(on)}:${path}`, part], { timeout: LONG }), "scp failed");
  else await must(exec("cp", ["--", path, part], { timeout: LONG }), "cp failed");
  await must(exec("mv", ["-f", "--", part, out]), "Cannot keep the copy");
  return out;
}

/** Replaces a text file's content, here or on machine `on`. The file keeps its mode, and a
 *  link stays a link. The text goes through a file in the cache, so its size has no limit
 *  from a command line. */
export async function saveText(path, on, text) {
  await ownCache();
  const tmp = `${cacheDir()}/save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeTextFile(tmp, text, null);
  try {
    if (on) await must(exec("scp", ["-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--", tmp, `${await sshTarget(on)}:${path}`], { timeout: LONG }), "scp failed");
    else await must(exec("cp", ["--", tmp, path], { timeout: LONG }), "Cannot write this file");
  } finally { exec("rm", ["-f", "--", tmp]).catch(() => {}); }
}

// Which tab shows which file, so a file opens once: { '["machine","/path"]': { space, tab } }.
// Kept in shared state: other mods that open files here (skills) read and write it too.
const TABS = "files-plus.tabs", opening = new Set();
/** Shows the file's tab, or opens one for it. */
export function openFile(file, on, name, cx) {
  const key = JSON.stringify([on ?? null, file]), all = spaces(), open = { ...(shared(TABS) ?? {}) };
  for (const [k, v] of Object.entries(open)) if (!all.find((s) => s.id === v.space)?.tabs.some((t) => t.id === v.tab)) delete open[k];
  const hit = open[key];
  if (hit) { run("space.select", { id: hit.space }); run("tab.select", { id: hit.tab }); return; }
  const space = all.find((s) => s.active);
  if (opening.has(key) || !space) return;
  opening.add(key);
  const before = new Set(space.tabs.map((t) => t.id));
  run("tab.new", { name: name ?? base(file), mod: "files-plus", props: on ? { file, on } : { file } });
  // The new tab's id is the one the space didn't have before.
  cx.spawn(async (cx) => {
    for (let i = 0; i < 60; i++) {
      await cx.sleep(50);
      const fresh = spaces().find((s) => s.id === space.id)?.tabs.find((t) => !before.has(t.id));
      if (fresh) { setShared(TABS, { ...open, [key]: { space: space.id, tab: fresh.id } }); break; }
    }
    opening.delete(key);
  });
}

/** Drops cached pages and copies not touched for a week. */
export function prune() {
  exec("find", [cacheDir(), "-type", "f", "-mtime", "+7", "-delete"]).catch(() => {});
}

/** { count, dims: [{ w, h }] } for the first `max` pages, as drawn (rotation applied). */
export async function pdfInfo(file, max) {
  const r = await must(exec("pdfinfo", ["-f", "1", "-l", String(max), file]), "Cannot read this PDF");
  const count = Number(/^Pages:\s+(\d+)/m.exec(r.stdout)?.[1] ?? 0);
  if (!count) throw new Error("This PDF has no pages");
  const dims = new Array(Math.min(count, max)).fill(null);
  for (const m of r.stdout.matchAll(/^Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+) pts/gm)) {
    if (m[1] <= dims.length) dims[m[1] - 1] = { w: Number(m[2]), h: Number(m[3]) };
  }
  for (const m of r.stdout.matchAll(/^Page\s+(\d+) rot:\s+(\d+)/gm)) {
    const d = dims[m[1] - 1];
    if (d && Number(m[2]) % 180 === 90) dims[m[1] - 1] = { w: d.h, h: d.w };
  }
  const first = dims.find(Boolean) ?? { w: 612, h: 792 };
  return { count, dims: dims.map((d) => d ?? first) };
}

// Pages $3..$4 of $1 as "$2-<n>.png". Rendered under a name of its own first, so a
// half-drawn page is never shown and two viewers of one file don't collide.
const PAGES = '[ -s "$2-$3.png" ] && [ -s "$2-$4.png" ] && exit 0; p="$2.$$"; pdftoppm -png -scale-to-x 1500 -scale-to-y -1 -f "$3" -l "$4" "$1" "$p" || exit 1; for f in "$p"-*.png; do n=${f##*-}; n=${n%.png}; while [ "${n#0}" != "$n" ]; do n=${n#0}; done; mv -f "$f" "$2-$n.png"; done';
export async function renderPages(file, prefix, from, to) {
  await ownCache();
  await must(exec("sh", ["-c", PAGES, "pages", file, prefix, String(from), String(to)], { timeout: LONG }), "Cannot draw this PDF (is poppler-utils installed?)");
}

// ImageMagick picks a decoder from a file's content, and some of its decoders run other
// programs (Ghostscript) or read other files. Naming the decoder from the extension keeps
// a file that only claims to be a picture away from those; SVG goes without a size.
const CODER = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp", bmp: "bmp" };

/** { w, h } of a picture in pixels, or null when ImageMagick isn't there or can't say. */
export async function imageSize(file) {
  const coder = CODER[extOf(file)];
  if (!coder) return null;
  try {
    const r = await exec("identify", ["-format", "%w %h", `${coder}:${file}[0]`]);
    const [w, h] = r.stdout.trim().split(" ").map(Number);
    return r.code === 0 && w > 0 && h > 0 ? { w, h } : null;
  } catch { return null; }
}
