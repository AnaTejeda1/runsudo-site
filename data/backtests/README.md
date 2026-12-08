# Backtest data

Everything under `/backtests/` on runsudo.dev is generated from the files in this folder by
`scripts/build-backtests.mjs`. There is no backend and nothing to edit by hand in the
generated pages.

## Files

- `index.json`: the list of repos, their runs (with counts and notes), and the chart events.
- `<repo>/<run-id>/tickets.json`: one entry per ticket for that run, straight from the
  harness export. The folder is named after the run's `id` in `index.json`
  (e.g. `pydantic/run-20260930-144322/`), never after the date.
- `<repo>/<run-id>/reasons.json` (optional): `{ "<ticket number>": "one line" }`. A plain-language
  summary of why the judge preferred one patch, written by hand from that ticket's
  `judge.reasoning` and claiming nothing the reasoning doesn't. The repo page shows it under
  every issue the run lost (ties sit behind an expansion), and shows the wins that have one (up to six)
  as examples, with every other win behind a "Show all" expansion.
  A ticket without a line gets none; the verbatim reasoning is always in the ticket's side panel on the run page.

- `<repo>/<run-id>/votes.json` (optional, panel runs): every judge seat's vote (`ours`, `theirs`
  or `tie`), which patch it saw as A, and its verbatim reasoning, plus the judge tests' results
  on base, ours and the merged fix. Written by
  `node scripts/import-votes.mjs <repo>/<run-id> <folder>...` from the harness run folders
  (local `backtest-harness/data/...`, `bt-runs`, or unzipped Actions artifacts). A ticket is
  imported only if its `judge.json` matches the verdict and reasoning in `tickets.json`. Without
  this file, a panel run's side panel shows only the one published reasoning.

## The run page

`/backtests/<repo>/<run-id>/` is a grid with one tile per ticket, coloured by who the judges
preferred (`scripts/run-grid.mjs`). A tile opens a side panel with the votes, stats, both patches
(fetched from `patches/<ticket>.json`) and the judge tests. Tickets have no pages of their own: a
ticket's link is the run page plus `#<ticket>` (e.g. `/backtests/pydantic/run-20261027-165153/#7713`),
which opens its side panel and highlights its tile. The hash follows the panel as it opens, steps
and closes, so the address bar can always be copied.

## The repo page

`/backtests/<repo>/` is a short brief on the repo's latest listed run (`scripts/brief.mjs`):
headline and one square per issue, three numbers, how the test works, the issues it lost
(ties collapsed) and some it won with their one-line reasons (the rest collapsed), then a table of every listed run (date,
better · par · worse, % better), each linking to its run page. Unlisted runs are not shown. A run's optional `"selection"` in `index.json` says how its issues
were picked: on a listed run it completes "These 30: …" (e.g. "a random sample of closed
issues"); on an unlisted run it is a whole phrase (e.g. "10 issues fixed by one maintainer,
picked to share the results with them rather than at random"). Leave it out when it isn't known.

## Adding a run

1. Drop the new `tickets.json` into `data/backtests/<repo>/<run-id>/`.
2. Add the run's entry to `index.json` under that repo's `runs`, with its `id` (the harness
   run id, e.g. `run-20260930-144322`), its `date` (`YYYY-MM-DD`, the day it ran), its
   `notes` (free text, e.g. "Updated to Opus 5.5") and an optional `footnote`. Add `"judge": "panel"` for a run judged by the four-judge panel; its side panels then
   describe the panel instead of the single judge. Newest first
   is conventional, but the build sorts by date, then by id, anyway.
   Add `"unlisted": true` for a run that is shared by link only, e.g. a hand-picked set of one
   engineer's tickets for outreach. Its run page is built at the usual URL with
   `noindex`, but it is left out of the repo's run list, the repo's latest run, the chart and
   the overview (it is not a random sample, so it must not move the public numbers). A repo
   whose only runs are unlisted is not listed at all.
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
- A run whose `tickets.json` is still in a date-named folder gets a build warning saying
  where to move it.

## Counting rules

- `tickets` is the size of the sample. `better + par + worse + error` must equal it.
- A ticket that produced no patch is counted as `error`. In `tickets.json` it can carry
  `verdict: "no_patch"` (or `"no-patch"`); the build displays it as an error.
- When a run's `tickets.json` exists, the build recounts verdicts from it and warns if the
  counts in `index.json` disagree. The page shows the recounted numbers.
- A repo with `"status": "pending"` or no runs shows "Rerun scheduled" and no numbers.
