// What the extension shows, worked out from a run's files with the CLI's own
// code. Nothing here imports vscode, so it is tested like the CLI is.
import { join } from "node:path";
import {
  chunkNoteKey,
  groupedByPr,
  hunkStatus,
  prRef,
  prsOf,
  setReviewed,
  stackPr,
  strategyLabel,
  strategyView,
  unitName,
  type ChunkStatus,
} from "../../../shared/derive";
import type { Hunk, PrKey } from "../../../shared/schema";
import type { Issue } from "../../../shared/validate";
import { git } from "../../../cli/lib/git";
import { runStatus, type Step } from "../../../cli/lib/next";
import { listRuns, readState, runPaths, writeJson, type RunPaths } from "../../../cli/lib/runs";
import type { loadRun } from "../../../cli/lib/server";
import { applyHunks } from "../../../cli/lib/stack";

export type Run = Awaited<ReturnType<typeof loadRun>>;

export interface FileEntry {
  file: string;
  oldFile?: string;
  pr?: PrKey;
  // The PR it is from ("#12", "other/repo#4"), set when the chunk spans PRs.
  tag?: string;
  status: Hunk["status"];
  added: number;
  removed: number;
  // This file's hunks in the chunk; Viewed when every one is reviewed.
  hunks: Hunk[];
  viewed: boolean;
  binary: boolean;
}

export interface ChunkEntry {
  // Position in the order: chunks first, then skim. The diff of a chunk
  // starts from every hunk placed before it.
  order: number;
  id: string;
  title: string;
  label: string;
  description: string;
  tooltip: string;
  status: ChunkStatus;
  pr?: PrKey;
  url?: string;
  note?: string;
  files: FileEntry[];
}

export interface PrGroup {
  pr: PrKey;
  label: string;
  url?: string;
  chunks: ChunkEntry[];
}

export interface RunTree {
  title: string;
  description: string;
  hasPlan: boolean;
  issues: Issue[];
  strategyId?: string;
  strategies: { id: string; label: string }[];
  items: (ChunkEntry | PrGroup)[];
  reviewed: number;
  total: number;
}

// Runs under a repo root, newest first.
export async function findRuns(root: string): Promise<RunPaths[]> {
  return (await listRuns(root)).map((r) => runPaths(root, r.name));
}

function files(meta: Run["meta"], hs: readonly Hunk[], reviewed: ReadonlySet<string>): FileEntry[] {
  const byFile = new Map<string, FileEntry>();
  for (const h of hs) {
    const key = `${h.pr ?? ""}\0${h.file}`;
    let f = byFile.get(key);
    if (!f) {
      f = { file: h.file, ...(h.oldFile && { oldFile: h.oldFile }), ...(h.pr !== undefined && { pr: h.pr }), status: h.status, added: 0, removed: 0, hunks: [], viewed: false, binary: false };
      byFile.set(key, f);
    }
    f.added += h.added;
    f.removed += h.removed;
    f.hunks.push(h);
    if (h.flags.includes("binary")) f.binary = true;
  }
  const spans = prsOf(hs).length > 1;
  for (const f of byFile.values()) {
    f.viewed = f.hunks.every((h) => reviewed.has(h.hash));
    if (spans && f.pr !== undefined) f.tag = prRef(meta, f.pr);
  }
  return [...byFile.values()];
}

export function runTree(run: Run): RunTree {
  const { meta, hunks, plan, state } = run;
  const reviewed = new Set(state.reviewed);
  const done = hunks.filter((h) => reviewed.has(h.hash)).length;
  const base = {
    title: (plan?.title ?? meta.branch) || meta.run,
    description: `${done}/${hunks.length} hunks reviewed`,
    hasPlan: run.hasPlan,
    issues: run.issues,
    reviewed: done,
    total: hunks.length,
  };
  const view = plan && strategyView(plan, hunks, state.strategy);
  if (!plan || !view) return { ...base, strategies: [], items: [] };

  const unit = unitName(plan, meta);
  const entries: ChunkEntry[] = view.chunks.map((c) => {
    const pr = c.chunk.pr?.number;
    const risky = c.chunk.risk !== "low" ? `${c.chunk.risk === "med" ? "medium" : "high"} risk` : "";
    return {
      order: c.index,
      id: c.chunk.id,
      title: c.chunk.title,
      label: `${c.index + 1}. ${c.chunk.title}`,
      description: [pr !== undefined && plan.mode === "stack" ? prRef(meta, pr) : "", `${c.size} lines`, risky].filter(Boolean).join(" · "),
      tooltip: [`${unit} ${c.index + 1}: ${c.chunk.title}`, c.chunk.branch ? `Branch: ${c.chunk.branch}` : "", c.chunk.intent, ...c.chunk.reviewFocus.map((f) => `• ${f}`), c.chunk.riskReason ? `Risk: ${c.chunk.riskReason}` : ""].filter(Boolean).join("\n"),
      status: hunkStatus(c.hunks, reviewed),
      ...(pr !== undefined && { pr }),
      ...(c.chunk.pr && { url: c.chunk.pr.url }),
      ...(state.chunkNotes[chunkNoteKey(view.strategy.id, c.chunk.id)] && { note: state.chunkNotes[chunkNoteKey(view.strategy.id, c.chunk.id)] }),
      files: files(meta, c.hunks, reviewed),
    };
  });
  if (view.skim.length) {
    entries.push({
      order: view.chunks.length,
      id: "skim",
      title: "Skim",
      label: "Skim",
      description: "lockfiles, generated and mechanical changes",
      tooltip: "Changes to skim: lockfiles, generated files, renames and whitespace.",
      status: hunkStatus(view.skim, reviewed),
      files: files(meta, view.skim, reviewed),
    });
  }

  let items: (ChunkEntry | PrGroup)[] = entries;
  if (groupedByPr(plan, view.strategy)) {
    const groups = new Map<PrKey, PrGroup>();
    items = [];
    for (const e of entries) {
      if (e.pr === undefined) {
        items.push(e);
        continue;
      }
      let g = groups.get(e.pr);
      if (!g) {
        const p = stackPr(meta, e.pr);
        g = { pr: e.pr, label: `${prRef(meta, e.pr)} ${p?.title ?? ""}`.trim(), ...(p && { url: p.url }), chunks: [] };
        groups.set(e.pr, g);
        items.push(g);
      }
      g.chunks.push(e);
    }
  }

  return {
    ...base,
    strategyId: view.strategy.id,
    strategies: plan.strategies.map((s) => ({ id: s.id, label: strategyLabel(s) })),
    items,
  };
}

// The file before the diff: the merge-base, or for a stack the PR's own.
async function baseText(run: Run, path: string, pr: PrKey | undefined): Promise<string> {
  const { meta } = run;
  const rev = meta.source === "stack" ? stackPr(meta, pr)?.mergeBase : meta.mergeBase;
  if (!rev) return "";
  return git(meta.repoRoot, ["show", `${rev}:${path}`]).catch(() => "");
}

// Both sides of one file's diff in one chunk of an order: everything placed
// before the chunk on the left, plus the chunk's own changes on the right.
// Built by applying hunks to the base, the way `split` builds its branches.
export async function fileSides(
  run: Run,
  strategyId: string,
  order: number,
  file: string,
  pr: PrKey | undefined,
): Promise<{ left: string; right: string; leftName: string }> {
  const fileHunks = run.hunks.filter((h) => h.file === file && h.pr === pr);
  const first = fileHunks[0];
  const leftName = first?.oldFile ?? file;
  if (!first || fileHunks.some((h) => h.flags.includes("binary"))) {
    const text = first ? "Binary file: not shown.\n" : "";
    return { left: text, right: text, leftName };
  }
  const view = run.plan && strategyView(run.plan, run.hunks, strategyId);
  const at = new Map<string, number>();
  view?.chunks.forEach((c) => c.hunks.forEach((h) => at.set(h.id, c.index)));
  view?.skim.forEach((h) => at.set(h.id, view.chunks.length));
  // Hunks the plan didn't place count as already there.
  const pos = (h: Hunk) => at.get(h.id) ?? -1;

  const base = first.status === "added" ? "" : await baseText(run, leftName, pr);
  const textual = fileHunks.filter((h) => h.lines.length > 0);
  return {
    left: applyHunks(base, textual.filter((h) => pos(h) < order)),
    right: applyHunks(base, textual.filter((h) => pos(h) <= order)),
    leftName,
  };
}

// Viewed lives in the same reviewed set the web app writes, read fresh so a
// change made there in the meantime isn't lost.
export async function setViewed(paths: RunPaths, hunks: readonly Hunk[], on: boolean): Promise<void> {
  const state = setReviewed(await readState(paths), hunks, on);
  await writeJson(paths.state, { ...state, updatedAt: new Date().toISOString() });
}

export async function setStrategy(paths: RunPaths, strategy: string): Promise<void> {
  const state = await readState(paths);
  await writeJson(paths.state, { ...state, strategy, updatedAt: new Date().toISOString() });
}

// A run's directory back to its paths: <root>/.spark-joy/<name>.
export const pathsOf = (dir: string): RunPaths => runPaths(join(dir, "..", ".."), dir.split(/[\\/]/).pop()!);

// What to do next with a run, as `spark-joy status` says it. The sidebar is
// already the review, so a step that only opens the review app is left out.
export async function nextSteps(paths: RunPaths): Promise<Step[]> {
  return (await runStatus(paths)).next.filter((s) => !("cmd" in s && /^serve\b/.test(s.cmd)));
}

// How a step reads in the sidebar, and what its button runs or copies. A
// command runs in a terminal through the configured CLI; a line for the agent
// is copied, for the agent to do the judgment part.
export function stepAction(step: Step, cli: string): { label: string; kind: "cmd" | "ask"; text: string; why?: string } {
  const why = step.why ? { why: step.why } : {};
  if ("cmd" in step) return { label: `Run: spark-joy ${step.cmd}`, kind: "cmd", text: `${cli} ${step.cmd}`, ...why };
  return { label: `Ask your agent: ${step.ask}`, kind: "ask", text: step.ask, ...why };
}
