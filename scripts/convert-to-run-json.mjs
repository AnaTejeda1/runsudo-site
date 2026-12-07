#!/usr/bin/env node
// One-time conversion of data/backtests from the old layout (tickets.json + reasons.json +
// votes.json per run, counts and run facts in index.json) to one run.json per run, the
// format described in data/backtests/README.md. Run once, commit the result, delete this
// script: nothing reads the old layout after the conversion.
//
//   node scripts/convert-to-run-json.mjs

import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const DATA = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'backtests');
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const write = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2) + '\n');
const SCORED = ['better', 'par', 'tie', 'worse'];

const index = read(join(DATA, 'index.json'));
let runs = 0, tickets = 0;
for (const repo of index.repos) {
  repo.runs = (repo.runs || []).map((r) => {
    const dir = join(DATA, repo.slug, r.id);
    const file = join(dir, 'tickets.json');
    if (!existsSync(file)) throw new Error(`${repo.slug}/${r.id}: no tickets.json`);
    const raw = read(file);
    const list = Array.isArray(raw) ? raw : raw.tickets;
    const reasons = existsSync(join(dir, 'reasons.json')) ? read(join(dir, 'reasons.json')) : {};
    const votes = existsSync(join(dir, 'votes.json')) ? read(join(dir, 'votes.json')) : {};
    const run = {
      id: r.id,
      date: r.date,
      judge: r.judge === 'panel' ? 'panel' : 'single',
      selection: r.selection || null,
      notes: r.notes || '',
      footnote: r.footnote || '',
      source_runs: r.source_runs || [r.id],
      tickets: list.map((t) => {
        const n = String(t.number);
        const v = votes[n];
        const verdict = SCORED.includes(t.verdict) ? t.verdict : 'error';
        return {
          number: t.number,
          title: t.title,
          verdict,
          error: verdict === 'error' ? (t.error || null) : null,
          issue_url: t.issue_url,
          pr: t.pr ?? null,
          pr_url: t.pr_url ?? null,
          reason: reasons[n] || null,
          judge: t.judge
            ? { agent_is: t.judge.agent_is, reasoning: t.judge.reasoning, votes: v ? v.votes : null, tests: v?.tests || null }
            : null,
          tests: t.tests
            ? { ran: true, passed: t.tests.passed, skipped: t.tests.skipped, total: t.tests.total, new_failures: t.tests.new_failures }
            : null,
          solve_s: Number.isFinite(t.solve?.duration_s) ? t.solve.duration_s : null,
          patches: { ours: t.patches?.ours ?? '', merged: t.patches?.merged ?? '' },
          source_run: t.source_run || r.id,
        };
      }),
    };
    write(join(dir, 'run.json'), run);
    for (const f of ['tickets.json', 'reasons.json', 'votes.json']) rmSync(join(dir, f), { force: true });
    runs++; tickets += run.tickets.length;
    return r.unlisted ? { id: r.id, unlisted: true } : { id: r.id };
  });
}
write(join(DATA, 'index.json'), index);
console.log(`converted ${runs} runs, ${tickets} tickets`);
