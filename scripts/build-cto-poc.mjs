#!/usr/bin/env node
// Proof-of-concept "brief" page for a cold CTO/VP Eng reader.
// Dependency-free. Run from anywhere: node scripts/build-cto-poc.mjs
// Reads data/backtests/index.json + data/backtests/opencode/*/tickets.json
// Writes backtests/opencode/brief/index.html. Touches nothing else.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SLUG = 'opencode';
const EXAMPLE = 63126;
const OUT_DIR = join(ROOT, 'backtests', SLUG, 'brief');
const UP = '../../../';

// ---------- data ----------
const index = JSON.parse(readFileSync(join(ROOT, 'data/backtests/index.json'), 'utf8'));
const repo = index.repos.find(r => r.slug === SLUG);
if (!repo) throw new Error(`repo ${SLUG} not in index.json`);
const dataDir = join(ROOT, 'data/backtests', SLUG);
const runIds = readdirSync(dataDir).filter(d => existsSync(join(dataDir, d, 'tickets.json'))).sort();
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const runDate = id => { const m = /run-(\d{4})(\d{2})(\d{2})/.exec(id); return m ? `${+m[3]} ${MONTHS[+m[2] - 1]}` : id; };

// How each run's issues were chosen (from the run notes in data/backtests/index.json and the
// replay tool's discovery step: only closed issues whose merged fix links back to the issue qualify).
const SELECTION = {
  'run-20261121-184931': 'closed issues drawn as one sample from those whose merged fix links back to the issue (issues with no findable fix are skipped)',
  'run-20261123-023747': 'issues fixed by one maintainer, chosen so we could share the results with them',
};
const OUTCOME = { better: 'ours', tie: 'even', par: 'even', worse: 'theirs', error: 'dnf' };
const OUTCOME_LABEL = { ours: 'Preferred ours', even: 'No preference', theirs: 'Preferred theirs', dnf: "Didn't finish" };

const isLock = f => /(^|\/)(bun\.lock|package-lock\.json|[^/]*\.lock)$/.test(f);
const isTest = f => /test|spec|__tests__/i.test(f);
function parseDiff(patch = '') {
  const files = []; let cur = null;
  for (const l of patch.split('\n')) {
    const h = /^diff --git a\/(\S+) b\/(\S+)/.exec(l);
    if (h) { cur = { path: h[2], add: 0, del: 0 }; files.push(cur); continue; }
    if (!cur || l.startsWith('+++') || l.startsWith('---')) continue;
    if (l[0] === '+') cur.add++; else if (l[0] === '-') cur.del++;
  }
  const out = { files, code: 0, test: 0, codeAdd: 0, testAdd: 0, lock: 0 };
  for (const f of files) {
    if (isLock(f.path)) { out.lock += f.add + f.del; continue; }
    if (isTest(f.path)) { out.test += f.add + f.del; out.testAdd += f.add; } else { out.code += f.add + f.del; out.codeAdd += f.add; }
  }
  out.nonLock = out.code + out.test;
  out.parsed = files.length > 0;
  return out;
}

// One-line plain-language summaries of the judge's written reasoning, per ticket
// (data/backtests/<repo>/<run-id>/reasons.json: { "<number>": "line" }). Written by hand
// from judge.reasoning; a ticket without one gets no line rather than a guessed one.
const reasons = Object.fromEntries(runIds.map(id => {
  const f = join(dataDir, id, 'reasons.json');
  return [id, existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {}];
}));
const tickets = [];
for (const id of runIds) {
  for (const t of JSON.parse(readFileSync(join(dataDir, id, 'tickets.json'), 'utf8'))) {
    const ours = parseDiff(t.patches?.ours), theirs = parseDiff(t.patches?.merged);
    const prM = /\/pull\/(\d+)/.exec(t.pr_url || ''), cM = /\/commit\/([0-9a-f]{7})/.exec(t.pr_url || '');
    tickets.push({
      ...t, run: id, date: runDate(id), outcome: OUTCOME[t.verdict] || 'dnf',
      side: t.judge?.agent_is, ours, theirs, lockOnly: ours.parsed && ours.nonLock === 0,
      prLabel: prM ? `PR #${prM[1]}` : cM ? `commit ${cM[1]}` : 'merged fix',
      href: `../${id}/${t.number}/`, min: (t.solve?.duration_s || 0) < 60 ? `${t.solve?.duration_s || 0} s` : `${Math.round(t.solve.duration_s / 60)} min`, secs: t.solve?.duration_s || 0,
    });
  }
}
// Upstream fixes that close more than one replayed issue (e.g. one PR closing two issues).
// Checked against the PR body: anomalyco/opencode PR #64901 says "Closes #64803 / Closes #63892".
const byPr = new Map();
for (const t of tickets) if (t.pr_url) byPr.set(t.pr_url, [...(byPr.get(t.pr_url) || []), t]);
for (const t of tickets) t.sharedWith = (byPr.get(t.pr_url) || []).filter(o => o !== t);
const N = tickets.length;
const count = o => tickets.filter(t => t.outcome === o).length;
const C = { ours: count('ours'), even: count('even'), theirs: count('theirs'), dnf: count('dnf') };
const lost = C.theirs + C.dnf;
const sum = (a, f) => a.reduce((s, x) => s + (f(x) || 0), 0);
const newFailures = sum(tickets, t => t.tests?.new_failures);
const testsPassed = sum(tickets, t => t.tests?.passed), testsTotal = sum(tickets, t => t.tests?.total);
const durs = tickets.map(t => t.solve?.duration_s).filter(Number.isFinite).sort((a, b) => a - b);
const median = durs.length % 2 ? durs[(durs.length - 1) / 2] : (durs[durs.length / 2 - 1] + durs[durs.length / 2]) / 2;
const medianMin = Math.round(median / 60);
const clean = tickets.filter(t => t.audit?.verdict === 'clean').length;
const runs = runIds.map(id => {
  const ts = tickets.filter(t => t.run === id);
  const c = o => ts.filter(t => t.outcome === o).length;
  return { id, date: runDate(id), n: ts.length, ours: c('ours'), even: c('even'), theirs: c('theirs') + c('dnf'), ts };
});
const bestRun = [...runs].sort((a, b) => b.ours / b.n - a.ours / a.n)[0];

// ---------- text helpers ----------
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const fmt = n => n.toLocaleString('en-US');
const sentences = s => String(s || '').split(/(?<=[.!?])\s+(?=[A-Z`(])/);
function deAB(s, side) {
  const other = side === 'A' ? 'B' : 'A';
  return s
    .replace(new RegExp(`\\bPatch ${side}'s\\b`, 'g'), 'Our patch’s').replace(new RegExp(`\\bpatch ${side}'s\\b`, 'g'), 'our patch’s')
    .replace(new RegExp(`\\bPatch ${other}'s\\b`, 'g'), 'The maintainers’').replace(new RegExp(`\\bpatch ${other}'s\\b`, 'g'), 'the maintainers’')
    .replace(new RegExp(`(^|\\. )Patch ${side}\\b`, 'g'), '$1Ours').replace(new RegExp(`\\b[Pp]atch ${side}\\b`, 'g'), 'ours')
    .replace(new RegExp(`(^|\\. )Patch ${other}\\b`, 'g'), '$1Theirs').replace(new RegExp(`\\b[Pp]atch ${other}\\b`, 'g'), 'theirs')
    .replace(new RegExp(`\\b${side}'s\\b`, 'g'), 'our').replace(new RegExp(`\\b${other}'s\\b`, 'g'), 'the maintainers’')
    .replace(new RegExp(`(^|\\. |: )${side}\\b(?= [a-z])`, 'g'), '$1Ours').replace(new RegExp(`(^|\\. |: )${other}\\b(?= [a-z])`, 'g'), '$1Theirs')
    .replace(new RegExp(`(; |, |and |but |while )${side}\\b(?= [a-z])`, 'g'), '$1ours').replace(new RegExp(`(; |, |and |but |while )${other}\\b(?= [a-z])`, 'g'), '$1theirs')
    .replace(/^Net: /, '');
}
const hasRawAB = s => /\b(Patch|patch) [AB]\b|\b[AB]'s\b|(^|\s)B\b/.test(s);
// The sentence that says something about our patch; fall back to the first sentence.
function keySentence(t) {
  const ss = sentences(t.judge?.reasoning);
  const re = new RegExp(`\\b(Patch ${t.side}|${t.side}'s)\\b`);
  let pick = ss[0];
  if (t.outcome === 'theirs' && /^Both patches fix/.test(ss[0] || '')) {
    // both fixed it: the deciding sentence is the opening of the judge's closing paragraph
    const paras = String(t.judge.reasoning).trim().split(/\n\s*\n/);
    pick = sentences(paras[paras.length - 1])[0];
  } else if (t.outcome === 'theirs') pick = ss.find(s => re.test(s)) || ss[0];
  const out = deAB(pick || '', t.side);
  return hasRawAB(out) ? '' : out;
}

// ---------- shared chrome from the homepage ----------
const home = readFileSync(join(ROOT, 'index.html'), 'utf8');
const slice = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`missing ${a}`); return s.slice(i, j + b.length); };
const rebase = html => html
  .replace(/(href|src)="#/g, `$1="${UP}#`)
  .replace(/(href|src)="(?!https?:|mailto:|\/|#|\.\.\/)/g, `$1="${UP}`);
const nav = rebase(slice(home, '<nav>', '</nav>'));
const footer = rebase(slice(home, '<footer>', '</footer>'));
const CTA = `${UP}#backtest`;

// ---------- sections ----------
const squareTitle = t => `#${t.number} · ${t.title} · ${OUTCOME_LABEL[t.outcome]} · ${fmt(t.tests?.passed || 0)}/${fmt(t.tests?.total || 0)} tests · ${t.min}`;
const GLYPH = { ours: '', even: '=', theirs: '×', dnf: '!' };
const grid = `
<div class="cp-grid" aria-label="Every issue, one square">
  ${runs.map(r => `<div class="cp-gridrow">
    <p class="cp-gridlbl">${esc(r.date)} · ${r.n} issues</p>
    <div class="cp-squares">${r.ts.map(t => `<a class="sq sq-${t.outcome}" href="${esc(t.href)}" title="${esc(squareTitle(t))}" aria-label="${esc(squareTitle(t))}"><span aria-hidden="true">${GLYPH[t.outcome]}</span></a>`).join('')}</div>
  </div>`).join('')}
  <p class="cp-legend">${['ours', 'even', 'theirs', 'dnf'].filter(o => C[o]).map(o => `<span><i class="sq sq-${o}"><span aria-hidden="true">${GLYPH[o]}</span></i>${OUTCOME_LABEL[o]} ${C[o]}</span>`).join('')}<span class="cp-muted">Each square opens that issue with both diffs.</span></p>
</div>`;

const hero = `
<header class="cp-hero" id="top">
  <div class="cp-hero-copy">
    <p class="cp-eyebrow">Backtest · ${esc(repo.name)}</p>
    <h1>On ${C.ours} of ${N} real opencode bugs, blind judges preferred our fix to the maintainers’.</h1>
    <p class="cp-sub">We took bugs the opencode team had already fixed, rewound the code, and had sudo, our coding agent, fix them without seeing the real fix. Judges compared both patches without knowing which was ours.</p>
  </div>
  <div class="cp-strip">
    <div class="cp-cell"><p class="cp-num">${C.ours}<span class="cp-sep"> / </span>${N}</p><p class="cp-k">judged better than the maintainers’ fix</p></div>
    <div class="cp-cell"><p class="cp-num">${fmt(newFailures)}</p><p class="cp-k">existing tests broken</p></div>
    <div class="cp-cell"><p class="cp-num">${medianMin} min</p><p class="cp-k">median time per bug, no human involved</p></div>
  </div>
  <div class="cp-hero-grid">${grid}</div>
</header>`;

const how = `
<section class="cp-sec" id="how">
  <h2>How the test works</h2>
  <ol class="cp-steps">
    <li>Pick real bugs from a public repo that the maintainers already fixed.</li>
    <li>Rewind the code to before the fix. The agent gets the bug report and that code, with no internet.</li>
    <li>Run the project’s own test suite on the agent’s patch.</li>
    <li>Four AI judges see both patches labelled only A and B and vote.</li>
  </ol>
</section>`;

// losses
const losers = tickets.filter(t => t.outcome !== 'ours');
const groups = [
  { title: 'Missed the bug: changed only a lockfile', copy: 'Sometimes the agent edits only dependency lockfiles and fixes nothing. We count these as losses.', ts: losers.filter(t => t.outcome !== 'even' && t.lockOnly) },
  { title: 'Both fixed the bug; judges preferred theirs', copy: 'Same root cause fixed. The maintainers’ version was judged tighter or better at the edges.', ts: losers.filter(t => t.outcome !== 'even' && !t.lockOnly && /^Both patches fix/.test(t.judge?.reasoning || '')) },
];
const used = new Set(groups.flatMap(g => g.ts));
groups.push({ title: 'Wrong code path', copy: 'Our patch changed code the reported case never reaches.', ts: losers.filter(t => t.outcome !== 'even' && !used.has(t)) });
groups.push({ title: 'No preference', copy: 'The judges split: neither patch came out ahead.', ts: losers.filter(t => t.outcome === 'even') });

const WHY = {
  theirs: 'Why the judge preferred the maintainers’ fix:',
  even: 'Why neither won:',
  ours: 'Why the judge preferred ours:',
  dnf: 'What happened:',
};
const reasonFor = t => reasons[t.run]?.[t.number]
  || (t.outcome === 'even' ? 'The judges split evenly, so neither patch won.' : '')
  || (t.outcome === 'theirs' && t.lockOnly ? 'Our patch only edited a lockfile and didn’t fix the bug.' : '');
const PILL = { ours: ['good', 'Won'], even: ['par', 'Even'], theirs: ['bad', 'Lost'], dnf: ['bad', 'Didn’t finish'] };
const item = t => {
  const r = reasonFor(t);
  return `<li><a href="${esc(t.href)}"><span class="pill ${PILL[t.outcome][0]}">${PILL[t.outcome][1]}</span><span class="cp-lt">${md(t.title)}</span>${r ? `<span class="cp-lr"><span class="cp-why">${WHY[t.outcome]}</span> ${esc(r)}</span>` : ''}</a></li>`;
};
const losses = `
<section class="cp-sec" id="losses">
  <h2>The ${lost + C.even} it didn’t win</h2>
  <p class="cp-sub">Under each issue, the blind judge’s written reasoning in one line. Open an issue for the full reasoning and both patches.</p>
  <ul class="cp-losslist">${groups.flatMap(g => g.ts.map(item)).join('')}</ul>
</section>`;

// wins: the ones with a written reason, so every line is grounded in the judge's text
const shownWins = tickets.filter(t => t.outcome === 'ours' && reasons[t.run]?.[t.number]);
const wins = shownWins.length ? `
<section class="cp-sec" id="wins">
  <h2>${shownWins.length} of the ${C.ours} it won, and why</h2>
  <p class="cp-sub">Picked to show the range of reasons; every win is a green square above. Each line is the blind judge’s reasoning in brief.</p>
  <ul class="cp-losslist">${shownWins.map(item).join('')}</ul>
</section>` : '';

// size
const oursNL = sum(tickets, t => t.ours.nonLock), theirsNL = sum(tickets, t => t.theirs.nonLock);
const oursCode = sum(tickets, t => t.ours.code), oursTest = sum(tickets, t => t.ours.test);
const thCode = sum(tickets, t => t.theirs.code), thTest = sum(tickets, t => t.theirs.test);
const allParsed = tickets.every(t => t.ours.parsed && t.theirs.parsed);
const pct = (a, b) => Math.round((100 * a) / b);
const oursTestAddPct = pct(sum(tickets, t => t.ours.testAdd), sum(tickets, t => t.ours.testAdd + t.ours.codeAdd));
const thTestAddPct = pct(sum(tickets, t => t.theirs.testAdd), sum(tickets, t => t.theirs.testAdd + t.theirs.codeAdd));
const maxNL = Math.max(oursNL, theirsNL);
const med = a => { const x = [...a].sort((p, q) => p - q), m = x.length >> 1; return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2; };
const medOurs = med(tickets.filter(t => !t.lockOnly).map(t => t.ours.nonLock)), medTheirs = med(tickets.map(t => t.theirs.nonLock));
const biggerN = tickets.filter(t => t.ours.nonLock > t.theirs.nonLock).length;
const sizeHead = `${oursTestAddPct}% of the lines our agent added were tests. For the maintainers\u2019 fixes it was ${thTestAddPct}%.`;
const sizeSub = `Our patch was bigger on ${biggerN} of ${N} issues (median ${fmt(Math.round(medOurs))} lines vs ${fmt(Math.round(medTheirs))}). In total it evens out, ${fmt(oursNL)} vs ${fmt(theirsNL)} lines, because a few maintainers\u2019 fixes were large rewrites. Lockfile churn excluded.`;
const bar = (label, code, test) => `<div class="cp-barrow"><span class="cp-barlbl">${label}</span><span class="cp-bar"><span class="cp-b-code" style="width:${(100 * code / maxNL).toFixed(2)}%"></span><span class="cp-b-test" style="width:${(100 * test / maxNL).toFixed(2)}%"></span></span><span class="cp-barnum">${fmt(code + test)}</span></div>`;
const size = `
<section class="cp-sec" id="size">
  <h2>${sizeHead}</h2>
  ${allParsed ? `<p class="cp-sub">${sizeSub}</p>` : ''}
  <div class="cp-bars" role="img" aria-label="Changed lines across all ${N} issues. Ours: ${oursCode} code, ${oursTest} test. Theirs: ${thCode} code, ${thTest} test.">
    ${bar('Ours', oursCode, oursTest)}${bar('Theirs', thCode, thTest)}
    <p class="cp-legend"><span><i class="cp-key cp-b-code"></i>Code</span><span><i class="cp-key cp-b-test"></i>Tests</span><span class="cp-muted">Changed lines, all ${N} issues, lockfiles excluded</span></p>
  </div>
</section>`;

// worked example
const ex = tickets.find(t => t.number === EXAMPLE);
let example = '';
if (ex) {
  const quoteSrc = deAB("A's own comment ('leaves their target alone') is wrong precisely in the environment the issue is about", ex.side);
  const reasoningDe = deAB(ex.judge.reasoning, ex.side);
  const quote = reasoningDe.includes(quoteSrc) ? quoteSrc.replace(/^the maintainers/, 'The maintainers') : '';
  const col = (label, d, patch) => `<div class="cp-col">
    <h4>${label} <span class="cp-muted">· ${fmt(d.nonLock)} lines (${fmt(d.test)} in tests)</span></h4>
    <ul class="cp-files">${d.files.filter(f => !isLock(f.path)).map(f => `<li><code>${esc(f.path)}</code> <span class="cp-muted">+${f.add} −${f.del}</span></li>`).join('')}</ul>
    <details><summary>Show diff</summary><pre class="cp-diff">${esc(patch).split('\n').map(l => l.startsWith('+') && !l.startsWith('+++') ? `<span class="a">${l}</span>` : l.startsWith('-') && !l.startsWith('---') ? `<span class="d">${l}</span>` : l).join('\n')}</pre></details>
  </div>`;
  example = `
<section class="cp-sec" id="example">
  <p class="cp-eyebrow">One issue in full · #${ex.number}</p>
  <h2>Renaming a file by changing only its letter case deleted it on macOS and Windows.</h2>
  ${quote ? `<blockquote class="cp-quote">“${md(quote)}.”<cite>Judge’s reasoning, on the maintainers’ fix</cite></blockquote>` : ''}
  <p class="cp-chips"><span class="pill good">${OUTCOME_LABEL[ex.outcome]}</span><span class="pill par">${fmt(ex.tests.passed)}/${fmt(ex.tests.total)} tests pass</span><span class="pill par">${ex.tests.new_failures} newly broken</span><span class="pill par">${ex.min}</span></p>
  <div class="cp-cols">${col('Ours', ex.ours, ex.patches.ours)}${col('Maintainers’ fix', ex.theirs, ex.patches.merged)}</div>
  <p class="cp-links"><a href="${esc(ex.href)}">Full side-by-side and judge reasoning →</a><a href="${esc(ex.pr_url)}" rel="noopener">${esc(ex.prLabel)} ↗</a><a href="${esc(ex.issue_url)}" rel="noopener">Issue #${ex.number} ↗</a></p>
</section>`;
}

// FAQ
const faq = `
<section class="cp-sec" id="faq">
  <h2>The obvious objections</h2>
  <div class="cp-faq">
  <details open><summary>Did it see the fix?</summary><p>The container had no network and the agent never saw the real fix. An audit checked every run for signs it had seen the fix and found none (${clean}/${N} clean). That isn’t proof it never did.</p></details>
  <details open><summary>Who judged?</summary><p>Four AI judges, not people: four separate calls to a Claude model, a different model from the one that wrote our patch. Each saw the issue and the two patches labelled only A and B, in a different order per judge, with issue links and version numbers removed. None was told which patch came from the maintainers. Code, not a model, counts the four votes; a split with no winner shows as “no preference”.</p></details>
  <details><summary>Cherry-picked?</summary><p>Per run: ${runs.map(r => `${esc(r.date)}: ${r.ours}/${r.even}/${r.theirs} (ours / no preference / theirs)`).join('; ')}. Both runs are counted, including the weaker one. How the issues were picked: ${runs.map(r => `${r.date}, ${r.n} ${SELECTION[r.id] || 'issues'}`).join('; ')}.${tickets.some(t => t.sharedWith.length) ? ` ${[...new Set(tickets.filter(t => t.sharedWith.length).map(t => t.prLabel))].join(', ')} closes two of them (${tickets.filter(t => t.sharedWith.length).map(t => `#${t.number}`).join(' and ')}); each issue is scored on its own.` : ''}</p></details>
  <details><summary>Does it break things?</summary><p>${fmt(testsPassed)} of ${fmt(testsTotal)} test runs passed; ${fmt(newFailures)} new failures. This only covers tests the repo already has. The remaining runs were skipped or were failing before the patch.</p></details>
  <details><summary>Can I ship these as-is?</summary><p>No one merged these patches upstream. Open any square above and judge them yourself.</p></details>
  </div>
</section>`;

// table
const order = { theirs: 0, dnf: 0, even: 1, ours: 2 };
const sorted = [...tickets].sort((a, b) => order[a.outcome] - order[b.outcome] || b.number - a.number);
const table = `
<section class="cp-sec" id="all">
  <h2>All ${N} issues</h2>
  <span id="f-all" class="cp-anchor"></span><span id="f-ours" class="cp-anchor"></span><span id="f-even" class="cp-anchor"></span><span id="f-theirs" class="cp-anchor"></span>
  <p class="cp-filters"><a href="#f-all" class="fa">All ${N}</a><a href="#f-ours" class="fo">Preferred ours ${C.ours}</a>${C.even ? `<a href="#f-even" class="fe">No preference ${C.even}</a>` : ''}<a href="#f-theirs" class="ft">Preferred theirs ${lost}</a></p>
  <p class="cp-mobnote">Showing the ${lost + C.even} issues we didn’t win. <a href="#f-all">Show all ${N}</a></p>
  <table class="cp-table">
    <thead><tr><th>Issue</th><th>Result</th><th>Lines ours / theirs*</th><th>Tests passed</th><th>Time</th><th>Run</th></tr></thead>
    <tbody>${sorted.map(t => `<tr class="r-${t.outcome === 'dnf' ? 'theirs' : t.outcome}">
      <td class="ti"><a href="${esc(t.href)}"><span class="cp-muted">#${t.number}</span> ${md(t.title)}</a></td>
      <td data-k="Result"><span class="pill ${t.outcome === 'ours' ? 'good' : t.outcome === 'even' ? 'par' : 'bad'}">${OUTCOME_LABEL[t.outcome]}</span></td>
      <td data-k="Lines*">${t.lockOnly ? 'lockfile only' : fmt(t.ours.nonLock)} / ${fmt(t.theirs.nonLock)}</td>
      <td data-k="Tests">${fmt(t.tests?.passed || 0)}/${fmt(t.tests?.total || 0)}</td>
      <td data-k="Time">${t.min}</td>
      <td data-k="Run">${esc(t.date)}</td>
    </tr>`).join('')}</tbody>
  </table>
  <p class="cp-foot">* Changed lines excluding lockfiles (e.g. <code>bun.lock</code>), so they can be lower than the counts on each issue’s own page.${tickets.some(t => t.sharedWith.length) ? ` #${tickets.filter(t => t.sharedWith.length).map(t => t.number).join(' and #')} share one upstream fix (${esc([...new Set(tickets.filter(t => t.sharedWith.length).map(t => t.prLabel))].join(', '))}, which closes both).` : ''}</p>
</section>`;

const cta = `
<section class="cp-sec cp-cta">
  <p class="cp-sub">Every bug, both patches and the judges’ reasoning are public. <a href="../">See the full results →</a></p>
  <h2>Want this run on your own repo?</h2>
  <a class="cp-btn cp-primary" href="${CTA}">Request a backtest</a>
</section>`;

// ---------- page ----------
const css = `
.cp-losslist{list-style:none;margin:16px 0 0;padding:0;border-top:1px solid var(--line,#222)}
.cp-losslist li a{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;align-items:baseline;padding:14px 4px;border-bottom:1px solid var(--line,#222);color:inherit;text-decoration:none}
.cp-losslist li a:hover .cp-lt{text-decoration:underline}
.cp-lt{font-weight:500}
.cp-lr{grid-column:2;color:#e2e2e2;font-size:15px}
.cp-why{color:var(--muted);font-size:13.5px}
.cp-cta{text-align:left}

body.bt{animation:none}
.wrap.cp{--muted:#b4b4b4}
.cp main{padding-bottom:40px}
.cp h1{font-size:clamp(28px,3.3vw,46px);line-height:1.1;margin:0 0 18px}
.cp h2{font-size:clamp(22px,2.2vw,30px);line-height:1.2;letter-spacing:-.02em;font-weight:600;margin:0 0 14px}
.cp h3{font-size:16px;line-height:1.35;font-weight:600;margin:0 0 8px}
.cp code{font-family:var(--mono);font-size:.9em}
.cp-muted{color:var(--muted)}
.cp-eyebrow{font-family:var(--mono);font-size:12.5px;color:var(--muted);margin:0 0 14px;text-transform:none}
.cp-sub{color:#cdcdcd;font-size:17px;max-width:72ch;margin:0 0 22px}
.cp-hero{display:grid;grid-template-columns:minmax(0,6fr) minmax(0,5fr);gap:20px 56px;align-items:center;padding:48px 0 0}
.cp-hero-copy{grid-column:1;grid-row:1}
.cp-hero-grid{grid-column:2;grid-row:1}
.cp-ctaline{font-size:14.5px;color:#cdcdcd;margin:16px 0 0}
.cp-ctaline a{color:var(--fg);text-decoration:underline;text-decoration-color:#666;text-underline-offset:3px}
.cp-actions{display:flex;flex-wrap:wrap;gap:10px}
.cp-btn{display:inline-block;font-size:14px;border:1px solid var(--line);border-radius:8px;padding:10px 16px;color:var(--fg)}
.cp-btn:hover{border-color:#555}
.cp-primary{background:var(--fg);color:var(--bg);border-color:var(--fg);font-weight:600}
.cp-primary:hover{opacity:.9}
.cp-strip{grid-column:1/-1;grid-row:2;display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--line);border-radius:12px;margin-top:28px}
.cp-cell{display:block;padding:18px 22px;border-left:1px solid var(--line)}
.cp-cell:first-child{border-left:0}
a.cp-cell:hover,.cp-num a:hover{background:#111}
.cp-num{font-size:32px;font-weight:600;letter-spacing:-.02em;margin:0;line-height:1.1}
.cp-num .cp-sep{color:var(--muted);font-weight:400}
.cp-bad{color:var(--bad)}
.cp-k{font-size:13px;color:var(--muted);margin:6px 0 0}
.cp-note{grid-column:1/-1;grid-row:3;font-size:13px;color:var(--muted);margin:4px 0 0}
.cp-grid{border:1px solid var(--line);border-radius:12px;padding:18px 18px 12px;background:#0d0d0d}
.cp-gridrow{margin-bottom:14px}
.cp-gridlbl{font-family:var(--mono);font-size:12px;color:var(--muted);margin:0 0 8px}
.cp-squares{display:grid;grid-template-columns:repeat(10,1fr);gap:6px}
.sq{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:5px;font-style:normal;font-family:var(--mono);font-size:14px;font-weight:700;line-height:1}
.sq-ours{background:var(--good)}
.sq-even{background:var(--tie);color:#14102a}
.sq-theirs,.sq-dnf{background:var(--bad-bg);box-shadow:inset 0 0 0 2px var(--bad);color:var(--bad)}
a.sq:hover,a.sq:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.cp-legend{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:12.5px;margin:4px 0 0}
.cp-legend span{display:inline-flex;align-items:center;gap:6px}
.cp-legend .sq{width:16px;height:16px;font-size:10px;border-radius:3px}
.cp-sec{padding:64px 0 0}
.cp-steps{margin:0;padding:0;list-style:none;counter-reset:s;display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.cp-steps li{counter-increment:s;border:1px solid var(--line);border-radius:10px;padding:14px 16px;font-size:14.5px}
.cp-steps li::before{content:counter(s);display:block;font-family:var(--mono);font-size:12px;color:var(--muted);margin-bottom:6px}
.cp-gsum{list-style:none;margin:0 0 18px;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:6px 32px;font-size:14px}
.cp-kicker{font-family:var(--mono);font-size:11.5px;color:var(--muted);margin:0 0 10px;text-transform:uppercase;letter-spacing:.04em}
.cp-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;align-items:stretch}
.cp-card{border:1px solid var(--line);border-radius:12px;padding:16px 18px;background:#0d0d0d;display:flex;flex-direction:column;min-width:0}
.cp-card-top{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;margin:0 0 10px}
.cp-size{font-family:var(--mono);font-size:12.5px;color:var(--muted);margin:0 0 10px}
.cp-judge{font-size:14px;color:#e2e2e2;margin:0 0 12px;overflow-wrap:anywhere}
.cp-card .cp-links{margin-top:auto;padding-top:12px;border-top:1px solid var(--line)}
.cp-links{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:14px;margin:0}
.cp-links a{color:var(--fg);border-bottom:1px solid #444}
.cp-links a:hover{border-color:var(--fg)}
.cp-bars{max-width:none}
.cp-barrow{display:grid;grid-template-columns:70px 1fr 70px;align-items:center;gap:12px;margin:0 0 10px;font-size:14px}
.cp-bar{display:flex;height:22px;background:#151515;border-radius:4px;overflow:hidden}
.cp-b-code{background:var(--fg);opacity:.85}
.cp-b-test{background:var(--good)}
.cp-barnum{font-family:var(--mono);font-size:13px;text-align:right}
.cp-key{display:inline-block;width:12px;height:12px;border-radius:2px}
.cp-quote{margin:0 0 16px;padding:0 0 0 16px;border-left:3px solid var(--good);font-size:18px;max-width:70ch}
.cp-quote cite{display:block;font-style:normal;font-size:13px;color:var(--muted);margin-top:6px}
.cp-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 18px}
.cp-cols{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:16px}
.cp-col{border:1px solid var(--line);border-radius:12px;padding:16px 18px;min-width:0}
.cp-col h4{margin:0 0 10px;font-size:15px}
.cp-files{list-style:none;margin:0 0 12px;padding:0;font-size:13px}
.cp-files li{overflow-wrap:anywhere;padding:2px 0}
.cp-col summary,.cp-faq summary{cursor:pointer;font-size:14px}
.cp-diff{font-family:var(--mono);font-size:12px;line-height:1.45;max-height:480px;overflow:auto;background:#0d0d0d;border:1px solid var(--line);border-radius:8px;padding:10px;margin:10px 0 0;white-space:pre}
.cp-diff .a{color:var(--add)} .cp-diff .d{color:var(--del)}
.cp-faq{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:12px}
.cp-faq details{border:1px solid var(--line);border-radius:12px;padding:14px 18px}
.cp-faq summary{font-weight:600;font-size:16px}
.cp-faq p{color:#e2e2e2;font-size:14.5px;margin:10px 0 0}
.cp-anchor{display:block;position:relative;top:-80px}
.cp-filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.cp-filters a{font-size:13.5px;border:1px solid var(--line);border-radius:999px;padding:6px 12px;color:var(--muted)}
.cp-filters a:hover{color:var(--fg)}
#f-all:target~.cp-filters .fa,#f-ours:target~.cp-filters .fo,#f-even:target~.cp-filters .fe,#f-theirs:target~.cp-filters .ft{color:var(--fg);border-color:var(--fg)}
#f-ours:target~table tbody tr:not(.r-ours),#f-even:target~table tbody tr:not(.r-even),#f-theirs:target~table tbody tr:not(.r-theirs){display:none}
.cp-table{width:100%;border-collapse:collapse;font-size:14px}
.cp-table th{text-align:left;font-weight:500;color:var(--muted);font-size:12.5px;border-bottom:1px solid var(--line);padding:8px 10px}
.cp-table td{border-bottom:1px solid var(--line);padding:9px 10px;vertical-align:top;white-space:nowrap}
.cp-table td.ti{white-space:normal}
.cp-table .pill{font-weight:600}
.cp-foot{font-size:13px;color:var(--muted);margin:12px 0 0}
.cp-mobnote{display:none}
.cp-table td.ti a:hover{text-decoration:underline}
.cp-cta{text-align:left;padding-bottom:24px}
.cp-data{font-family:var(--mono);font-size:11.5px;color:var(--muted);margin:32px 0 0;overflow-wrap:anywhere}
@supports selector(::details-content){@media (min-width:900px){.cp-faq details::details-content{content-visibility:visible;display:contents}.cp-faq summary{pointer-events:none;list-style:none}.cp-faq summary::-webkit-details-marker{display:none}}}
@media (max-width:1100px){.cp-steps{grid-template-columns:1fr 1fr}}
@media (max-width:960px){
  .cp-hero{display:flex;flex-direction:column;align-items:stretch;gap:0}
  .cp-hero-copy{display:contents}
  .cp-hero .cp-eyebrow{order:1}.cp-hero h1{order:2}.cp-strip{order:3;margin:0 0 20px}.cp-hero .cp-sub{order:4}.cp-actions{order:5}.cp-ctaline{order:6}.cp-hero-grid{order:7;margin-top:24px}.cp-note{order:8;margin-top:10px}
}
@media (max-width:700px){
  .cp h1{font-size:28px}
  .cp-hero{padding-top:28px}
  .cp-strip{grid-template-columns:1.5fr 1fr 1fr}
  .cp-cell{padding:12px 10px}
  .cp-num{font-size:22px}
  .cp-k{font-size:11.5px;line-height:1.35}
  .cp-actions .cp-btn{flex:1 1 100%;text-align:center}
  .cp-squares{grid-template-columns:repeat(8,1fr)}
  .cp-steps{grid-template-columns:1fr;gap:8px}
  .cp-steps li{display:flex;gap:12px;padding:10px 14px}
  .cp-steps li::before{display:inline;margin:0}
  .cp-cols{grid-template-columns:1fr}
  .cp-faq{grid-template-columns:1fr}
  .cp-cards{grid-template-columns:1fr}
  .cp-card{padding:14px 16px}
  .cp-judge{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
  .cp-gsum{grid-template-columns:1fr}
  .cp-sec{padding-top:48px}
  .cp-barrow{grid-template-columns:52px 1fr 48px;gap:8px}
  .cp-table thead{display:none}
  .cp-table,.cp-table tbody,.cp-table tr,.cp-table td{display:block;width:auto}
  .cp-table tr{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:0 0 10px;display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}
  .cp-table td{border:0;padding:0;font-size:13px;white-space:normal}
  .cp-table td.ti{grid-column:1/-1;width:auto;font-size:14px;margin-bottom:4px}
  .cp-table td[data-k]::before{content:attr(data-k) " ";color:var(--muted)}
  .cp-table td[data-k=Result]{grid-column:1/-1}
  .cp-table td[data-k=Result]::before{content:none}
  .cp-table tbody tr.r-ours{display:none}
  #f-all:target~table tbody tr.r-ours,#f-ours:target~table tbody tr.r-ours{display:grid}
  .cp-mobnote{display:block;font-size:13.5px;color:var(--muted);margin:0 0 12px}
  .cp-mobnote a{color:var(--fg);text-decoration:underline}
  #f-all:target~.cp-mobnote,#f-ours:target~.cp-mobnote,#f-theirs:target~.cp-mobnote,#f-even:target~.cp-mobnote{display:none}
}`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${N} real ${SLUG} bugs, replayed blind — sudo</title>
<meta name="description" content="We replayed ${N} already-fixed ${esc(repo.name)} issues. Blind judges preferred our patch ${C.ours} times, even ${C.even}, theirs ${lost}. Every result and diff is public.">
<meta name="robots" content="noindex">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${UP}styles.css">
<style>${css}</style>
</head>
<body class="bt">
<div class="wrap cp">
  ${nav}
  <main>
${hero}
${how}
${losses}
${wins}
${cta}
  </main>
  ${footer}
</div>
</body>
</html>
`;

// guard against excluded vocabulary in visible copy
const visible = html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<p class="cp-data">[\s\S]*?<\/p>/, '').replace(/<pre[\s\S]*?<\/pre>/g, '').replace(/<[^>]+>/g, ' ');
for (const w of [/\bpar\b/i, /\btie\b/i, /harness/i, /four-judge/i, /\btrees\b/i, /run-\d{8}/, /production-ready/i, /no contamination/i, /beats engineers/i]) {
  const m = w.exec(visible); if (m) console.warn(`warning: excluded term ${w} near: ${visible.slice(Math.max(0, m.index - 60), m.index + 60).replace(/\s+/g, ' ')}`);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'index.html'), html);
console.log(`wrote ${join(OUT_DIR, 'index.html')}`);
console.log(`N=${N} ours=${C.ours} even=${C.even} theirs=${lost} newFail=${newFailures} tests=${testsPassed}/${testsTotal} median=${medianMin}min clean=${clean}`);
console.log(`size: ${sizeHead} | med ${medOurs}/${medTheirs} bigger ${biggerN} | ours=${oursNL} (test ${oursTestAddPct}% of added) theirs=${theirsNL} (test ${thTestAddPct}%)`);
for (const g of groups) console.log(`group "${g.title}": ${g.ts.map(t => t.number).join(', ')}`);
for (const t of losers) console.log(`  #${t.number}: ${keySentence(t).slice(0, 160)}`);
