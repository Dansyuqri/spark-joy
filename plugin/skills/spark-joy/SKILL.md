---
name: spark-joy
description: Break a large PR/MR into small, ordered chunks and open a local app where a human reviews them one at a time; or load an existing stack of PRs/MRs, or a PR and every PR it relates to, for review in one view, one PR per chunk; or link related PRs; or split the user's own staged, uncommitted or branch changes into small stacked PRs; or post the reviewer's own notes to the PR or MR as a pending GitHub review or GitLab draft notes. Use when the user wants help reviewing a big PR, MR or branch, or a stack of PRs or MRs, wants to review related PRs together or link PRs, asks to chunk or split a diff for review, asks to split their changes into smaller PRs, asks to post their review notes as PR comments, or types /spark-joy.
---

# spark-joy

You group a diff into reviewable chunks; the `spark-joy` CLI does the rest. Two modes, plus one follow-up:
- **Review** (default): someone else's PR, read in chunks. Steps 1–5.
- **Split**: the user's own changes become stacked PRs. Steps 1–3, then [Split mode](#split-mode).
- **Stack**: existing stacked PRs or MRs on GitHub or GitLab, one chunk per PR. [Stacked PRs](#stacked-prs).
- **Related**: a PR and every PR it relates to, stacked or not, one chunk per PR. [Related PRs](#related-prs).
- **Post notes**: the reviewer's own notes go to the PR or MR as a pending review. [Step 7](#7-post-the-reviewers-notes-only-when-asked).

The reader is a tired human. **Every word you write is load on them. Be terse.**

Run `spark-joy` inside the repo under review. If it isn't on PATH, ask the user to run `npm install -g @dansyuqri/spark-joy`; don't try other packages. Never edit the code under review.

## You drive; the CLI does the work

You run every step yourself. Every `spark-joy` command ends with a `next:` line (sometimes an `or:` line too). Follow it:
- `next: spark-joy …`: run it. If your sandbox blocks it (no network or `gh`/`glab` login, a server that keeps running, writes to `.git`), stop and give the user that exact line to run in their terminal, plus what to ask you after, if the CLI will need you again. Don't work around a block.
- `next: ask your agent "…"`: that's your own next job. Carry on.

The user may also start in the terminal and come to you with one of these, printed by the CLI:
- `/spark-joy plan <run>`: the run is already extracted. Skip `extract`; do steps 2–5 with `--run <run>` on every command.
- `/spark-joy break up <run>`: a loaded stack has big PRs, or a related run's PRs need grouping. See [Break up big PRs](#stacked-prs), or [Related PRs](#related-prs) for a `pr-<n>-related` run.

`spark-joy status [--run <run>]` says where any run stands and prints its `next:` line.

## 1. Extract

```
spark-joy extract [base]    # base: the PR's target; omit to use origin's default. --working for uncommitted
spark-joy outline
```

Every hunk gets an id (`h001`; pieces of a split hunk are `h012.1`). Hunks flagged `lockfile`, `generated`, `binary`, `whitespace-only`, `rename` or `mode` may be left out; they go to skim automatically. If the diff is empty, say so and stop.

## 2. Read

```
spark-joy context          # the PR's description and the docs the diff changes; --pr <n> if it can't find this branch's PR
spark-joy show h001..h015 | show h007 h012 | show --file src/api.ts
```

Start with `context`: the author's description and any docs in the PR (design notes, ADRs, READMEs) say why the change exists. Read the docs it lists. If it can't reach the forge, carry on from the docs and the code. Then read the hunks in batches, never the whole diff at once. Open surrounding source files when you need context.

## 3. Agree risk with the user

Risk is subjective, so agree what counts as risky before labelling anything.

```
spark-joy rubric
```

- If it prints a rubric that covers what this PR touches, use it.
- Otherwise propose one: at most 2 lines per level, naming areas this repo and PR actually touch. Show it to the user and **wait for them to confirm or edit it**; never assume. Then write `.spark-joy.md` at the repo root and tell the user to commit it, so their team shares it:

```md
# spark-joy
## Risk
- high: auth and permissions, payments, DB migrations
- med: shared utilities, checkout flow
```

## 4. Write `.spark-joy/<run>/plan.json`

```json
{
  "title": "Team invitations",
  "overview": "Email invites to teams; expire after 7 days.",
  "strategies": [
    { "id": "layers", "chunks": [
      { "id": "schema", "title": "Invitations table", "intent": "Pending invites; everything reads this.",
        "why": "Invites must outlive the email; the description asks for 7-day expiry.",
        "hunks": ["h004", "h005"],
        "parts": [{ "hunks": ["h004"], "what": "Table with unique (team_id, email)" },
                  { "hunks": ["h005"], "what": "Nightly job drops expired invites" }],
        "risk": "med", "riskReason": "New table on hot query path",
        "reviewFocus": ["Unique (team_id, email) blocks re-invites?"] }
    ]},
    { "id": "features", "chunks": [] }
  ],
  "features": [{ "title": "Invite by email", "description": "Admins invite by email; 7-day expiry.", "hunks": ["h004", "h007"] }],
  "skim": ["h020"]
}
```

**Word limits** (`validate` fails over them):

| field | max words |
|---|---|
| title, chunk title | 5 |
| overview | 15 |
| intent | 10 |
| why | 15 |
| part what | 10 |
| reviewFocus | 2 items × 8 |
| feature title / description | 4 / 8 |
| link label | 3 |
| riskReason | 8 |

**Style:** every word costs the reviewer. Write like a commit subject; fragments are fine.
- Say what it does or what to watch. Never restate the code.
- Never contrast with what it doesn't do: ~~"Reads hunks by count, not prefix"~~ → "Reads hunks by line count".
- No openers or filler: ~~"This chunk introduces various…"~~.
- Cut every word that doesn't change the meaning.
- `title` names the area. `intent` says what the change achieves. Both are required, even when it feels obvious.
- `why` says why the chunk exists: the problem or goal it serves, taken from the PR description or its docs. Give every `core` chunk one. When the author gives no reason, infer it from the code and keep it plain.
- `parts` say which hunks of the chunk do what: group the hunks by what they change and name each group in `what`, e.g. "Parses the --pr flag", "Tests the offline fallback". Give a chunk parts when its hunks do more than one thing; each hunk in at most one part.
- `reviewFocus` is a question naming what could break, e.g. ~~"Quoted paths"~~ → "Quoted paths with spaces parsed right?". Omit it when nothing is risky.

`validate` rejects contrasts (", not", "rather than", "instead of"), openers and filler words.

**Two strategies, both required.** Each places every non-mechanical hunk exactly once, in a chunk or in `skim`.
- `layers`: dependency order: types/schema → logic → wiring → callers/UI → leftover tests → docs.
- `features`: one chunk per capability, end to end, with shared plumbing first.

**Chunks**
- Size: 100–300 changed lines, never over 400. One idea per chunk.
- A hunk goes with the code it belongs to; pieces of a split hunk may go to different chunks.
- Tests go with the code they cover, unless they're large.
- `dependsOn` may only name earlier chunks.
- `risk`: `high` or `med` only when a rubric item applies; `low` (the default) otherwise. Every `high` or `med` chunk needs a `riskReason` naming what it touches and the rubric item, e.g. "Changes session token refresh (auth)".
- `kind`: `core` (the default), `test` or `mechanical`.

**skim** is only for mechanical churn: moves, formatting, import order, version bumps. **Never logic.**

**features** list what the PR does, as a user or caller would see it. Every non-mechanical hunk belongs to at least one feature.

### Links

The app's **Map** draws chunks and, zoomed in, the files of a chunk with arrows for which hunk uses what. The CLI finds those links from imports and names:

```
spark-joy links
```

Add `"links"` to the plan only for the arrows a reviewer must understand, labelled in at most 3 words:

```json
"links": [{ "from": "h012", "to": "h004", "label": "persists via" }]
```

`from` uses `to`. Unlabelled links still show. Add a link the CLI missed only when it's real.

## 5. Validate

```
spark-joy validate
```

Fix every error and re-run until it says `plan ok`. Fix the warnings too.

## 6. Serve

Run `spark-joy serve` in the background. Reply with the URL and one line: what the PR does and the chunk count. Nothing more. If you can't run it, reply with the command and the same line.

## 7. Post the reviewer's notes (only when asked)

When the user asks to turn their review into PR or MR comments, post **their notes, word for word**. Never add your own findings, never reword, summarise or "improve" a note, and never comment on anything they didn't. If they want more said, they write it in the app.

```
spark-joy comments --post    # --pr <n> if it can't find this branch's PR; --forge gitlab on a self-hosted GitLab
```

It turns the notes saved in the app into a **pending** GitHub review or GitLab draft notes, which only the user sees until they submit: line notes inline on their line, chunk notes and notes outside the diff in the review body. It checks every PR is still at the commit that was reviewed and posts nothing if one moved; then ask the user to re-extract and check their notes still sit on the right lines. On a stack it posts each PR's notes to that PR. If it says there are no notes, tell the user and stop.

If your sandbox can't reach the forge, give the user `spark-joy comments --post` to run. Never post the notes another way, and never submit, publish or approve the review. Reply with what it printed: each PR/MR link and its comment count, and that it stays pending until they submit it.

On other hosts, offer `spark-joy export` for the user to paste.

## Split mode

Use it when the user wants their own changes cut into smaller PRs. Extract what they named:

```
spark-joy extract --staged        # staged only
spark-joy extract --uncommitted   # staged + unstaged
spark-joy extract [base]          # the whole branch
```

Read the hunks as in step 2 and agree risk as in step 3, then write the plan with `"mode": "split"` and one strategy, `split`:

```json
{
  "mode": "split",
  "title": "Team invitations",
  "strategies": [{ "id": "split", "chunks": [
    { "id": "schema", "title": "Invitations table", "intent": "Store pending invites.", "hunks": ["h004", "h005", "h020"] },
    { "id": "api", "title": "Invite endpoint", "intent": "Admins invite by email.", "hunks": ["h007"], "dependsOn": ["schema"] }
  ]}]
}
```

- Each chunk is one PR, stacked in order: PR 2 is built on PR 1.
- Every hunk goes in a PR, lockfiles included: put each with the change that needs it. There is no skim.
- Each PR must build and pass tests on top of the earlier ones. Never split a function from its callers' update.
- Same word limits and chunk sizes. The title and intent become the commit message and PR text; `why` and `parts`, when given, go in the PR text too.
- Branches default to `<branch>-split/<n>-<title>`; set `"branch"` on a chunk to override.

Then:

1. `spark-joy validate` until `plan ok`.
2. `spark-joy serve` in the background, so the user can preview the PRs.
3. `spark-joy split`: a dry run that checks the PRs add up to exactly the original changes.
4. If the repo has a fast test command: `spark-joy split --check "<install && test>"`. Each PR runs in a fresh worktree, so include the install step. Fix the plan if a PR fails.
5. Ask the user, then run `spark-joy split --apply` (or give it to them if your sandbox can't write to `.git`). It creates local branches only and leaves the working tree alone. Reply with the branch list and the path to `prs.md`. Never push.

`split --apply` signs the commits when the user's git config has `commit.gpgsign` on. If it says it couldn't sign them, your sandbox can't reach their key: give the user the same command to run in their terminal. Never turn signing off to get past it.

## Stacked PRs

Use it when the user wants to review PRs or MRs that are already stacked (each one's base is the branch of the one below). It needs `gh` or `glab`, logged in.

```
spark-joy stack <n or URL>          # any PR in the stack; spark-joy finds the rest
spark-joy stack --prs 12,13,14      # exactly these, bottom first
```

It fetches each PR's head, diffs it against the PR below it, and writes the plan itself: the `stack` strategy, one chunk per PR, titled and described by the PR. Pass on any `warn` lines (a fork in the stack, a merged PR). If your sandbox can't reach the forge, give the user the command; its `next:` line tells them to come back with `/spark-joy break up <run>` when a PR is big. You may add `risk`, `riskReason` and `reviewFocus` to its chunks after agreeing risk as in step 3.

**Break up big PRs.** If `stack` or `status` says to (a PR is over 300 changed lines), or the user asks, add `layers` and `features` strategies after `stack`, as in step 4, plus `features`. Read with `outline` and `show` (`--run <run>`). Rules on top of step 4:
- Each chunk holds hunks of one PR only: each PR is diffed against the one below, so line numbers differ between PRs.
- Chunks go PR by PR, bottom first; a PR's chunks stay together. A PR of 300 lines or less is one chunk.
- No `skim`: put mechanical hunks in a `mechanical` chunk of their PR.
- Leave the `stack` strategy as written. Features may span PRs.
- Take each chunk's `why` from its PR's description (`spark-joy context --run <run>` prints them all), and give it `parts` as in step 4.

Validate, then `spark-joy serve --run <run>` in the background as in step 6. Re-importing keeps your additions while the PRs are unchanged; if it warns they changed, plan `layers` and `features` again. To post the reviewer's notes, see [step 7](#7-post-the-reviewers-notes-only-when-asked).

## Related PRs

Use it when the user wants to review PRs or MRs that belong together but aren't one stack: they may each target `main`, or a mix. It needs `gh` or `glab`, logged in.

```
spark-joy related <n or URL>        # this PR and every one it relates to
spark-joy related --prs 12,15,20    # exactly these
spark-joy link 12 15 20             # add "Relates to #15, #20" to #12's description
spark-joy link 12 acme/web#7        # PRs in other repos on the same forge work anywhere a PR does
```

`related` follows "Relates to #12" (or "Related:", a PR URL, `!12` on GitLab) lines in descriptions, both ways and onward, and loads every PR it reaches into one run, `pr-<n>-related`. Each PR is diffed against what it targets: its base branch, or the PR in the run whose branch it's based on. PRs in other repos on the same forge (`acme/web#7`, `group/api!3`, a PR URL) are loaded too, named by repo, and their files read `acme/web:path` in Across PRs; treat each repo's files as separate even when paths match. Pass on `warn` lines (a link that couldn't be loaded or is on another forge; a PR with no links). The plan is written, and notes post to their own PR, as in [Stacked PRs](#stacked-prs).

**Group across PRs.** When `related` or `status` says to (more than one PR), or the user asks, read every PR with `outline` and `show` (`--run <run>`) and add two strategies after `stack`, as in step 4, plus `features`:
- `across-layers`: the foundations of every PR first (schemas, shared types, APIs), then what builds on them, wherever they are.
- `across-features`: one capability end to end, gathering its hunks from every PR it touches.
- A chunk may take hunks from several PRs; the app shows each PR's part of a file separately, tagged with its PR. Each PR has its own line numbers, so never treat two PRs' hunks of a file as one change. When one PR builds on another in the run, put the lower PR's hunks of a file first.
- No `skim`: put mechanical hunks in a `mechanical` chunk. Leave the `stack` strategy as written.

Don't add the per-PR `layers` and `features` orders to a related run.

`link` edits the first PR's description on the forge, so run it only when the user asks to link PRs. If it says they're already linked, nothing changed.

## After new commits

Re-run `extract`, rewrite the plan from the new `outline`, and validate. The reviewer's progress carries over for unchanged hunks.
