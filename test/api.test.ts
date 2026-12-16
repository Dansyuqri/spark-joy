import { afterEach, describe, expect, it, vi } from "vitest";
import { exportReview, loadFile, loadRun, loadRuns, saveState, staticSource } from "../src/api";
import type { ReviewState } from "../shared/schema";
import { rmSync } from "node:fs";
import { extract } from "../cli/lib/extract";
import { writeJson } from "../cli/lib/runs";
import { loadRun as loadServerRun } from "../cli/lib/server";
import { exportMarkdown } from "../shared/export";
import { makeRepo, planFor } from "./fixture";

// Characterization tests: the requests the review app makes to `serve`.
interface Call {
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
}

function mockFetch(status: number, data: unknown, statusText = "") {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: String(init.method),
      headers: init.headers as Record<string, string> | undefined,
      body: init.body as string | undefined,
    });
    return new Response(JSON.stringify(data), { status, statusText });
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("review app API calls", () => {
  it("loads the run with a relative GET", async () => {
    const calls = mockFetch(200, { hasPlan: false });
    expect(await loadRun()).toEqual({ hasPlan: false });
    expect(calls).toEqual([{ url: "api/run", method: "GET", headers: undefined, body: undefined }]);
  });

  it("loads a file's text, with the PR when given", async () => {
    const calls = mockFetch(200, { lines: ["a"] });
    expect(await loadFile("src/a b.ts")).toEqual({ lines: ["a"] });
    await loadFile("x.ts", "other/repo#4");
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "api/file?path=src%2Fa%20b.ts"],
      ["GET", "api/file?path=x.ts&pr=other%2Frepo%234"],
    ]);
  });

  it("saves review state with a JSON PUT", async () => {
    const state = { reviewed: ["h1"] } as unknown as ReviewState;
    const calls = mockFetch(200, state);
    expect(await saveState(state)).toEqual(state);
    expect(calls).toEqual([
      { url: "api/state", method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(state) },
    ]);
  });

  it("exports the review with a POST", async () => {
    const calls = mockFetch(200, { path: "/r/review.md", markdown: "# Review" });
    expect(await exportReview()).toEqual({ path: "/r/review.md", markdown: "# Review" });
    expect(calls).toEqual([{ url: "api/export", method: "POST", headers: undefined, body: undefined }]);
  });

  it("lists the runs being served", async () => {
    const calls = mockFetch(200, []);
    expect(await loadRuns()).toEqual([]);
    expect(calls.map((c) => [c.method, c.url])).toEqual([["GET", "api/runs"]]);
  });

  it("throws the server's error, or the status text without one", async () => {
    mockFetch(409, { error: "no valid plan to export" });
    await expect(exportReview()).rejects.toThrow("no valid plan to export");
    mockFetch(500, {}, "Internal Server Error");
    await expect(loadRun()).rejects.toThrow("Internal Server Error");
  });
});

describe("staticSource", () => {
  // An in-memory stand-in for localStorage.
  function memoryStorage(init: Record<string, string> = {}): Storage {
    const m = new Map(Object.entries(init));
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
      clear: () => m.clear(),
      key: (i) => [...m.keys()][i] ?? null,
      get length() {
        return m.size;
      },
    };
  }

  const baked = { reviewed: ["baked"], chunkNotes: {}, lineNotes: [] };
  function mockStatic(run: unknown, files: unknown = {}) {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(url === "run.json" ? run : files));
    });
    return urls;
  }

  it("loads run.json, preferring state saved for this page over the baked state", async () => {
    mockStatic({ hasPlan: false, state: baked });
    const storage = memoryStorage();
    const a = staticSource(storage, "/group/a/");
    expect((await a.loadRun()).state).toEqual(baked);
    await a.saveState({ ...baked, reviewed: ["mine"] });
    expect((await a.loadRun()).state.reviewed).toEqual(["mine"]);
    // The same export opened at its index.html shares that review.
    expect((await staticSource(storage, "/group/a/index.html").loadRun()).state.reviewed).toEqual(["mine"]);
    // Another page path keeps its own review.
    expect((await staticSource(storage, "/group/b/").loadRun()).state).toEqual(baked);
  });

  it("ignores saved state it can't parse", async () => {
    mockStatic({ hasPlan: false, state: baked });
    for (const bad of ["{not json", JSON.stringify({ reviewed: "nope" })]) {
      const s = staticSource(memoryStorage({ "spark-joy:state:/p/": bad }), "/p/");
      expect((await s.loadRun()).state).toEqual(baked);
    }
  });

  it("reads files.json once, by path or by PR and path", async () => {
    const urls = mockStatic({}, { "a.ts": ["one"], "2\0b.ts": ["two"] });
    const s = staticSource(memoryStorage(), "/p/");
    expect(urls).toEqual([]);
    expect(await s.loadFile("a.ts")).toEqual({ lines: ["one"] });
    expect(await s.loadFile("b.ts", 2)).toEqual({ lines: ["two"] });
    await expect(s.loadFile("b.ts")).rejects.toThrow("no text for that file");
    expect(urls).toEqual(["files.json"]);
    expect(await s.loadRuns()).toEqual([]);
  });

  it("builds the summary in the browser from the saved state, and refuses without a plan", async () => {
    const root = makeRepo();
    try {
      const { hunks, paths } = await extract({ cwd: root, base: "main" });
      await writeJson(paths.plan, planFor(hunks));
      const run = await loadServerRun(paths);
      mockStatic(run);
      const s = staticSource(memoryStorage(), "/p/");
      await s.saveState({ ...run.state, chunkNotes: { "layers/core": "Looks fine." } });
      const { markdown } = await s.exportReview();
      expect(markdown).toContain("Looks fine.");
      expect(markdown).toBe(exportMarkdown(run.meta, run.hunks, run.plan!, (await s.loadRun()).state));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    mockStatic({ hasPlan: false, state: baked });
    await expect(staticSource(memoryStorage(), "/p/").exportReview()).rejects.toThrow("no valid plan to export");
  });
});
