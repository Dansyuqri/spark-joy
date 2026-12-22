import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cliForge } from "../cli/lib/forge";

// A fake gh/glab on PATH that records its arguments and stdin, then exits as told.
let dir: string;
let oldPath: string | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "sj-forge-"));
  oldPath = process.env.PATH;
  process.env.PATH = `${dir}${delimiter}${oldPath}`;
});
afterEach(() => {
  process.env.PATH = oldPath;
  rmSync(dir, { recursive: true, force: true });
});

function fakeCli(bin: string, { stderr = "", code = 0 } = {}) {
  writeFileSync(
    join(dir, bin),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\ncat > "${dir}/stdin"\nprintf '%s' '${stderr}' >&2\nexit ${code}\n`,
  );
  chmodSync(join(dir, bin), 0o755);
  return { args: () => readFileSync(join(dir, "args"), "utf8").trim().split("\n"), stdin: () => readFileSync(join(dir, "stdin"), "utf8") };
}

const gitlab = { forge: "gitlab", host: "gitlab.example.com", path: "group/app" } as const;
const note = { note: "nit", position: { position_type: "text", base_sha: "a", start_sha: "b", head_sha: "c", new_path: "x.ts", new_line: 3 } };

describe.skipIf(process.platform === "win32")("cliForge sends JSON bodies", () => {
  it("posts a GitLab draft note as application/json through --input", async () => {
    const glab = fakeCli("glab");
    await cliForge(gitlab).postDraftNote(4, note as never);
    const args = glab.args();
    expect(args).toContain("Content-Type: application/json");
    expect(args[args.indexOf("Content-Type: application/json") - 1]).toBe("--header");
    expect(args.slice(-3)).toEqual(["--input", "-", "projects/group%2Fapp/merge_requests/4/draft_notes"]);
    expect(JSON.parse(glab.stdin())).toEqual(note);
  });

  it("sets the JSON content type on GitHub writes too", async () => {
    const gh = fakeCli("gh");
    await cliForge({ forge: "github", host: "github.com", path: "o/r" }).setBody(2, "hello");
    expect(gh.args()).toContain("Content-Type: application/json");
  });

  it("does not blame auth for a request the forge rejected", async () => {
    fakeCli("glab", { stderr: "glab: 415 Unsupported Media Type (HTTP 415)", code: 1 });
    const err = await cliForge(gitlab).postDraftNote(4, note as never).catch((e: Error) => e);
    expect(String(err)).toMatch(/415/);
    expect(String(err)).not.toMatch(/auth login/);
  });

  it("points at the login when the forge says unauthorized", async () => {
    fakeCli("glab", { stderr: "glab: 401 Unauthorized (HTTP 401)", code: 1 });
    const err = await cliForge(gitlab).postDraftNote(4, note as never).catch((e: Error) => e);
    expect(String(err)).toMatch(/check `glab auth login`/);
  });
});
