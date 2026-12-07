#!/usr/bin/env node
// Writes data/backtests/<repo>/<run-id>/votes.json: every judge seat's vote and reasoning for each
// ticket of a panel run, plus the table of tests the judges saw. The run page shows all of them.
//
//   node scripts/import-votes.mjs <repo-slug>/<run-id> <folder> [<folder> ...]
//
// Each <folder> is searched (a few levels deep) for harness run folders: a folder holding run.json,
// whose run_id is matched against each ticket's `source_run` in tickets.json. That covers a local
// harness run (backtest-harness/data/<owner-repo>/runs/<run-id>), an archived run in bt-runs
// (runs/<owner__repo>/<date>-<id>/run) and an unzipped `backtest-run` Actions artifact.
//
// A ticket is imported only when its judge.json agrees with what tickets.json already publishes
// (same verdict and, when both have one, the same reasoning), so the votes always belong to the
// judgment the site shows. Anything that doesn't match is reported and left out.

import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [target, ...folders] = process.argv.slice(2);
if (!target || !folders.length) {
  console.error('usage: node scripts/import-votes.mjs <repo-slug>/<run-id> <folder> [<folder> ...]');
  process.exit(2);
}

const runDir = join(ROOT, 'data', 'backtests', ...target.split('/'));
const raw = JSON.parse(readFileSync(join(runDir, 'tickets.json'), 'utf8'));
const tickets = Array.isArray(raw) ? raw : raw.tickets;

// run_id -> folder holding run.json and tickets/
const sources = new Map();
function scan(dir, depth) {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  if (names.includes('run.json') && names.includes('tickets')) {
    try {
      const id = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8')).run_id;
      if (id && !sources.has(id)) sources.set(id, dir);
    } catch { /* not a harness run.json */ }
    return;
  }
  if (depth <= 0) return;
  for (const n of names) {
    if (n === 'tickets' || n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    try { if (statSync(p).isDirectory()) scan(p, depth - 1); } catch { /* unreadable */ }
  }
}
for (const f of folders) scan(f, 5);

// Fallback when no folder carries the ticket's source_run id: an Actions run splits each ticket
// into its own sub-run (ticket-<n>-a1 artifacts, or sources/<sub-run>/ in the merged one), so the
// ticket's judge.json sits under a different run id. Index every tickets/<n>/judge/judge.json
// under the folders; a candidate is used only if it matches the published verdict and reasoning.
const SKIP = new Set(['home', 'boxes', 'workspace', 'node_modules', 'foreman', 'verify', 'logs', 'egress', 'files', 'inputs', 'patches', 'summary']);
let byTicket = null;
function candidates(n) {
  if (!byTicket) {
    byTicket = new Map();
    const walk = (dir) => {
      let names;
      try { names = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of names) {
        if (!e.isDirectory() || SKIP.has(e.name) || e.name.startsWith('.')) continue;
        const p = join(dir, e.name);
        if (e.name === 'judge' && /[\\/]tickets[\\/]\d+$/.test(dir)) {
          const f = join(p, 'judge.json');
          if (existsSync(f)) {
            const num = dir.split(/[\\/]/).pop();
            if (!byTicket.has(num)) byTicket.set(num, []);
            byTicket.get(num).push(p);
          }
          continue;
        }
        walk(p);
      }
    };
    for (const f of folders) walk(f);
  }
  return byTicket.get(n) || [];
}

const VOTE = { better: 'ours', worse: 'theirs', par: 'tie' };
const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const flip = (x) => (x === 'A' ? 'B' : 'A');

const out = {};
const problems = [];
const mismatch = (j, t) => {
  if (j.verdict !== t.verdict) return `judge.json says ${j.verdict}, tickets.json says ${t.verdict}`;
  if (t.judge?.reasoning && j.reasoning && norm(j.reasoning) !== norm(t.judge.reasoning)) return 'judge.json reasoning differs from the published one';
  return null;
};
for (const t of tickets) {
  const n = String(t.number);
  const src = sources.get(t.source_run);
  const direct = src && join(src, 'tickets', n, 'judge');
  let judgeDir = null, j = null, why = null;
  for (const d of [direct, ...candidates(n)].filter(Boolean)) {
    const f = join(d, 'judge.json');
    if (!existsSync(f)) continue;
    const x = JSON.parse(readFileSync(f, 'utf8'));
    const m = mismatch(x, t);
    if (!m) { judgeDir = d; j = x; break; }
    why = why || m;
  }
  if (!j) { problems.push(`#${n}: ${why || `no judge.json found (source run ${t.source_run})`}`); continue; }
  const votes = (j.votes || []).filter((v) => VOTE[v.vote] && v.reasoning).map((v) => ({
    seat: v.seat,
    vote: VOTE[v.vote],
    patch_a: String(v.agent_is).toUpperCase() === 'B' ? 'theirs' : 'ours',
    reasoning: v.reasoning,
  }));
  if (!votes.length) { problems.push(`#${n}: judge.json has no seat votes`); continue; }

  // The judge tests ran A/B too; tests_agent_is (or the tests' own order.json) says which was ours.
  let agentTests = j.tests_agent_is;
  if (!agentTests) {
    const order = join(judgeDir, 'tests', 'order.json');
    if (existsSync(order)) {
      const o = JSON.parse(readFileSync(order, 'utf8'));
      agentTests = o.A === 'agent' ? 'A' : o.B === 'agent' ? 'B' : null;
    }
  }
  const rows = j.tests?.outcome === 'tested' && agentTests ? (j.tests.rows || []) : [];
  const ours = agentTests === 'B' ? 'b' : 'a', theirs = flip(agentTests || 'A').toLowerCase();
  const tests = rows.map((r) => ({
    name: String(r.test || '').split('::').pop(),
    file: String(r.test || '').split('::')[0],
    scenario: r.scenario || '',
    base: r.base, ours: r[ours], theirs: r[theirs],
  }));
  out[n] = { votes, ...(tests.length ? { tests } : {}) };
}

if (Object.keys(out).length) writeFileSync(join(runDir, 'votes.json'), JSON.stringify(out, null, 2) + '\n');
else console.log(`${target}: nothing found, votes.json not written`);
const seats = Object.values(out).reduce((s, x) => s + x.votes.length, 0);
console.log(`${target}: ${Object.keys(out).length} of ${tickets.length} tickets, ${seats} votes`);
for (const p of problems) console.log(`  skipped ${p}`);
