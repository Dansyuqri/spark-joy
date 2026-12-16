import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extract, extractStack } from "../cli/lib/extract";
import { writeJson } from "../cli/lib/runs";
import { fileLines } from "../cli/lib/server";
import { exportStatic } from "../cli/lib/static";
import { makeRepo, planFor, stackRepo } from "./fixture";

const cleanup: string[] = [];
afterEach(() => {
  for (const d of cleanup.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tmp(prefix: string) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(d);
  return d;
}

// A stand-in for dist/app.
function appDir() {
  const d = tmp("spark-joy-app-");
  writeFileSync(join(d, "index.html"), "<!doctype html><html><head><title>t</title></head><body></body></html>");
  mkdirSync(join(d, "assets"));
  writeFileSync(join(d, "assets/app.js"), "console.log(1)");
  return d;
}

async function planned() {
  const root = makeRepo();
  cleanup.push(root);
  const { hunks, paths } = await extract({ cwd: root, base: "main" });
  await writeJson(paths.plan, planFor(hunks));
  return { root, paths, hunks };
}

const read = (dir: string, file: string) => readFileSync(join(dir, file), "utf8");

describe("exportStatic", () => {
  it("copies the app, marks it static and bakes in the run without the repo path", async () => {
    const { root, paths } = await planned();
    const app = appDir();
    const out = join(tmp("spark-joy-out-"), "public");
    await exportStatic({ paths, appDir: app, outDir: out });

    expect(read(out, "assets/app.js")).toBe("console.log(1)");
    expect(read(out, "index.html")).toContain('<head>\n    <meta name="spark-joy-static" content="1"><title>');
    expect(read(app, "index.html")).not.toContain("spark-joy-static");
    const run = JSON.parse(read(out, "run.json"));
    expect(run.meta.repoRoot).toBe("");
    expect(run.plan.strategies.length).toBeGreaterThan(0);
    expect(read(out, "run.json")).not.toContain(root);
  });

  it("writes files.json with the text /api/file serves, for text files only", async () => {
    const { paths } = await planned();
    const out = tmp("spark-joy-out-");
    await exportStatic({ paths, appDir: appDir(), outDir: out });
    const files = JSON.parse(read(out, "files.json")) as Record<string, string[]>;
    const [, math] = await fileLines(paths, "src/math.ts", undefined);
    expect(files["src/math.ts"]).toEqual((math as { lines: string[] }).lines);
    expect(Object.keys(files)).not.toContain("logo.bin");
    expect(Object.keys(files)).not.toContain("src/old.ts");
  });

  it("keys a stack's files by PR", async () => {
    const repo = stackRepo();
    cleanup.push(repo.root);
    const { paths } = await extractStack({ cwd: repo.root, forge: repo.forge, remote: "origin", start: 3 });
    const out = tmp("spark-joy-out-");
    await exportStatic({ paths, appDir: appDir(), outDir: out });
    const files = JSON.parse(read(out, "files.json")) as Record<string, string[]>;
    const [, v1] = await fileLines(paths, "src/app.ts", 1);
    const [, v2] = await fileLines(paths, "src/app.ts", 2);
    expect(files["1\0src/app.ts"]).toEqual((v1 as { lines: string[] }).lines);
    expect(files["2\0src/app.ts"]).toEqual((v2 as { lines: string[] }).lines);
    expect(files["1\0src/app.ts"]).not.toEqual(files["2\0src/app.ts"]);
  });

  it("refuses a non-empty folder unless forced, and then deletes nothing", async () => {
    const { paths } = await planned();
    const out = tmp("spark-joy-out-");
    writeFileSync(join(out, "keep.txt"), "mine");
    writeFileSync(join(out, "run.json"), "old");
    await expect(exportStatic({ paths, appDir: appDir(), outDir: out })).rejects.toThrow("pass --force");
    expect(read(out, "run.json")).toBe("old");
    await exportStatic({ paths, appDir: appDir(), outDir: out, force: true });
    expect(read(out, "keep.txt")).toBe("mine");
    expect(read(out, "run.json")).not.toBe("old");
  });

  it("refuses without a valid plan or a built app", async () => {
    const root = makeRepo();
    cleanup.push(root);
    const { paths } = await extract({ cwd: root, base: "main" });
    const out = join(tmp("spark-joy-out-"), "public");
    await expect(exportStatic({ paths, appDir: appDir(), outDir: out })).rejects.toThrow("no valid plan to export");
    await writeJson(paths.plan, { nope: true });
    await expect(exportStatic({ paths, appDir: appDir(), outDir: out })).rejects.toThrow("no valid plan to export");
    const { paths: ok } = await planned();
    await expect(exportStatic({ paths: ok, appDir: join(root, "missing"), outDir: out })).rejects.toThrow("npm run build:app");
  });
});
