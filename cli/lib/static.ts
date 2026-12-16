import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { staticFileKey } from "../../shared/derive";
import { fileLines, loadRun } from "./server";
import type { RunPaths } from "./runs";

// Tells the app it is a static export: data comes from run.json and files.json.
export const STATIC_MARKER = '<meta name="spark-joy-static" content="1">';

export interface StaticExport {
  paths: RunPaths;
  appDir: string;
  outDir: string;
  // Write into a non-empty outDir, over files already there; nothing is deleted.
  force?: boolean;
}

// The review app with the run baked in, for GitLab Pages or any static host.
export async function exportStatic(opts: StaticExport): Promise<{ files: number }> {
  const { paths, appDir, outDir } = opts;
  if (!existsSync(join(appDir, "index.html"))) throw new Error(`the review app isn't built (no ${join(appDir, "index.html")}); run \`npm run build:app\``);
  const run = await loadRun(paths);
  if (!run.plan) throw new Error("no valid plan to export; run `spark-joy validate`");
  const existing = await readdir(outDir).catch(() => []);
  if (existing.length && !opts.force) throw new Error(`${outDir} isn't empty; pass --force to write over it`);

  await mkdir(outDir, { recursive: true });
  await cp(appDir, outDir, { recursive: true, force: true });
  const html = await readFile(join(appDir, "index.html"), "utf8");
  await writeFile(join(outDir, "index.html"), html.replace(/<head>/i, (m) => `${m}\n    ${STATIC_MARKER}`));

  // No local paths on a published page.
  await writeFile(join(outDir, "run.json"), JSON.stringify({ ...run, meta: { ...run.meta, repoRoot: "" } }));

  const texts: Record<string, string[]> = {};
  const seen = new Set<string>();
  for (const h of run.hunks) {
    const key = staticFileKey(h.file, h.pr);
    if (seen.has(key)) continue;
    seen.add(key);
    const [status, body] = await fileLines(paths, h.file, h.pr);
    if (status === 200 && "lines" in body) texts[key] = body.lines;
  }
  await writeFile(join(outDir, "files.json"), JSON.stringify(texts));
  return { files: Object.keys(texts).length };
}
