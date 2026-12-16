import type { Issue } from "../shared/validate";
import { staticFileKey } from "../shared/derive";
import { exportMarkdown } from "../shared/export";
import { ReviewState, type AutoLink, type Hunk, type Meta, type Plan, type PrKey, type Rubric, type RunSummary } from "../shared/schema";

export interface RunData {
  meta: Meta;
  hunks: Hunk[];
  plan?: Plan;
  issues: Issue[];
  hasPlan: boolean;
  links: AutoLink[];
  state: ReviewState;
  rubric?: Rubric;
}

// Where the review app gets its data and saves the review.
export interface DataSource {
  loadRun(): Promise<RunData>;
  saveState(state: ReviewState): Promise<ReviewState>;
  exportReview(): Promise<{ path: string; markdown: string }>;
  loadFile(path: string, pr?: PrKey): Promise<{ lines: string[] }>;
  loadRuns(): Promise<RunSummary[]>;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? res.statusText);
  return data as T;
}

// The API of `spark-joy serve`, at paths relative to the page.
export const serverSource: DataSource = {
  loadRun: () => call("GET", "api/run"),
  saveState: (state) => call("PUT", "api/state", state),
  exportReview: () => call("POST", "api/export"),
  loadFile: (path, pr) =>
    call("GET", `api/file?path=${encodeURIComponent(path)}${pr === undefined ? "" : `&pr=${encodeURIComponent(pr)}`}`),
  loadRuns: () => call("GET", "api/runs"),
};

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.statusText || res.status}`);
  return (await res.json()) as T;
}

// A page exported with `spark-joy export --static`: the run is baked into
// run.json and files.json next to the page, and the review is kept in the
// browser, per page path, since there is no server to save it to.
export function staticSource(storage: Storage, page: string): DataSource {
  // One review per export, whether it is opened at /x/ or /x/index.html.
  const key = `spark-joy:state:${page.replace(/\/index\.html$/, "/")}`;
  let run: Promise<RunData> | undefined;
  let files: Promise<Record<string, string[]>> | undefined;

  const saved = (): ReviewState | undefined => {
    try {
      const raw = storage.getItem(key);
      if (raw === null) return undefined;
      const parsed = ReviewState.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : undefined;
    } catch {
      return undefined;
    }
  };
  const loadRun = async () => {
    run ??= getJson<RunData>("run.json");
    const data = await run.catch((e) => {
      run = undefined;
      throw e;
    });
    return { ...data, state: saved() ?? data.state };
  };

  return {
    loadRun,
    saveState: async (state) => {
      const s = { ...state, updatedAt: new Date().toISOString() };
      storage.setItem(key, JSON.stringify(s));
      return s;
    },
    exportReview: async () => {
      const d = await loadRun();
      if (!d.plan) throw new Error("no valid plan to export");
      return {
        path: "Not saved: this is a static page, so copy the summary instead.",
        markdown: exportMarkdown(d.meta, d.hunks, d.plan, d.state),
      };
    },
    loadFile: async (path, pr) => {
      files ??= getJson<Record<string, string[]>>("files.json").catch((e) => {
        files = undefined;
        throw e;
      });
      const lines = (await files)[staticFileKey(path, pr)];
      if (!lines) throw new Error("no text for that file");
      return { lines };
    },
    loadRuns: async () => [],
  };
}

// Set in the index.html of a static export.
export const isStatic = (): boolean =>
  typeof document !== "undefined" && document.querySelector('meta[name="spark-joy-static"]') !== null;

const source: DataSource = isStatic() ? staticSource(localStorage, location.pathname) : serverSource;

export const loadRun = () => source.loadRun();
export const saveState = (state: ReviewState) => source.saveState(state);
export const exportReview = () => source.exportReview();
export const loadFile = (path: string, pr?: PrKey) => source.loadFile(path, pr);
export const loadRuns = () => source.loadRuns();
