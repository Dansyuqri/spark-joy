import { rmSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../cli/index";
import { extract, extractStack } from "../cli/lib/extract";
import type { Forge, ForgePR } from "../cli/lib/forge";
import { makeRepo, sh, stackRepo } from "./fixture";

const cleanup: string[] = [];
afterEach(() => {
  for (const d of cleanup.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.restoreAllMocks();
});

// What `main` printed, all lines joined.
async function printed(run: () => Promise<number>): Promise<string> {
  const out: string[] = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
  expect(await run()).toBe(0);
  vi.restoreAllMocks();
  return out.join("\n");
}

const pr = (number: number, head: string, body: string): ForgePR => ({
  number,
  title: `PR ${number}`,
  body,
  url: `https://github.com/o/r/pull/${number}`,
  base: "main",
  head,
  headSha: "",
  state: "open",
  fork: false,
});

function forgeWith(prs: ForgePR[] | Error): Forge {
  const list = async () => {
    if (prs instanceof Error) throw prs;
    return prs;
  };
  return {
    remote: { forge: "github", host: "github.com", path: "o/r" },
    get: async (n) => (await list()).find((p) => p.number === n)!,
    listOpen: list,
    postReview: async () => {},
    postDraftNote: async () => {},
    setBody: async () => {},
  };
}

describe("spark-joy context", () => {
  it("prints the branch's PR description and the docs the diff changes, and keeps it for offline use", async () => {
    const root = makeRepo();
    cleanup.push(root);
    sh(root, "remote", "add", "origin", "https://github.com/o/r.git");
    await extract({ cwd: root, base: "main" });
    const online = { forge: () => forgeWith([pr(3, "other", "Not this one."), pr(7, "feature", "Speeds up f3 so the\ndashboard loads fast.")]) };
    const out = await printed(() => main(["context"], root, online));
    expect(out).toContain("PR #7  PR 7  https://github.com/o/r/pull/7\n\nSpeeds up f3 so the\ndashboard loads fast.");
    expect(out).toMatch(/docs this diff changes.*\n {2}docs\/guide\.md {2}h\d+/);

    const pinned = await printed(() => main(["context", "--pr", "3"], root, online));
    expect(pinned).toContain("Not this one.");

    const offline = await printed(() => main(["context"], root, { forge: () => forgeWith(new Error("gh is not installed")) }));
    expect(offline).toContain("warn  couldn't read the PR's description (gh is not installed); showing the one saved earlier");
    expect(offline).toContain("Not this one.");
  });

  it("asks for --pr when the branch has no open PR", async () => {
    const root = makeRepo();
    cleanup.push(root);
    sh(root, "remote", "add", "origin", "https://github.com/o/r.git");
    await extract({ cwd: root, base: "main" });
    const out = await printed(() => main(["context"], root, { forge: () => forgeWith([]) }));
    expect(out).toContain("warn  couldn't read the PR's description (no open PR for feature; pass --pr)");
  });

  it("reads each PR's description from a stack run without the forge", async () => {
    const { dir, root, forge } = stackRepo();
    cleanup.push(dir);
    const r = await extractStack({ cwd: root, forge, remote: "origin", start: 1 });
    const out = await printed(() => main(["context", "--run", r.paths.name], root, { forge: () => forgeWith(new Error("offline")) }));
    expect(out).toContain("PR #1  PR 1  https://github.com/o/r/pull/1\n\nFirst part.");
    expect(out).toContain("PR #2  PR 2  https://github.com/o/r/pull/2\n\n(no description)");
    expect(out).toContain("docs this diff changes");
    expect(out).not.toContain("warn");
  });
});
