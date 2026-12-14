import { afterEach, describe, expect, it, vi } from "vitest";
import { exportReview, loadFile, loadRun, loadRuns, saveState } from "../src/api";
import type { ReviewState } from "../shared/schema";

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
