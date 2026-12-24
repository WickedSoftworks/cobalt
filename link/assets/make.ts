// Rebuilds the icons from the website's own icon.svg. Run: bun link/assets/make.ts
// Needs Chromium, Chrome or Edge to draw the SVG; set BROWSER to its path if it isn't found.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dir;
const browser = [process.env.BROWSER, `${process.env.LOCALAPPDATA}/Chromium/Application/chrome.exe`, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => p && existsSync(p));
if (!browser) throw new Error("No browser found. Set BROWSER.");

const big = (await Bun.file(join(here, "../../src/web/icon.svg")).text()).replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
// At 16 to 24 pixels the same shape fills the square and has a larger centre, or it turns to mush.
const small = `<path fill="#3b6cf0" d="M16 0 30 8v16L16 32 2 24V8z"/><path fill="#d5dffb" d="M16 8 23 12v8l-7 4-7-4v-8z"/>`;
const badge = (px: number) => px <= 24 ? `<circle cx="24" cy="24" r="8" fill="#ffb020"/>` : `<circle cx="24" cy="24.5" r="7.5" fill="#070a13"/><circle cx="24" cy="24.5" r="6" fill="#ffb020"/>`;
const sizes = [16, 20, 24, 32, 40, 48, 64, 256];
const svgs = ["app", "trouble"].flatMap((kind) => sizes.map((px) => ({ kind, px, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${px}" height="${px}">${px <= 24 ? small : big}${kind === "trouble" ? badge(px) : ""}</svg>` })));

const tmp = mkdtempSync(join(tmpdir(), "cobalt-icons-"));
const page = join(tmp, "page.html");
await Bun.write(page, `<body><pre id=o></pre>${svgs.map((s) => `<img src="data:image/svg+xml;base64,${btoa(s.svg)}">`).join("")}<script>
onload=()=>{o.textContent='@@'+JSON.stringify([...document.images].map(i=>{const c=document.createElement('canvas');c.width=c.height=i.naturalWidth;const g=c.getContext('2d');g.drawImage(i,0,0);
return{png:c.toDataURL().split(',')[1],px:btoa(String.fromCharCode.apply(null,i.naturalWidth>64?[]:g.getImageData(0,0,c.width,c.height).data))}}))+'@@'}</script>`);
const run = Bun.spawnSync([browser, "--headless=new", "--user-data-dir=" + join(tmp, "profile"), "--dump-dom", pathToFileURL(page).href], { stderr: "ignore", maxBuffer: 1e8 });
const drawn = JSON.parse(/@@(\[.*?\])@@<\/pre>/s.exec(run.stdout.toString())![1]!) as { png: string; px: string }[];
try { rmSync(tmp, { recursive: true, force: true }); } catch {}

/** One picture inside an .ico: a PNG for 256, a 32-bit bitmap for the rest, as Windows expects. */
function picture(px: number, d: { png: string; px: string }): Buffer {
  if (px > 64) return Buffer.from(d.png, "base64");
  const rgba = Buffer.from(d.px, "base64"), mask = Math.ceil(px / 32) * 4 * px, out = Buffer.alloc(40 + px * px * 4 + mask);
  out.writeUInt32LE(40, 0); out.writeInt32LE(px, 4); out.writeInt32LE(px * 2, 8); out.writeUInt16LE(1, 12); out.writeUInt16LE(32, 14);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const s = (y * px + x) * 4, t = 40 + ((px - 1 - y) * px + x) * 4;
    out[t] = rgba[s + 2]!; out[t + 1] = rgba[s + 1]!; out[t + 2] = rgba[s]!; out[t + 3] = rgba[s + 3]!;
  }
  return out;
}
for (const kind of ["app", "trouble"]) {
  const pics = svgs.flatMap((s, i) => (s.kind === kind ? [{ px: s.px, data: picture(s.px, drawn[i]!) }] : []));
  const head = Buffer.alloc(6 + 16 * pics.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(pics.length, 4);
  let at = head.length;
  pics.forEach((p, i) => { const e = 6 + 16 * i; head[e] = head[e + 1] = p.px % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6); head.writeUInt32LE(p.data.length, e + 8); head.writeUInt32LE(at, e + 12); at += p.data.length; });
  await Bun.write(join(here, `${kind}.ico`), Buffer.concat([head, ...pics.map((p) => p.data)]));
  console.log(`${kind}.ico`, at, "bytes");
}
