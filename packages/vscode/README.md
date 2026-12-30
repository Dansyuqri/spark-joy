# spark-joy for VS Code

Review [spark-joy](https://github.com/Dansyuqri/spark-joy) runs inside VS Code: split plans, stacked PRs and chunked reviews, in VS Code's own diff editor.

- The **spark-joy** sidebar lists each run in the workspace, its chunks or PRs in the chosen order, and each one's files.
- Click a file for its diff, or **Open All Changes** on a chunk for every file at once. A chunk's diff shows its changes on top of the chunks before it.
- **Viewed** checkboxes write the same `review-state.json` the spark-joy app uses.
- **Switch Review Order** on a run picks between orders such as *Foundations first* and *By feature*.

It reads `.spark-joy/<run>/` at the repo root, so make a run first with your agent ("review this PR in chunks") or `spark-joy extract`.

## Build

```sh
npm install
npm run package   # dist/spark-joy.vsix
code --install-extension dist/spark-joy.vsix
```

The extension bundles the CLI's own run-reading code from `../../cli` and `../../shared`, so install the root package's dependencies first. Its tests live in `test/` and run with the root `npm test`.
