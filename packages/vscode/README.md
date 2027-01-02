# spark-joy for VS Code

Review [spark-joy](https://github.com/Dansyuqri/spark-joy) runs inside VS Code: split plans, stacked PRs and chunked reviews, in VS Code's own diff editor.

- The **spark-joy** sidebar lists each run in the workspace, its chunks or PRs in the chosen order, and each one's files.
- Click a file for its diff, or **Open All Changes** on a chunk for every file at once. A chunk's diff shows its changes on top of the chunks before it.
- **Viewed** checkboxes write the same `review-state.json` the spark-joy app uses.
- **Switch Review Order** on a run picks between orders such as *Foundations first* and *By feature*.

![The spark-joy sidebar, a file's diff, Viewed checkboxes and Open All Changes](https://raw.githubusercontent.com/Dansyuqri/spark-joy/main/assets/vscode.gif)

It reads `.spark-joy/<run>/` at the repo root, so make a run first with your agent ("review this PR in chunks") or `spark-joy extract`.

## Build from source

```sh
npm install
npm run package   # dist/spark-joy.vsix
code --install-extension dist/spark-joy.vsix
```

The extension bundles the CLI's own run-reading code from `../../cli` and `../../shared`, so install the root package's dependencies first. Its tests live in `test/` and run with the root `npm test`.

## Release

Push a tag named after the version in this folder's `package.json`, e.g. `vscode-v0.1.0`. The **Release VS Code extension** workflow checks the tag, tests and packages the extension, and publishes it to the Marketplace through Trusted Publishing, so no token is stored. Bump `version` in a PR first; the Marketplace refuses a version it already has.
