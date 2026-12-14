import type { Issue } from "../shared/validate";
import type { AutoLink, Hunk, Meta, Plan, PrKey, ReviewState, Rubric, RunSummary } from "../shared/schema";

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

const source: DataSource = serverSource;

export const loadRun = () => source.loadRun();
export const saveState = (state: ReviewState) => source.saveState(state);
export const exportReview = () => source.exportReview();
export const loadFile = (path: string, pr?: PrKey) => source.loadFile(path, pr);
export const loadRuns = () => source.loadRuns();
