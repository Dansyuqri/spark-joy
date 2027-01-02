import { rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { extract, extractStack } from "../../../cli/lib/extract";
import { readState, writeJson } from "../../../cli/lib/runs";
import { loadRun } from "../../../cli/lib/server";
import { isIgnorable } from "../../../shared/derive";
import { makeRepo, planFor, relatedRepo, sh, stackRepo } from "../../../test/fixture";
import { emptyState } from "../../../shared/schema";
import { findRuns, fileSides, nextSteps, runTree, setStrategy, setViewed, stepAction, type ChunkEntry, type PrGroup } from "../src/model";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

async function planned() {
  const root = makeRepo();
  roots.push(root);
  const { hunks, paths } = await extract({ cwd: root, base: "main" });
  await writeJson(paths.plan, planFor(hunks));
  return { root, paths, hunks };
}

const chunks = (items: (ChunkEntry | PrGroup)[]) => items.filter((i): i is ChunkEntry => "files" in i);

describe("findRuns", () => {
  it("lists the runs under a repo, and none where there are none", async () => {
    const { root, paths } = await planned();
    expect((await findRuns(root)).map((p) => p.dir)).toEqual([paths.dir]);
    const empty = makeRepo();
    roots.push(empty);
    expect(await findRuns(empty)).toEqual([]);
  });
});

describe("runTree", () => {
  it("lists the chosen order's chunks, with skim last, and each chunk's files", async () => {
    const { paths } = await planned();
    const tree = runTree(await loadRun(paths));
    expect(tree.title).toBe("Math tweaks");
    expect(tree.strategyId).toBe("layers");
    expect(tree.strategies.map((s) => s.label)).toEqual(["Foundations first", "By feature"]);
    const cs = chunks(tree.items);
    expect(cs.map((c) => c.label)).toEqual(["1. Core", "2. Rest", "3. Tests", "Skim"]);
    expect(cs.map((c) => c.order)).toEqual([0, 1, 2, 3]);
    expect(cs[0]!.description).toContain("high risk");
    expect(cs[2]!.files.map((f) => f.file)).toEqual(["test/math.test.ts"]);
    expect(cs[3]!.files.map((f) => f.file)).toContain("package-lock.json");
    expect(cs.every((c) => c.status === "todo")).toBe(true);
    expect(tree.reviewed).toBe(0);
  });

  it("says when there is no plan yet", async () => {
    const root = makeRepo();
    roots.push(root);
    const { paths } = await extract({ cwd: root, base: "main" });
    const tree = runTree(await loadRun(paths));
    expect(tree.hasPlan).toBe(false);
    expect(tree.items).toEqual([]);
  });

  it("follows the order saved in the review state", async () => {
    const { paths } = await planned();
    await setStrategy(paths, "features");
    const tree = runTree(await loadRun(paths));
    expect(tree.strategyId).toBe("features");
    expect(chunks(tree.items)[0]!.label).toBe("1. Everything");
  });
});

describe("setViewed", () => {
  it("marks a file viewed in the same reviewed set the web app uses, keeping other state", async () => {
    const { paths } = await planned();
    await writeJson(paths.state, { reviewed: ["kept"], chunkNotes: { "layers/core": "note" }, lineNotes: [] });
    const file = chunks(runTree(await loadRun(paths)).items)[2]!.files[0]!;
    await setViewed(paths, file.hunks, true);

    const state = await readState(paths);
    expect(state.reviewed).toEqual(expect.arrayContaining(["kept", ...file.hunks.map((h) => h.hash)]));
    expect(state.chunkNotes).toEqual({ "layers/core": "note" });
    const tests = chunks(runTree(await loadRun(paths)).items)[2]!;
    expect(tests.files[0]!.viewed).toBe(true);
    expect(tests.status).toBe("done");

    await setViewed(paths, file.hunks, false);
    expect((await readState(paths)).reviewed).toEqual(["kept"]);
  });
});

describe("fileSides", () => {
  it("shows a chunk's changes on top of the chunks before it", async () => {
    const { paths, root, hunks } = await planned();
    // math.ts has two hunks (f3 and f25); put one in each chunk.
    const [f3, f25] = hunks.filter((h) => h.file === "src/math.ts").map((h) => h.id);
    await writeJson(paths.plan, {
      strategies: [{ id: "layers", chunks: [
        { id: "a", title: "A", intent: "First.", hunks: [f3] },
        { id: "b", title: "B", intent: "Second.", hunks: [f25] },
      ] }],
    });
    const run = await loadRun(paths);
    const base = sh(root, "show", "main:src/math.ts");
    const head = sh(root, "show", "feature:src/math.ts");

    const first = await fileSides(run, "layers", 0, "src/math.ts", undefined);
    expect(first.left).toBe(base);
    expect(first.right).toContain("return 33;");
    expect(first.right).not.toContain("return -25;");
    const second = await fileSides(run, "layers", 1, "src/math.ts", undefined);
    expect(second.left).toBe(first.right);
    expect(second.right).toBe(head);
  });

  it("starts added files empty and ends deleted files empty, and names renames by their old path", async () => {
    const { paths, root } = await planned();
    const run = await loadRun(paths);
    const all = await fileSides(run, "features", 0, "src/big.ts", undefined);
    expect(all.left).toBe("");
    expect(all.right).toBe(sh(root, "show", "feature:src/big.ts"));
    const del = await fileSides(run, "features", 0, "src/old.ts", undefined);
    expect(del.left).toBe(sh(root, "show", "main:src/old.ts"));
    expect(del.right).toBe("");
    const renamed = run.hunks.find((h) => h.status === "renamed")!;
    const skim = chunks(runTree(run).items).find((c) => c.label === "Skim")!;
    const r = await fileSides(run, "layers", skim.order, renamed.file, undefined);
    expect(r.leftName).toBe("notes name.txt");
    expect(r.left).toBe("a\nb\n");
  });

  it("puts binary files on neither side", async () => {
    const { paths } = await planned();
    const run = await loadRun(paths);
    expect(run.hunks.some((h) => h.file === "logo.bin" && isIgnorable(h))).toBe(true);
    const skim = chunks(runTree(run).items).find((c) => c.label === "Skim")!;
    expect(skim.files.find((f) => f.file === "logo.bin")!.binary).toBe(true);
    const sides = await fileSides(run, "layers", skim.order, "logo.bin", undefined);
    expect(sides.left).toBe(sides.right);
  });
});

describe("stacked PRs", () => {
  it("shows each PR against the one below it", async () => {
    const r = stackRepo();
    roots.push(r.dir);
    const { paths } = await extractStack({ cwd: r.root, forge: r.forge, remote: "origin", start: 3 });
    const run = await loadRun(paths);
    const tree = runTree(run);
    const cs = chunks(tree.items);
    expect(cs.map((c) => c.pr)).toEqual([1, 2, 3]);
    expect(cs[0]!.description).toContain("#1");
    expect(cs[1]!.files.map((f) => f.file).sort()).toEqual(["src/app.ts", "src/util.ts"]);

    const b = await fileSides(run, tree.strategyId!, cs[1]!.order, "src/app.ts", 2);
    expect(b.left).toContain("added by a");
    expect(b.right).toContain("rewritten by b");
    expect(b.left).not.toContain("rewritten by b");
  });

  it("groups a PR's chunks under it in orders that break PRs up", async () => {
    const r = stackRepo();
    roots.push(r.dir);
    const { paths, hunks } = await extractStack({ cwd: r.root, forge: r.forge, remote: "origin", start: 3 });
    const run = await loadRun(paths);
    const plan = { ...run.plan!, strategies: [...run.plan!.strategies] };
    plan.strategies.push({
      id: "layers",
      chunks: hunks.map((h, i) => ({ id: `c${i}`, title: `Chunk ${i}`, intent: "A piece.", kind: "core", hunks: [h.id], dependsOn: [], reviewFocus: [], risk: "low" })),
    });
    await writeJson(paths.plan, plan);
    await setStrategy(paths, "layers");
    const tree = runTree(await loadRun(paths));
    const groups = tree.items.filter((i): i is PrGroup => !("files" in i));
    expect(groups.map((g) => g.pr)).toEqual([1, 2, 3]);
    expect(groups[0]!.label).toBe("#1 PR 1");
    expect(groups.flatMap((g) => g.chunks).length).toBe(hunks.length);
  });

  it("keeps one entry per PR when a chunk spans PRs that touch the same file", async () => {
    // Related PRs: 3 builds on 2, and both change src/app.ts.
    const r = relatedRepo();
    roots.push(r.dir);
    const { paths, hunks } = await extractStack({ cwd: r.root, forge: r.forge, remote: "origin", start: 3, related: true });
    const run = await loadRun(paths);
    const plan = { ...run.plan!, strategies: [...run.plan!.strategies] };
    plan.strategies.push({
      id: "across-layers",
      chunks: [{ id: "all", title: "All of it", intent: "Every PR.", kind: "core", hunks: hunks.map((h) => h.id), dependsOn: [], reviewFocus: [], risk: "low" }],
    });
    await writeJson(paths.plan, plan);
    await setStrategy(paths, "across-layers");
    const after = await loadRun(paths);
    const all = chunks(runTree(after).items)[0]!;
    const app = all.files.filter((f) => f.file === "src/app.ts");
    expect(app.map((f) => f.pr)).toEqual([2, 3]);
    expect(app.map((f) => f.tag)).toEqual(["#2", "#3"]);

    // Each PR is diffed against what it targets: 2 against main, 3 against 2.
    const two = await fileSides(after, "across-layers", 0, "src/app.ts", 2);
    expect(two.left).toContain("line 5");
    expect(two.right).toContain("changed by b");
    const three = await fileSides(after, "across-layers", 0, "src/app.ts", 3);
    expect(three.left).toContain("changed by b");
    expect(three.right).toContain("changed by c");
  });

  it("tags no file in a chunk from one PR", async () => {
    const r = stackRepo();
    roots.push(r.dir);
    const { paths } = await extractStack({ cwd: r.root, forge: r.forge, remote: "origin", start: 3 });
    const cs = chunks(runTree(await loadRun(paths)).items);
    expect(cs.flatMap((c) => c.files.map((f) => f.tag))).toEqual(cs.flatMap((c) => c.files.map(() => undefined)));
  });
});

describe("nextSteps", () => {
  it("gives the CLI's next step, leaving out opening the review app", async () => {
    const root = makeRepo();
    roots.push(root);
    const { hunks, paths } = await extract({ cwd: root, base: "main" });
    expect(await nextSteps(paths)).toEqual([{ ask: `/spark-joy plan ${paths.name}` }]);
    await writeJson(paths.plan, planFor(hunks));
    expect(await nextSteps(paths)).toEqual([]);
    const state = emptyState();
    state.lineNotes.push({ id: "n", file: hunks[0]!.file, side: "new", line: 1, text: "Hm", at: "" });
    await writeJson(paths.state, state);
    expect((await nextSteps(paths)).map((s) => ("cmd" in s ? s.cmd : s.ask))).toEqual([`comments --post --run ${paths.name}`]);
  });
});

describe("stepAction", () => {
  it("runs commands through the configured CLI and copies lines for the agent", () => {
    expect(stepAction({ cmd: "split --run x", why: "dry run" }, "npx @dansyuqri/spark-joy")).toEqual({
      label: "Run: spark-joy split --run x",
      kind: "cmd",
      text: "npx @dansyuqri/spark-joy split --run x",
      why: "dry run",
    });
    expect(stepAction({ ask: "/spark-joy plan x" }, "spark-joy")).toEqual({ label: "Ask your agent: /spark-joy plan x", kind: "ask", text: "/spark-joy plan x" });
  });
});

