import {createHash} from "node:crypto";
import {mkdir, stat, readFile, readdir, writeFile} from "node:fs/promises";
import path from "node:path";

const hash = data => createHash("sha256").update(data).digest("hex");
const batchSize = 2 * 1024 * 1024;

// Standard HD1. Only include music used by the shipped game, never QA data,
// release receipts, endpoints or the experimental ?hd2=1 sprite directories.
export async function buildOfflinePack(output, commit, game) {
  const files = [];
  const packs = [];
  const seen = new Set();
  const folder = path.join(output, "offline");
  await mkdir(folder, {recursive:true});
  let batch = [];
  let size = 0;
  async function flush() {
    if (!batch.length) return;
    const bytes = Buffer.concat(batch.map(item => item.bytes));
    const src = "/offline/" + hash(bytes) + ".bin";
    await writeFile(path.join(output, src), bytes);
    packs.push({src, files:batch.map(item => item.url)});
    batch = [];
    size = 0;
  }
  async function visit(dir) {
    for (const name of (await readdir(path.join(output, dir))).sort()) {
      const file = path.posix.join(dir, name);
      if (["assets/hd/all-v2","assets/hd/early-v2"].includes(file)) continue;
      const full = path.join(output, file);
      const info = await stat(full);
      if (info.isDirectory()) {
        if (dir || ["assets","pwa","render","online-v3"].includes(name)) await visit(file);
        continue;
      }
      if (!/\.(?:png|jpg|mp3|js|css|json|html|webmanifest)$/.test(file)) continue;
      if (!dir && (name.endsWith(".json") || name === "door-sw.js" ||
          (name.endsWith(".html") && name !== "index.html"))) continue;
      if (name.endsWith(".mp3") && !game.includes(file)) continue;
      const url = file === "index.html" ? "/" : "/" + file.split("/").map(encodeURIComponent).join("/");
      const bytes = await readFile(full);
      const digest = hash(bytes);
      files.push({url, size:bytes.length, hash:digest});
      if (seen.has(digest)) continue;
      seen.add(digest);
      // Batch small images for first install. Patches use individual files.
      if (file.startsWith("assets/") && bytes.length < 256 * 1024) {
        if (size + bytes.length > batchSize) await flush();
        batch.push({url,bytes});
        size += bytes.length;
      }
    }
  }
  await visit("");
  await flush();
  const data = JSON.stringify({format:1, commit, files, packs});
  await writeFile(path.join(folder, "manifest.json"), data);
  return {bytes:files.reduce((sum,file) => sum + file.size,0), hash:hash(data)};
}
