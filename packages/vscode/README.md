# spark-joy for VS Code

Review [spark-joy](https://github.com/Dansyuqri/spark-joy) runs inside VS Code: split plans, stacked PRs and chunked reviews, in VS Code's own diff editor.

- The **spark-joy** sidebar lists each run in the workspace, its chunks or PRs in the chosen order, and each one's files.
- Click a file for its diff, or **Open All Changes** on a chunk for every file at once. A chunk's diff shows its changes on top of the chunks before it.
- **Viewed** checkboxes write the same `review-state.json` the spark-joy app uses.
- **Switch Review Order** on a run picks between orders such as *Foundations first* and *By feature*.
- Each run shows what to do next, as `spark-joy status` says it. A command, such as `split --apply` or `comments --post`, has a **Run** button that runs it in a spark-joy terminal. A step that takes judgment, such as planning the run, has **Copy for Agent**, to paste into Claude Code or whichever agent you use.
- The sidebar follows `.spark-joy` as the CLI, your agent or the web app write to it, including the first run in a repo.

Set `sparkJoy.command` if the CLI isn't on your `PATH`, e.g. `npx @dansyuqri/spark-joy`.

It reads `.spark-joy/<run>/` at the repo root, so make a run first with your agent ("review this PR in chunks") or `spark-joy extract`.

## Build

```sh
npm install
npm run package   # dist/spark-joy.vsix
code --install-extension dist/spark-joy.vsix
```

The extension bundles the CLI's own run-reading code from `../../cli` and `../../shared`, so install the root package's dependencies first. Its tests live in `test/` and run with the root `npm test`.
