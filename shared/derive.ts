import { IGNORABLE_FLAGS, type Chunk, type PrKey, type Feature, type Hunk, type LineNote, type Meta, type Plan, type ReviewState, type Strategy } from "./schema";

export type ChunkStatus = "done" | "partial" | "todo";

export const isIgnorable = (h: Hunk): boolean =>
  h.flags.some((f) => (IGNORABLE_FLAGS as readonly string[]).includes(f));

export const changedLines = (hs: readonly Hunk[]): number =>
  hs.reduce((n, h) => n + h.added + h.removed, 0);

// What the diff ends at.
export const headLabel = (meta: Meta): string =>
  meta.stack ? `${prRef(meta, meta.stack.prs.at(-1) ? prKey(meta.stack.forge, meta.stack.prs.at(-1)!) : 0)} ${meta.headSha.slice(0, 8)}` : meta.source === "staged" ? "index" : meta.working ? "working tree" : `HEAD ${meta.headSha.slice(0, 8)}`;

const branchSlug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "pr";

// Split mode: `<branch>-split/`, so the stack never collides with the branch it came from.
export const defaultPrefix = (branch: string) => (branch === "HEAD" ? "split" : `${branch}-split`);

export const branchName = (prefix: string, n: number, c: Chunk) => c.branch ?? `${prefix}/${n}-${branchSlug(c.title)}`;

const LABELS: Record<string, string> = {
  layers: "Foundations first",
  features: "By feature",
  split: "Stacked PRs",
  stack: "Whole PRs",
  "across-layers": "Foundations first across PRs",
  "across-features": "By feature across PRs",
};
export const strategyLabel = (s: Strategy): string => LABELS[s.id] ?? s.label ?? s.id;

// What a chunk is called: "MR" for a GitLab stack, "PR" for any other stack or
// a split, otherwise "chunk".
export const unitName = (plan: Plan, meta: Meta): string =>
  plan.mode === "review" ? "chunk" : meta.stack?.forge === "gitlab" ? "MR" : "PR";

type StackPr = NonNullable<Meta["stack"]>["prs"][number];

// A PR's key in a run: its number, or "other/repo#4" for a related PR in
// another repo ("host/other/repo#4" on another host, "!4" on GitLab).
export const prKey = (forge: "github" | "gitlab", p: { number: number; repo?: string; host?: string }): PrKey =>
  p.repo ? `${p.host ? `${p.host}/` : ""}${p.repo}${forge === "gitlab" ? "!" : "#"}${p.number}` : p.number;

// A PR key read back from a URL: a number, or another repo's "other/repo#4".
export const parsePrKey = (s: string | null): PrKey | undefined => (!s ? undefined : /^\d+$/.test(s) ? Number(s) : s);

// "#12" on GitHub, "!12" on GitLab; a PR in another repo is its key.
export const prRef = (meta: Meta, n: PrKey): string => (typeof n === "string" ? n : `${meta.stack?.forge === "gitlab" ? "!" : "#"}${n}`);

// The run's entry for a PR.
export const stackPr = (meta: Meta, n: PrKey | undefined): StackPr | undefined =>
  n === undefined ? undefined : meta.stack?.prs.find((p) => prKey(meta.stack!.forge, p) === n);

// Whether two PRs are in the same repo, so one's base can be the other's head.
export const sameRepoPr = (a: StackPr, b: StackPr) => a.repo === b.repo && a.host === b.host;

// Related PRs: the PR in the run that `p` builds on, if any.
export const parentPr = (meta: Meta, p: StackPr): StackPr | undefined =>
  meta.stack?.prs.find((x) => x !== p && x.head === p.base && sameRepoPr(x, p));

// Related PRs: what a PR is diffed against, e.g. "targets main" or "builds on #12".
export function prTarget(meta: Meta, n: PrKey | undefined): string | undefined {
  const p = meta.stack?.related ? stackPr(meta, n) : undefined;
  if (!p) return undefined;
  const parent = parentPr(meta, p);
  return parent ? `builds on ${prRef(meta, prKey(meta.stack!.forge, parent))}` : `targets ${p.base}`;
}

// Stack mode: the PR's own chunk, by PR key.
export const prChunk = (plan: Plan, n: PrKey | undefined): Chunk | undefined =>
  plan.mode === "stack" && n !== undefined ? plan.strategies[0]!.chunks.find((c) => c.pr?.number === n) : undefined;

// Stack mode: whether a strategy breaks the PRs into chunks, so its chunks are
// listed under the PR they come from.
export const groupedByPr = (plan: Plan, s: Strategy): boolean => plan.mode === "stack" && s.id !== "stack" && !ACROSS_PRS.includes(s.id);

// Stack mode: orders whose chunks may take hunks from several PRs, so a
// reviewer goes through the foundations, or one feature, of every PR at once.
// Meant for related PRs, which don't build on each other the way a stack does.
export const ACROSS_PRS: readonly string[] = ["across-layers", "across-features"];

// The repo a PR key is in: "" for the run's own, "other/repo" for another.
const prRepo = (k: PrKey | undefined) => (typeof k === "string" ? k.replace(/[#!]\d+$/, "") : "");

// A file as Across PRs follows it: its path, after its repo when that's another
// one ("other/repo:src/api.ts"), so files that share a path in two repos stay apart.
export const fileIn = (h: Hunk): string => (prRepo(h.pr) ? `${prRepo(h.pr)}:${h.file}` : h.file);

// The PRs a run of hunks comes from, in the order they first appear.
export const prsOf = (hs: readonly Hunk[]): PrKey[] => [...new Set(hs.flatMap((h) => (h.pr === undefined ? [] : [h.pr])))];

export const chunkNoteKey = (strategyId: string, chunkId: string): string => `${strategyId}/${chunkId}`;

// Each hunk's part of its chunk, numbered from 1, with what that part changes.
export function chunkParts(c: Chunk): Map<string, { n: number; what: string }> {
  return new Map((c.parts ?? []).flatMap((part, i) => part.hunks.map((id) => [id, { n: i + 1, what: part.what }] as const)));
}

export interface ChunkView {
  chunk: Chunk;
  index: number;
  hunks: Hunk[];
  size: number;
}

export interface StrategyView {
  strategy: Strategy;
  chunks: ChunkView[];
  // Explicit skim hunks plus ignorable hunks the plan left out.
  skim: Hunk[];
}

export function strategyView(plan: Plan, hunks: readonly Hunk[], strategyId: string | undefined): StrategyView | undefined {
  const strategy = plan.strategies.find((s) => s.id === strategyId) ?? plan.strategies[0];
  if (!strategy) return undefined;
  const byId = new Map(hunks.map((h) => [h.id, h]));
  const placed = new Set<string>();
  // Stack mode: chunks that break up a PR link to that PR, like the PR's own chunk.
  const chunks = strategy.chunks.map((c, index) => {
    const hs = c.hunks.map((id) => byId.get(id)).filter((h): h is Hunk => !!h);
    hs.forEach((h) => placed.add(h.id));
    const from = prsOf(hs);
    const pr = c.pr ?? (from.length === 1 ? prChunk(plan, from[0])?.pr : undefined);
    const chunk = pr && !c.pr ? { ...c, pr } : c;
    return { chunk, index, hunks: hs, size: changedLines(hs) };
  });
  const skimIds = new Set(plan.skim);
  const skim = hunks.filter((h) => !placed.has(h.id) && (skimIds.has(h.id) || isIgnorable(h)));
  return { strategy, chunks, skim };
}

// Stack mode: the one-chunk-per-PR view, which the Across PRs page always
// follows. Undefined for other modes.
export const stackView = (plan: Plan, hunks: readonly Hunk[]): StrategyView | undefined =>
  plan.mode === "stack" ? strategyView(plan, hunks, "stack") : undefined;

export function hunkStatus(hs: readonly Hunk[], reviewed: ReadonlySet<string>): ChunkStatus {
  if (hs.length === 0) return "done";
  const n = hs.filter((h) => reviewed.has(h.hash)).length;
  return n === hs.length ? "done" : n === 0 ? "todo" : "partial";
}

export function setReviewed(state: ReviewState, hs: readonly Hunk[], on: boolean): ReviewState {
  const set = new Set(state.reviewed);
  for (const h of hs) on ? set.add(h.hash) : set.delete(h.hash);
  return { ...state, reviewed: [...set] };
}

// Chunks (in the given strategy) that hold at least one hunk of the feature.
export function featureChunks(feature: Feature, view: StrategyView): ChunkView[] {
  const ids = new Set(feature.hunks);
  return view.chunks.filter((c) => c.chunk.hunks.some((id) => ids.has(id)));
}

export function featureHunks(feature: Feature, hunks: readonly Hunk[]): Hunk[] {
  const ids = new Set(feature.hunks);
  return hunks.filter((h) => ids.has(h.id));
}

export interface Progress {
  done: number;
  total: number;
  linesDone: number;
  linesTotal: number;
}

export function progress(view: StrategyView, reviewed: ReadonlySet<string>): Progress {
  let done = 0;
  let linesDone = 0;
  let linesTotal = 0;
  for (const c of view.chunks) {
    if (hunkStatus(c.hunks, reviewed) === "done") done++;
    linesTotal += c.size;
    linesDone += changedLines(c.hunks.filter((h) => reviewed.has(h.hash)));
  }
  return { done, total: view.chunks.length, linesDone, linesTotal };
}

// Old/new line numbers for every line of a hunk, for rendering gutters and
// anchoring line notes. "\" lines get neither.
export interface NumberedLine {
  text: string;
  kind: "context" | "add" | "del" | "meta";
  oldNo?: number;
  newNo?: number;
}

export function numberLines(h: Hunk): NumberedLine[] {
  let o = h.oldStart;
  let n = h.newStart;
  return h.lines.map((raw) => {
    const p = raw[0];
    const text = raw.slice(1).replace(/\r$/, "");
    if (p === "+") return { text, kind: "add", newNo: n++ };
    if (p === "-") return { text, kind: "del", oldNo: o++ };
    if (p === "\\") return { text: raw, kind: "meta" };
    return { text, kind: "context", oldNo: o++, newNo: n++ };
  });
}

// Line notes that fall inside any of the given hunks.
export function notesInHunks(hs: readonly Hunk[], notes: readonly LineNote[]): LineNote[] {
  return notes.filter((n) =>
    hs.some((h) => {
      if (h.file !== n.file || h.pr !== n.pr) return false;
      const [start, len] = n.side === "new" ? [h.newStart, h.newLines] : [h.oldStart, h.oldLines];
      return n.line >= start && n.line < start + len;
    }),
  );
}

// A file's diff laid out top to bottom: the hunks this view shows, hunks that
// belong elsewhere, and the unchanged lines between them (new-side numbers;
// `to` undefined means up to the end of the file).
export type FileSegment =
  | { kind: "hunk"; hunk: Hunk }
  | { kind: "foreign"; hunks: Hunk[] }
  | { kind: "gap"; from: number; to?: number; oldOffset: number };

export function fileSegments(fileHunks: readonly Hunk[], shown: ReadonlySet<string>): FileSegment[] {
  const textual = fileHunks.filter((h) => h.lines.length > 0);
  const own = fileHunks.filter((h) => shown.has(h.id));
  // Added and deleted files show whole; placeholders have no lines to place.
  const status = fileHunks[0]?.status;
  if (status === "added" || status === "deleted" || textual.length !== fileHunks.length)
    return own.map((hunk) => ({ kind: "hunk", hunk }));

  const out: FileSegment[] = [];
  let next = 1;
  let offset = 0;
  for (const h of [...textual].sort((a, b) => a.newStart - b.newStart)) {
    // An empty side's start points at the line before the change.
    const newStart = h.newLines === 0 ? h.newStart + 1 : h.newStart;
    const oldStart = h.oldLines === 0 ? h.oldStart + 1 : h.oldStart;
    if (newStart > next) out.push({ kind: "gap", from: next, to: newStart - 1, oldOffset: offset });
    const last = out.at(-1);
    if (shown.has(h.id)) out.push({ kind: "hunk", hunk: h });
    else if (last?.kind === "foreign") last.hunks.push(h);
    else out.push({ kind: "foreign", hunks: [h] });
    next = newStart + h.newLines;
    offset = oldStart + h.oldLines - next;
  }
  out.push({ kind: "gap", from: next, oldOffset: offset });
  return out;
}

// One file across every chunk of a view, in order, plus skim when it has any of
// the file's hunks. Chunks that don't touch the file get an empty step, so the
// reader sees where it stays the same.
export interface FileStep {
  at: number | "skim";
  chunk?: Chunk;
  hunks: Hunk[];
}

// In a stack, `prs` is the one-chunk-per-PR view: there is one step per PR,
// whichever order the reader picked, and `at` is the first chunk of the
// reader's order that holds the PR's changes to the file (or else any of it).
export function fileSteps(view: StrategyView, file: string, prs?: StrategyView): FileStep[] {
  const own = (hs: readonly Hunk[]) => hs.filter((h) => fileIn(h) === file).sort((a, b) => a.newStart - b.newStart);
  if (prs) {
    // Only PRs in the file's own repo can change it.
    const repo = prRepo([...prs.chunks.flatMap((c) => c.hunks), ...prs.skim].find((h) => fileIn(h) === file)?.pr);
    return prs.chunks.filter((p) => prRepo(p.chunk.pr?.number) === repo).map((p) => {
      const hunks = own(p.hunks);
      const ids = new Set((hunks.length ? hunks : p.hunks).map((h) => h.id));
      const c = view.chunks.find((c) => c.hunks.some((h) => ids.has(h.id)));
      return { at: c?.index ?? p.index, chunk: p.chunk, hunks };
    });
  }
  const steps: FileStep[] = view.chunks.map((c) => ({ at: c.index, chunk: c.chunk, hunks: own(c.hunks) }));
  const skim = own(view.skim);
  if (skim.length) steps.push({ at: "skim", hunks: skim });
  return steps;
}

// Files the view touches, in the order they first appear.
export function viewFiles(view: StrategyView): string[] {
  return [...new Set([...view.chunks.flatMap((c) => c.hunks), ...view.skim].map(fileIn))];
}

// The key of a file's text in a static export's files.json: its path, or
// "<pr>\0<path>" when the run has PRs, since each PR has its own version.
export const staticFileKey = (path: string, pr?: PrKey): string => (pr === undefined ? path : `${pr}\0${path}`);
