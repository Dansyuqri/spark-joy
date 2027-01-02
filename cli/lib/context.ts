import { join } from "node:path";
import { z } from "zod";
import { fileIn, prRef } from "../../shared/derive";
import type { Hunk, Meta } from "../../shared/schema";
import { readJson, readPlanRaw, writeJson, type RunPaths } from "./runs";

// What the author wrote about the change: each PR's description, and the docs
// the diff changes. The agent reads it to say why each chunk exists.
const PrText = z.object({ name: z.string(), title: z.string(), url: z.string(), body: z.string() });
export type PrText = z.infer<typeof PrText>;

export interface RunContext {
  prs: PrText[];
  docs: { file: string; hunks: string[] }[];
  warnings: string[];
}

// The last description fetched for a branch run, so planning works offline.
export const contextPath = (p: RunPaths) => join(p.dir, "context.json");

// A stack or related run already holds each PR's description: `stack` writes
// it as the intent of that PR's chunk.
async function stackPrs(p: RunPaths, meta: Meta): Promise<PrText[]> {
  const raw = (await readPlanRaw(p)) as { strategies?: { id?: string; chunks?: { pr?: { number: number | string; url: string }; title?: string; intent?: string }[] }[] } | undefined;
  const chunks = raw?.strategies?.find((s) => s.id === "stack")?.chunks ?? [];
  const unit = meta.stack?.forge === "gitlab" ? "MR" : "PR";
  return chunks.flatMap((c) =>
    c.pr ? [{ name: `${unit} ${prRef(meta, c.pr.number)}`, title: c.title ?? "", url: c.pr.url, body: c.intent === "No description." ? "" : (c.intent ?? "") }] : [],
  );
}

export async function runContext(p: RunPaths, meta: Meta, hunks: readonly Hunk[], find?: () => Promise<PrText>): Promise<RunContext> {
  const warnings: string[] = [];
  let prs: PrText[] = [];
  if (meta.source === "stack") prs = await stackPrs(p, meta);
  else if ((meta.source === "pr" || meta.source === undefined) && find) {
    try {
      const pr = await find();
      await writeJson(contextPath(p), pr);
      prs = [pr];
    } catch (e) {
      const cached = await readJson(contextPath(p)).then((x) => PrText.parse(x), () => undefined);
      warnings.push(`couldn't read the PR's description (${(e as Error).message})${cached ? "; showing the one saved earlier" : ""}`);
      if (cached) prs = [cached];
    }
  }
  const docs = new Map<string, string[]>();
  for (const h of hunks) if (h.flags.includes("docs")) docs.set(fileIn(h), [...(docs.get(fileIn(h)) ?? []), h.id]);
  return { prs, docs: [...docs].map(([file, ids]) => ({ file, hunks: ids })), warnings };
}

export function formatContext(c: RunContext): string {
  const out: string[] = [];
  for (const w of c.warnings) out.push(`warn  ${w}`);
  for (const pr of c.prs) out.push(`${pr.name}  ${pr.title}  ${pr.url}`, "", pr.body.trim() || "(no description)", "");
  if (c.docs.length) {
    out.push("docs this diff changes (read them with `spark-joy show <ids>`):");
    for (const d of c.docs) out.push(`  ${d.file}  ${d.hunks.join(" ")}`);
  } else out.push("no docs in this diff");
  return out.join("\n");
}
