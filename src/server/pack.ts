/** Makes cobalt-server.tar.gz, to unpack on a server. Add --data to take the stats along, which only the first move needs. */
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyAll } from "./backup.ts";

const root = join(import.meta.dir, "../.."), out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? join(root, "cobalt-server.tar.gz");
const dir = mkdtempSync(join(tmpdir(), "cobalt-pack-"));
try {
  // .env is left out on purpose: secrets are typed in on the server.
  for (const f of ["package.json", "bun.lock", "bunfig.toml", "tsconfig.json", "Dockerfile", ".dockerignore", "compose.yaml", ".env.example", "src", "link/dist"]) {
    if (!existsSync(join(root, f))) throw new Error(`${f} is missing. ${f === "link/dist" ? "Build Cobalt Link first, with link/build.cmd." : ""}`);
    cpSync(join(root, f), join(dir, f), { recursive: true });
  }
  if (process.argv.includes("--data")) console.log(`Took ${copyAll(process.env.COBALT_DATA ?? join(root, "data"), join(dir, "data"))} databases along`);
  const tar = Bun.spawnSync(["tar", "-czf", "-", "-C", dir, "."], { maxBuffer: 4 << 30 });
  if (!tar.success) throw new Error(tar.stderr.toString());
  await Bun.write(out, tar.stdout);
  console.log(`Made ${out}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
