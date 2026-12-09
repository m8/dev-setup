// Local copies, remote scp transfers, PDF rendering, and image dimensions for the viewer.
import { exec, hc, home, appHome, writeTextFile } from "herdr";

const LONG = 600000;
const COPY_TIMEOUT = 25000;
const STAT_TIMEOUT = 8000;
const SCP = [
  "-r", "-p", "-q",
  "-o", "BatchMode=yes",
  "-o", "ConnectTimeout=8",
  "-o", "ServerAliveInterval=5",
  "-o", "ServerAliveCountMax=2",
  "--",
];

export const base = (p) => p.replace(/\/+$/, "").split("/").pop();
export const extOf = (p) => { const b = base(p), i = b.lastIndexOf("."); return i > 0 ? b.slice(i + 1).toLowerCase() : ""; };

const KINDS = {
  pdf: ["pdf"],
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"],
};

export function kindOf(path) {
  const ext = extOf(path);
  return Object.keys(KINDS).find((k) => KINDS[k].includes(ext)) ?? "text";
}

async function must(promise, what) {
  const r = await promise;
  if (r.code !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || what);
  return r;
}

const FREE = 'dst=$1; b=$2; n=$b; i=1; while [ -e "$dst/$n" ] || [ -L "$dst/$n" ]; do case $b in ?*.*) n="${b%.*} ($i).${b##*.}";; *) n="$b ($i)";; esac; i=$((i+1)); done; printf "%s" "$n"; test -d "$dst"';
async function freeName(dir, name) {
  const r = await must(exec("sh", ["-c", FREE, "free", dir, name]), `Cannot write to ${dir}`);
  return r.stdout;
}

async function sshTarget(on) {
  const r = await must(hc(["machine", "ls", "--json"]), "Cannot list machines");
  const m = (JSON.parse(r.stdout).machines ?? []).find((m) => m.name === on);
  if (!m) throw new Error(`Unknown machine ${on}`);
  if (m.via) throw new Error(`${on} is not reached over plain ssh, so scp cannot copy`);
  return m.target || m.host;
}

export async function download(path, on) {
  const dir = `${home()}/Downloads`;
  await exec("mkdir", ["-p", dir]);
  const host = await sshTarget(on), name = await freeName(dir, base(path));
  await must(exec("scp", [...SCP, `${host}:${path}`, `${dir}/${name}`], { timeout: LONG }), "scp failed");
  return `${dir}/${name}`;
}

export const cacheDir = () => `${appHome()}/data/essentials/cache`;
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

const ownCache = () => must(exec("sh", ["-c", 'mkdir -p "$1" && chmod 700 "$1"', "cache", cacheDir()]), "Cannot make the cache folder");

export async function stamp(path, on) {
  const r = await must(exec("stat", ["-c", "%Y %s", "--", path], { on, timeout: STAT_TIMEOUT }), "Cannot read this file");
  return hash(`${on ?? ""}\0${path}\0${r.stdout.trim()}`);
}

export async function localCopy(path, on, key) {
  const dir = cacheDir(), out = `${dir}/${key}.${extOf(path) || "bin"}`;
  await ownCache();
  if ((await exec("test", ["-s", out], { timeout: STAT_TIMEOUT })).code === 0) return out;
  const part = `${out}.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.part`;
  try {
    if (on) await must(exec("scp", [...SCP, `${await sshTarget(on)}:${path}`, part], { timeout: COPY_TIMEOUT }), "scp failed (timed out or disconnected)");
    else await must(exec("cp", ["--", path, part], { timeout: COPY_TIMEOUT }), "cp failed");
    await must(exec("mv", ["-f", "--", part, out], { timeout: STAT_TIMEOUT }), "Cannot keep the copy");
    return out;
  } catch (e) {
    exec("rm", ["-f", "--", part]).catch(() => {});
    throw e;
  }
}

export async function saveText(path, on, text) {
  await ownCache();
  const tmp = `${cacheDir()}/save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeTextFile(tmp, text, null);
  try {
    if (on) await must(exec("scp", ["-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--", tmp, `${await sshTarget(on)}:${path}`], { timeout: LONG }), "scp failed");
    else await must(exec("cp", ["--", tmp, path], { timeout: LONG }), "Cannot write this file");
  } finally { exec("rm", ["-f", "--", tmp]).catch(() => {}); }
}

export function prune() {
  exec("find", [cacheDir(), "-type", "f", "-mtime", "+1", "-delete"]).catch(() => {});
}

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

const PAGES = '[ -s "$2-$3.png" ] && [ -s "$2-$4.png" ] && exit 0; p="$2.$$"; pdftoppm -png -scale-to-x 1500 -scale-to-y -1 -f "$3" -l "$4" "$1" "$p" || exit 1; for f in "$p"-*.png; do n=${f##*-}; n=${n%.png}; while [ "${n#0}" != "$n" ]; do n=${n#0}; done; mv -f "$f" "$2-$n.png"; done';
export async function renderPages(file, prefix, from, to) {
  await ownCache();
  await must(exec("sh", ["-c", PAGES, "pages", file, prefix, String(from), String(to)], { timeout: LONG }), "Cannot draw this PDF (is poppler-utils installed?)");
}

const CODER = { png: "png", jpg: "jpeg", jpeg: "jpeg", gif: "gif", webp: "webp", bmp: "bmp" };

export async function imageSize(file) {
  const coder = CODER[extOf(file)];
  if (!coder) return null;
  try {
    const r = await exec("identify", ["-format", "%w %h", `${coder}:${file}[0]`]);
    const [w, h] = r.stdout.trim().split(" ").map(Number);
    return r.code === 0 && w > 0 && h > 0 ? { w, h } : null;
  } catch { return null; }
}
