import { Fragment, useEffect, useMemo } from "react";
import {
  chunkNoteKey,
  chunkParts,
  groupedByPr,
  prChunk,
  prRef,
  prTarget,
  hunkStatus,
  notesInHunks,
  setReviewed,
  strategyLabel,
  unitName,
  type StrategyView,
} from "../../shared/derive";
import { fileLinks, mergeLinks, symbolTargets } from "../../shared/graph";
import type { Hunk, LineNote, Plan, ReviewState } from "../../shared/schema";
import type { RunData } from "../api";
import { routeHref, type Update } from "../App";
import { newId } from "../id";
import { DiffView } from "./DiffView";
import { Kind, PrHeading, PrLink, PrLinks, Risk, StatusIcon, Text, plural } from "./bits";

interface Props {
  data: RunData;
  plan: Plan;
  view: StrategyView;
  state: ReviewState;
  update: Update;
  at: number | "skim";
  // File, or hunk within it, to scroll to when opened from the map or a link.
  file?: string;
  hunk?: string;
}

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const go = (at: number | "skim") => {
  location.hash = routeHref({ page: "review", chunk: at });
  window.scrollTo(0, 0);
};

export function ReviewPage({ data, plan, view, state, update, at, file, hunk }: Props) {
  useEffect(() => {
    const el = (hunk && document.getElementById(`hunk-${hunk}`)) || (file && document.getElementById(`file-${file}`));
    if (!el) return;
    // A viewed file starts collapsed; open it so the target can be seen.
    const details = el.closest("details");
    if (details && !details.open) details.open = true;
    el.scrollIntoView({ block: hunk ? "center" : "start" });
  }, [file, hunk, at]);

  const reviewed = new Set(state.reviewed);
  const count = view.chunks.length;
  const hasSkim = view.skim.length > 0;
  const index = at === "skim" ? (hasSkim ? "skim" : Math.max(0, count - 1)) : Math.min(at, Math.max(0, count - 1));
  const current = index === "skim" ? undefined : view.chunks[index];
  const hunks: Hunk[] = index === "skim" ? view.skim : (current?.hunks ?? []);
  const status = hunkStatus(hunks, reviewed);
  const links = useMemo(() => mergeLinks(data.links, plan.links), [data.links, plan.links]);
  const related = useMemo(() => fileLinks(hunks, view, links), [hunks, view, links]);
  const symbols = useMemo(() => symbolTargets(hunks, view, links), [hunks, view, links]);
  const parts = useMemo(() => (current ? chunkParts(current.chunk) : undefined), [current]);
  const noteKey = current ? chunkNoteKey(view.strategy.id, current.chunk.id) : `${view.strategy.id}/skim`;

  const prev = index === "skim" ? count - 1 : index > 0 ? index - 1 : undefined;
  const next = index === "skim" ? undefined : index < count - 1 ? index + 1 : hasSkim ? "skim" : undefined;

  const toggle = () => update((s) => setReviewed(s, hunks, status !== "done"));
  const markAndNext = () => {
    update((s) => setReviewed(s, hunks, true));
    if (next !== undefined) go(next);
    else location.hash = "#/summary";
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("textarea, input, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === "j" || e.key === "ArrowRight") && next !== undefined) go(next);
      else if ((e.key === "k" || e.key === "ArrowLeft") && prev !== undefined && prev >= 0) go(prev);
      else if (e.key === "x") toggle();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const lineNotes = notesInHunks(hunks, state.lineNotes);
  const chunkOf = new Map(view.chunks.flatMap((c) => c.chunk.hunks.map((id) => [id, c.index] as const)));
  const addNote = (n: Omit<LineNote, "id" | "at">) =>
    update((s) => ({
      ...s,
      // In a stack, a line number only means something within its PR, which the anchor carries.
      lineNotes: [...s.lineNotes, { ...n, id: newId(), at: new Date().toISOString() }],
    }));
  const editNote = (id: string, text: string) =>
    update((s) => ({
      ...s,
      lineNotes: text.trim()
        ? s.lineNotes.map((n) => (n.id === id ? { ...n, text } : n))
        : s.lineNotes.filter((n) => n.id !== id),
    }));
  const deleteNote = (id: string) => update((s) => ({ ...s, lineNotes: s.lineNotes.filter((n) => n.id !== id) }));

  // Stack mode, when the PRs are broken into chunks: the PR this chunk is from.
  const grouped = groupedByPr(plan, view.strategy);
  const prOf = (i: number) => (grouped ? view.chunks[i]?.chunk.pr?.number : undefined);
  const pr = current ? prChunk(plan, prOf(index as number)) : undefined;
  // Related PRs: what this one is diffed against.
  const target = prTarget(data.meta, current?.chunk.pr?.number);

  const fileNames = new Set(hunks.map((h) => h.file));
  const files = fileNames.size;
  const viewedFiles = [...fileNames].filter((f) => hunks.every((h) => h.file !== f || reviewed.has(h.hash))).length;

  return (
    <div className="review">
      <aside className="sidebar">
        <div className="muted small">{strategyLabel(view.strategy)}</div>
        <ol>
          {view.chunks.map((c, i) => (
            <Fragment key={c.chunk.id}>
              {prOf(i) !== undefined && prOf(i) !== prOf(i - 1) && <PrHeading meta={data.meta} chunk={prChunk(plan, prOf(i))!} />}
              <li className={i === index ? "on" : ""}>
                <a href={routeHref({ page: "review", chunk: i })}>
                  <StatusIcon status={hunkStatus(c.hunks, reviewed)} />
                  <span className="n">{i + 1}</span>
                  <span className="title">{c.chunk.title}</span>
                  <Risk risk={c.chunk.risk} reason={c.chunk.riskReason} compact />
                  <span className="size">{c.size}</span>
                </a>
              </li>
            </Fragment>
          ))}
          {hasSkim && (
            <li className={index === "skim" ? "on skim" : "skim"}>
              <a href={routeHref({ page: "review", chunk: "skim" })}>
                <StatusIcon status={hunkStatus(view.skim, reviewed)} />
                <span className="n">~</span>
                <span className="title">Skim</span>
                <span className="size">{view.skim.length}</span>
              </a>
            </li>
          )}
        </ol>
        <p className="keys muted small">
          <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>x</kbd> done · click line # to note
        </p>
      </aside>

      <main className="page chunk">
        <header className="chunk-head">
          <h1>
            <StatusIcon status={status} /> {current ? current.chunk.title : "Skim"}
            {current && (current.chunk.pr ? <PrLink meta={data.meta} chunk={current.chunk} /> : <PrLinks meta={data.meta} plan={plan} hunks={current.hunks} />)}
            {current && <Risk risk={current.chunk.risk} reason={current.chunk.riskReason} />}
            {current && <Kind kind={current.chunk.kind} />}
          </h1>
          {current?.chunk.riskReason && current.chunk.risk !== "low" && (
            <p className={`risk-reason risk-reason-${current.chunk.risk}`}>
              <Text>{current.chunk.riskReason}</Text>
            </p>
          )}
          <div className="muted small">
            {current ? `${index === "skim" ? "" : (index as number) + 1}/${count} · ${current.size} lines · ` : ""}
            {plural(files, "file")}
            {status === "partial" && ` · ${viewedFiles}/${files} viewed`}
            {target && ` · ${target}`}
          </div>
          {current && plan.mode === "stack" && view.strategy.id === "stack" ? (
            // The PR's own description, which can run long.
            <details className="description" open={current.chunk.intent.length <= 400}>
              <summary>Description</summary>
              <p className="intent">
                <Text>{current.chunk.intent}</Text>
              </p>
            </details>
          ) : (
            current && (
              <p className="intent">
                <Text>{current.chunk.intent}</Text>
              </p>
            )
          )}
          {current?.chunk.why && (
            <p className="why">
              <span className="label">Why</span> <Text>{current.chunk.why}</Text>
            </p>
          )}
          {current && (current.chunk.parts?.length ?? 0) > 0 && (
            // What each part of the chunk changes; each links to its first hunk.
            <ol className="parts">
              {current.chunk.parts!.map((part, n) => {
                const first = hunks.find((h) => part.hunks.includes(h.id));
                const files = [...new Set(hunks.filter((h) => part.hunks.includes(h.id)).map((h) => baseName(h.file)))];
                return (
                  <li key={n}>
                    <a href={first ? routeHref({ page: "review", chunk: index as number, file: first.file, hunk: first.id }) : undefined}>
                      <span className="part-n">{n + 1}</span> <Text>{part.what}</Text>
                    </a>
                    <span className="muted small"> {files.join(", ")}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {pr && (
            // The PR this chunk is from, and its own description.
            <details className="description">
              <summary>
                {unitName(plan, data.meta)} {prRef(data.meta, pr.pr!.number)}: {pr.title}
              </summary>
              <p className="intent">
                <Text>{pr.intent}</Text>
              </p>
            </details>
          )}
          {current && current.chunk.reviewFocus.length > 0 && (
            <ul className="focus">
              {current.chunk.reviewFocus.map((q) => (
                <li key={q}>
                  <Text>{q}</Text>
                </li>
              ))}
            </ul>
          )}
        </header>

        <DiffView
          key={`${view.strategy.id}-${index}`}
          hunks={hunks}
          allHunks={data.hunks}
          chunkOf={chunkOf}
          related={related}
          symbols={symbols}
          notes={lineNotes}
          onAdd={addNote}
          onEdit={editNote}
          onDelete={deleteNote}
          reviewed={reviewed}
          onViewed={(hs, on) => update((s) => setReviewed(s, hs, on))}
          collapsed={index === "skim"}
          unit={unitName(plan, data.meta)}
          prLabel={data.meta.stack ? (n) => prRef(data.meta, n) : undefined}
          parts={parts}
        />

        <footer className="chunk-foot">
          <textarea
            id="chunk-note"
            aria-label="Chunk note"
            rows={1}
            value={state.chunkNotes[noteKey] ?? ""}
            placeholder="Note…"
            onChange={(e) => {
              const text = e.target.value;
              update((s) => ({ ...s, chunkNotes: { ...s.chunkNotes, [noteKey]: text } }));
            }}
          />
          <button
            aria-label="Previous"
            disabled={prev === undefined || prev < 0}
            onClick={() => prev !== undefined && go(prev)}
          >
            ←
          </button>
          <button onClick={toggle} aria-pressed={status === "done"}>
            {status === "done" ? "Undo" : "Done"}
          </button>
          <button className="primary" onClick={markAndNext}>
            {next === undefined ? "Done ✓" : "Done →"}
          </button>
        </footer>
      </main>
    </div>
  );
}
