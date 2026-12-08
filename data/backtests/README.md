# Backtest data

Everything under `/backtests/` on runsudo.dev is generated from the files in this folder by
`scripts/build-backtests.mjs`. There is no backend and nothing to edit by hand in the
generated pages.

## Files

- `index.json`: the repos (`slug`, `name`, `description`, `languages`, optional `status`), which
  runs each has, and the chart `events`. A run entry is only `{ "id": "<run-id>" }`, plus
  `"unlisted": true` for a run shared by link only. Everything else about a run is in its run.json.
- `<repo>/<run-id>/run.json`: the whole run. The folder is named after the run's `id`
  (e.g. `pydantic/run-20260930-144322/`), never after the date. Written by the outreach
  publisher (`bdo-judge-outreach/scripts/export.py` in the command center) straight from the
  harness's ticket records; nothing else reads those records.

### run.json

```jsonc
{
  "id": "run-20261205-175416",          // the harness run id; must match the folder and index.json
  "date": "2026-12-05",                 // YYYY-MM-DD, display only (see Addressing rules)
  "judge": "panel",                     // "panel" (four judges) or "single"
  "selection": "issues the team closed in the last 90 days",  // or null: how the issues were picked
  "notes": "",                          // free text, shown in the chart's tooltip
  "footnote": "",
  "source_runs": ["run-20261205-023147", "run-20261205-175416"],  // harness runs merged into this one
  "tickets": [
    {
      "number": 1208,
      "title": "Canceling a context with multiple child contexts can be non deterministic",
      "verdict": "better",              // better | par | tie | worse | error
      "error": null,                    // error only: one plain line on what went wrong
      "issue_url": "https://github.com/temporalio/sdk-go/issues/1208",
      "pr": 2608,                       // the merged fix's PR number, or null
      "pr_url": "https://github.com/temporalio/sdk-go/pull/2608",  // its PR (or commit), or null
      "reason": "…",                    // or null: the one-line reason the repo page shows
      "judge": {                        // null when the ticket was not judged
        "agent_is": "B",                // which label Sudo's patch had for the published reasoning
        "reasoning": "…",               // the published reasoning, verbatim
        "votes": [                      // every seat, or null when the seat votes were not kept
          { "seat": 1, "vote": "ours", "patch_a": "theirs", "reasoning": "…" }
        ],
        "tests": [                      // the judge tests, or null
          { "name": "…", "file": "…", "scenario": "…", "base": "FAIL-ASSERT", "ours": "PASS", "theirs": "FAIL-ASSERT" }
        ]
      },
      "tests": {                        // the repo's own tests on Sudo's patch; null if never reached
        "ran": true, "passed": 1865, "skipped": 12, "total": 1890, "new_failures": 0
      },                                // or { "ran": false, "why": "…" } when no related tests exist
      "solve_s": 565,                   // the agent's wall-clock seconds, or null
      "patches": { "ours": "diff --git …", "merged": "diff --git …" },
      "source_run": "run-20261205-175416"
    }
  ]
}
```

`reason` is a plain-language summary of why the judges preferred one patch, written from that
ticket's `judge.reasoning` and claiming nothing the reasoning doesn't. The repo page shows it
under every issue the run lost (ties sit behind an expansion), and shows the wins that have one
(up to six) as examples, with every other win behind a "Show all" expansion. A ticket without one
gets none; the verbatim reasoning is always in the side panel.

`tests.ran` is false when every file the patch changed is outside the folders any test suite
covers (e.g. a mobile-app fix in a repo whose suite is the server's). That is neither a pass
nor a failure: the side panel says "No related tests ran" with `why`, and the repo page counts
those issues next to the new test failures.

## The run page

`/backtests/<repo>/<run-id>/` is a grid with one tile per ticket, coloured by who the judges
preferred (`scripts/run-grid.mjs`). A tile opens a side panel with the votes, stats, both patches
(fetched from `patches/<ticket>.json`) and the judge tests. Tickets have no pages of their own: a
ticket's link is the run page plus `#<ticket>` (e.g. `/backtests/pydantic/run-20261027-165153/#7713`),
which opens its side panel and highlights its tile. The hash follows the panel as it opens, steps
and closes, so the address bar can always be copied.

## The repo page

`/backtests/<repo>/` is a short brief on the repo's latest listed run (`scripts/brief.mjs`):
headline and one square per issue, three numbers, how the test works, the issues it didn't win
and some it did with their one-line reasons, then a table of every listed run (date,
better · par · worse, % better), each linking to its run page. Unlisted runs are not shown. A run's optional `"selection"` says how its issues
were picked: on a listed run it completes "These 30: …" (e.g. "a random sample of closed
issues"); on an unlisted run it is a whole phrase (e.g. "10 issues fixed by one maintainer,
picked to share the results with them rather than at random"). Leave it out when it isn't known.

## Adding a run

1. Write `data/backtests/<repo>/<run-id>/run.json` (the outreach publisher does this).
2. Add `{ "id": "<run-id>" }` to that repo's `runs` in `index.json` (with `"unlisted": true` for
   a run shared by link only, e.g. a hand-picked set of one engineer's tickets for outreach: its
   run page is built at the usual URL with `noindex`, but it is left out of the repo's run list,
   the repo's latest run, the chart and the overview, because it is not a random sample. A repo
   whose only runs are unlisted is not listed at all).
3. If it is a major date, add an event to `events` in `index.json`. It shows as a dashed line
   with its label on the chart. `kind` (`product` or `measurement`) is kept in the data but not shown.
4. Run `node scripts/build-backtests.mjs` from the repo root.
5. Commit the data and the generated `backtests/` folder, then push. GitHub Pages redeploys.

## Addressing rules

- Runs are addressed by `id`, not by date. URLs are `/backtests/<repo>/<run-id>/` (a ticket is
  `/backtests/<repo>/<run-id>/#<ticket>`), so a repo can have any number of runs on one day.
- `id` must be unique within a repo and contain only letters, digits, `.`, `_` and `-`.
  The build fails if an `id` is missing or repeated.
- `date` is display only. It sets where the run sits on the chart's x-axis and the date shown
  on its pages. When the id looks like `run-YYYYMMDD-HHMMSS`, the time part spreads same-day
  runs along the axis; the date part of the id is never used, so `date` can differ from it
  (for example when the id is in UTC and the run started the evening before locally).
- The build fails if a listed run has no run.json or its `id` differs from the folder's.

## Counting rules

- The counts are always computed from the tickets; nothing stores them.
- A ticket that produced no verdict (no patch, a harness fault) is `error`, counted in the total.
- A repo with `"status": "pending"` or no runs shows "Rerun scheduled" and no numbers.
