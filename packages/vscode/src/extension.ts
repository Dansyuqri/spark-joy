import { basename, dirname, join } from "node:path";
import * as vscode from "vscode";
import { repoRoot } from "../../../cli/lib/git";
import type { RunPaths } from "../../../cli/lib/runs";
import { loadRun } from "../../../cli/lib/server";
import type { PrKey } from "../../../shared/schema";
import { fileSides, findRuns, nextSteps, pathsOf, runTree, setStrategy, setViewed, stepAction, type ChunkEntry, type FileEntry, type PrGroup, type Run, type RunTree } from "./model";

const SCHEME = "spark-joy";

type Node =
  | { kind: "run"; paths: RunPaths; run: Run; tree: RunTree }
  | { kind: "group"; paths: RunPaths; tree: RunTree; group: PrGroup }
  | { kind: "chunk"; paths: RunPaths; tree: RunTree; chunk: ChunkEntry }
  | { kind: "file"; paths: RunPaths; tree: RunTree; chunk: ChunkEntry; file: FileEntry }
  | { kind: "next"; paths: RunPaths; root: string; action: ReturnType<typeof stepAction> }
  | { kind: "info"; label: string; icon: string; tooltip?: string };

// The CLI as the user set it, e.g. "npx @dansyuqri/spark-joy".
const cli = () => vscode.workspace.getConfiguration("sparkJoy").get<string>("command")?.trim() || "spark-joy";

// One terminal per repo, reused, so each command's output and its next: line
// stay in view.
function terminal(root: string): vscode.Terminal {
  const name = `spark-joy: ${basename(root)}`;
  const open = vscode.window.terminals.find((t) => t.name === name && t.exitStatus === undefined);
  return open ?? vscode.window.createTerminal({ name, cwd: root });
}

// What a diff side shows, carried in its URI so VS Code can ask for it again.
interface Side {
  dir: string;
  strategy: string;
  order: number;
  file: string;
  pr?: PrKey;
  side: "left" | "right";
}

function sideUri(s: Side, path: string): vscode.Uri {
  // The repo path, so the editor picks the language and both sides of an
  // unrenamed file share a name.
  return vscode.Uri.from({ scheme: SCHEME, path: `/${path}`, query: JSON.stringify(s) });
}

const statusIcon: Record<ChunkEntry["status"], vscode.ThemeIcon> = {
  done: new vscode.ThemeIcon("pass-filled", new vscode.ThemeColor("testing.iconPassed")),
  partial: new vscode.ThemeIcon("circle-large-filled", new vscode.ThemeColor("charts.yellow")),
  todo: new vscode.ThemeIcon("circle-large-outline"),
};

// The file in the workspace, when the diff is of this repo; runs live in
// <repo>/.spark-joy/<run>. Another repo's PR has no file here.
function workspaceUri(paths: RunPaths, file: FileEntry): vscode.Uri | undefined {
  if (typeof file.pr === "string") return undefined;
  return vscode.Uri.file(join(dirname(dirname(paths.dir)), file.file));
}

const check = (on: boolean) => (on ? vscode.TreeItemCheckboxState.Checked : vscode.TreeItemCheckboxState.Unchecked);

class Reviews implements vscode.TreeDataProvider<Node>, vscode.TextDocumentContentProvider {
  private changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private docChanged = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.docChanged.event;
  private runs = new Map<string, Promise<Run>>();

  refresh() {
    this.runs.clear();
    this.steps.clear();
    this.changed.fire(undefined);
    for (const doc of vscode.workspace.textDocuments) if (doc.uri.scheme === SCHEME) this.docChanged.fire(doc.uri);
  }

  private steps = new Map<string, Promise<Node[]>>();

  next(paths: RunPaths, root: string): Promise<Node[]> {
    let n = this.steps.get(paths.dir);
    if (!n) {
      n = nextSteps(paths).then(
        (steps) => steps.map((s): Node => ({ kind: "next", paths, root, action: stepAction(s, cli()) })),
        () => [],
      );
      this.steps.set(paths.dir, n);
    }
    return n;
  }

  run(paths: RunPaths): Promise<Run> {
    let r = this.runs.get(paths.dir);
    if (!r) {
      r = loadRun(paths);
      r.catch(() => this.runs.delete(paths.dir));
      this.runs.set(paths.dir, r);
    }
    return r;
  }

  async getChildren(node?: Node): Promise<Node[]> {
    if (!node) {
      const roots = new Set<string>();
      for (const f of vscode.workspace.workspaceFolders ?? []) roots.add(await repoRoot(f.uri.fsPath).catch(() => f.uri.fsPath));
      const out: Node[] = [];
      for (const root of roots) {
        for (const paths of await findRuns(root)) {
          try {
            const run = await this.run(paths);
            out.push({ kind: "run", paths, run, tree: runTree(run) });
          } catch (e) {
            out.push({ kind: "info", label: `${paths.name}: can't read this run`, icon: "error", tooltip: (e as Error).message });
          }
        }
      }
      return out;
    }
    const { kind } = node;
    if (kind === "run") {
      const { paths, tree, run } = node;
      const info: Node[] = await this.next(paths, run.meta.repoRoot);
      for (const i of tree.issues.filter((i) => i.level === "error"))
        info.push({ kind: "info", label: `${i.where}: ${i.message}`, icon: "error", tooltip: "Run `spark-joy validate` for details." });
      return [
        ...info,
        ...tree.items.map((item): Node => ("files" in item ? { kind: "chunk", paths, tree, chunk: item } : { kind: "group", paths, tree, group: item })),
      ];
    }
    if (kind === "group") return node.group.chunks.map((chunk) => ({ kind: "chunk", paths: node.paths, tree: node.tree, chunk }));
    if (kind === "chunk") return node.chunk.files.map((file) => ({ kind: "file", paths: node.paths, tree: node.tree, chunk: node.chunk, file }));
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const E = vscode.TreeItemCollapsibleState;
    switch (node.kind) {
      case "info": {
        const item = new vscode.TreeItem(node.label, E.None);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.tooltip = node.tooltip;
        return item;
      }
      case "next": {
        const { action } = node;
        const item = new vscode.TreeItem(action.label, E.None);
        item.iconPath = new vscode.ThemeIcon(action.kind === "cmd" ? "play" : "sparkle", new vscode.ThemeColor("charts.blue"));
        item.description = action.why;
        item.tooltip =
          action.kind === "cmd"
            ? `Runs \`${action.text}\` in the spark-joy terminal`
            : "Copies this for your agent: paste it into Claude Code, or whichever agent you use";
        item.command = { command: action.kind === "cmd" ? "sparkJoy.runStep" : "sparkJoy.copyStep", title: action.label, arguments: [node] };
        item.contextValue = `next.${action.kind}`;
        item.id = `${node.paths.dir}\0next\0${action.text}`;
        return item;
      }
      case "run": {
        const { tree, paths, run } = node;
        const item = new vscode.TreeItem(tree.title, E.Expanded);
        const order = tree.strategies.find((s) => s.id === tree.strategyId)?.label;
        item.description = [order, tree.description].filter(Boolean).join(" · ");
        item.tooltip = new vscode.MarkdownString(
          [`**${tree.title}**`, run.plan?.overview ?? "", `Run \`${paths.name}\` in ${basename(run.meta.repoRoot)}`].filter(Boolean).join("\n\n"),
        );
        item.iconPath = new vscode.ThemeIcon("git-pull-request");
        item.contextValue = tree.strategies.length > 1 ? "run.orders" : "run";
        item.id = paths.dir;
        return item;
      }
      case "group": {
        const item = new vscode.TreeItem(node.group.label, E.Expanded);
        item.iconPath = new vscode.ThemeIcon("git-pull-request");
        item.contextValue = node.group.url ? "group.url" : "group";
        item.id = `${node.paths.dir}\0${node.tree.strategyId}\0pr\0${node.group.pr}`;
        return item;
      }
      case "chunk": {
        const { chunk } = node;
        const item = new vscode.TreeItem(chunk.label, E.Collapsed);
        item.description = chunk.description;
        item.tooltip = new vscode.MarkdownString(chunk.tooltip.replace(/\n/g, "\n\n") + (chunk.note ? `\n\n---\n\n*Note:* ${chunk.note}` : ""));
        item.iconPath = statusIcon[chunk.status];
        item.checkboxState = { state: check(chunk.status === "done"), tooltip: "Mark every file in this chunk viewed" };
        item.contextValue = chunk.url ? "chunk.url" : "chunk";
        item.id = `${node.paths.dir}\0${node.tree.strategyId}\0${chunk.id}`;
        return item;
      }
      case "file": {
        const { file, chunk, paths } = node;
        const item = new vscode.TreeItem(basename(file.file), E.None);
        const dir = dirname(file.file);
        item.description = [file.tag ?? "", dir === "." ? "" : dir, file.binary ? "binary" : `+${file.added} −${file.removed}`].filter(Boolean).join("  ");
        item.resourceUri = workspaceUri(paths, file) ?? this.diff(node)[1];
        item.tooltip = `${file.oldFile ? `${file.oldFile} → ` : ""}${file.file} (${file.status})`;
        item.checkboxState = { state: check(file.viewed), tooltip: "Viewed" };
        item.command = { command: "sparkJoy.openFile", title: "Open diff", arguments: [node] };
        item.contextValue = "file";
        item.id = `${paths.dir}\0${node.tree.strategyId}\0${chunk.id}\0${file.pr ?? ""}\0${file.file}`;
        return item;
      }
    }
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const s = JSON.parse(uri.query) as Side;
    const sides = await fileSides(await this.run(pathsOf(s.dir)), s.strategy, s.order, s.file, s.pr);
    return sides[s.side];
  }

  // Both sides of a file in a chunk, and the tab's title.
  diff(node: Extract<Node, { kind: "file" }>): [vscode.Uri, vscode.Uri, string] {
    const { file, chunk, paths, tree } = node;
    const base = { dir: paths.dir, strategy: tree.strategyId ?? "", order: chunk.order, file: file.file, ...(file.pr !== undefined && { pr: file.pr }) };
    return [
      sideUri({ ...base, side: "left" }, file.oldFile ?? file.file),
      sideUri({ ...base, side: "right" }, file.file),
      `${basename(file.file)} (${chunk.title})`,
    ];
  }
}

export function activate(context: vscode.ExtensionContext) {
  const reviews = new Reviews();
  const view = vscode.window.createTreeView("sparkJoy.reviews", { treeDataProvider: reviews, showCollapseAll: true, manageCheckboxStateManually: true });

  // Runs are rewritten by the CLI, the agent and the web app; follow them.
  let timer: NodeJS.Timeout | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => reviews.refresh(), 150);
  };
  const watcher = vscode.workspace.createFileSystemWatcher("**/.spark-joy/**/*.{json,md}");
  watcher.onDidChange(soon);
  watcher.onDidCreate(soon);
  watcher.onDidDelete(soon);

  const files = (node: Node): Extract<Node, { kind: "file" }>[] =>
    node.kind === "chunk" ? node.chunk.files.map((file) => ({ kind: "file", paths: node.paths, tree: node.tree, chunk: node.chunk, file })) : node.kind === "file" ? [node] : [];

  context.subscriptions.push(
    view,
    watcher,
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, reviews),
    vscode.workspace.onDidChangeWorkspaceFolders(() => reviews.refresh()),
    view.onDidChangeCheckboxState(async (e) => {
      for (const [node, state] of e.items) {
        const hunks = files(node).flatMap((f) => f.file.hunks);
        if (hunks.length && "paths" in node) await setViewed(node.paths, hunks, state === vscode.TreeItemCheckboxState.Checked);
      }
      reviews.refresh();
    }),
    vscode.commands.registerCommand("sparkJoy.refresh", () => reviews.refresh()),
    vscode.commands.registerCommand("sparkJoy.openFile", (node: Extract<Node, { kind: "file" }>) => {
      const [left, right, title] = reviews.diff(node);
      return vscode.commands.executeCommand("vscode.diff", left, right, title, { preview: true });
    }),
    // Every file of the chunk in one scrolling diff, like a PR's Files tab.
    vscode.commands.registerCommand("sparkJoy.openChunk", (node: Node) => {
      if (node.kind !== "chunk") return;
      // Name each entry by its file in the workspace, so its header reads
      // like the repo path and opens the file. A path two PRs share, or a
      // file from another repo, keeps its own right-hand URI instead.
      const all = files(node);
      const shared = new Set(all.map((f) => f.file.file).filter((p, i, ps) => ps.indexOf(p) !== i));
      const resources = all.map((f) => {
        const [left, right] = reviews.diff(f);
        return [(!shared.has(f.file.file) && workspaceUri(f.paths, f.file)) || right, left, right];
      });
      return vscode.commands.executeCommand("vscode.changes", node.chunk.label, resources);
    }),
    vscode.commands.registerCommand("sparkJoy.switchOrder", async (node: Node) => {
      if (node.kind !== "run") return;
      const pick = await vscode.window.showQuickPick(
        node.tree.strategies.map((s) => ({ label: s.label, description: s.id === node.tree.strategyId ? "current" : "", id: s.id })),
        { title: "Review order", placeHolder: "Progress carries over between orders" },
      );
      if (!pick || pick.id === node.tree.strategyId) return;
      await setStrategy(node.paths, pick.id);
      reviews.refresh();
    }),
    vscode.commands.registerCommand("sparkJoy.runStep", (node: Node) => {
      if (node.kind !== "next" || node.action.kind !== "cmd") return;
      const t = terminal(node.root);
      t.show();
      t.sendText(node.action.text);
    }),
    vscode.commands.registerCommand("sparkJoy.copyStep", async (node: Node) => {
      if (node.kind !== "next") return;
      await vscode.env.clipboard.writeText(node.action.text);
      vscode.window.showInformationMessage(`Copied "${node.action.text}". Paste it to your agent.`);
    }),
    vscode.commands.registerCommand("sparkJoy.openPr", (node: Node) => {
      const url = node.kind === "chunk" ? node.chunk.url : node.kind === "group" ? node.group.url : undefined;
      if (url) return vscode.env.openExternal(vscode.Uri.parse(url));
    }),
  );
}

export function deactivate() {}
