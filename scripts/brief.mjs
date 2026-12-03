// The repo page of /backtests/<repo>/: a lean brief for a cold reader (a CTO or an investor).
// Five parts: headline and one square per issue, three numbers, how the test works,
// the issues it didn't win and some it did (each with the judge's reason in one line),
// then links to the evidence. Rendered by scripts/build-backtests.mjs.
//
// It shows the repo's latest listed run only. Earlier listed runs and any unlisted run are
// linked at the bottom, never mixed into the numbers: earlier runs were older versions of the
// agent, and an unlisted run is a hand-picked set that can overlap the latest sample.
//
// Everything is taken from data/backtests/. Nothing is filled in when the data lacks it:
//   - The one-line reasons come from data/backtests/<repo>/<run-id>/reasons.json
//     ({ "<ticket number>": "line" }), written by hand from each ticket's judge.reasoning.
//     A ticket without a line gets none (ties, lockfile-only patches and errors excepted,
//     whose line follows from the data itself).
//   - How the issues were picked comes from the run's optional "selection" in index.json.
//     Without one, the brief says nothing about it. On a listed run it completes
//     "These 30: ...", e.g. "a random sample of closed issues"; on an unlisted run it is a
//     whole phrase, e.g. "10 issues fixed by one maintainer, picked to share with them".

// Show unlisted runs (shared by link, e.g. one maintainer's issues) as a separate line under
// the evidence, outside the numbers. Set to false to keep them link-only.
export const DISCLOSE_UNLISTED = true;
// How many wins to show at most (only wins with a written reason are eligible).
const MAX_WINS = 6;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayMonth = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const dayMonthYear = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const fmt = (n) => Number(n).toLocaleString('en-US');

const OUTCOME = { better: 'ours', tie: 'even', par: 'even', worse: 'theirs' };
const outcomeOf = (t) => OUTCOME[t.verdict] || 'dnf';
const LABEL = { ours: 'Preferred ours', even: 'No preference', theirs: 'Preferred theirs', dnf: 'No result' };
const GLYPH = { ours: '', even: '=', theirs: '×', dnf: '!' };
const PILL = { ours: ['good', 'Won'], even: ['par', 'Even'], theirs: ['bad', 'Lost'], dnf: ['warn', 'No result'] };
const WHY = {
  ours: 'Why the judge preferred ours:',
  theirs: 'Why the judge preferred the maintainers’ fix:',
  even: 'Why neither won:',
  dnf: 'What happened:',
};
// Plain wording for the error strings the export uses; anything else is shown as written.
const ERROR_TEXT = {
  'The solver produced no patch.': 'The agent produced no patch.',
  'The solver hit its turn or time cap.': 'The agent ran out of its time or step budget before finishing.',
  'The test suite was unusable at the base commit.': 'The project’s test suite wouldn’t run on the old code, so this issue couldn’t be scored.',
  'Verdict excluded by the operator as a harness fault.': 'We set this verdict aside because of a fault in our own test setup. It counts as not won.',
};

const isLock = (f) => /(^|\/)(bun\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|[^/]*\.lock)$/.test(f);
function onlyLockfiles(patch) {
  const files = [...String(patch || '').matchAll(/^diff --git a\/\S+ b\/(\S+)/gm)].map((m) => m[1]);
  return files.length > 0 && files.every(isLock);
}
function median(xs) {
  const a = xs.filter(Number.isFinite).sort((p, q) => p - q);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
const minutes = (s) => (s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

/**
 * @param {object} o
 * @param {object} o.repo      index.json repo entry (slug, name, description)
 * @param {object} o.run       latest listed run, with ticketList
 * @param {object} o.reasons   { "<number>": "line" } for that run
 * @param {object[]} o.earlier earlier listed runs, newest first (counts recomputed by the build)
 * @param {object[]} o.unlisted unlisted runs
 * @param {(run, t?) => string} o.url  run or ticket URL
 * @returns {{ body: string, css: string, title: string, description: string, visibleText: string }}
 */
export function renderBrief({ repo, run, reasons = {}, earlier = [], unlisted = [], url }) {
  const short = repo.slug;
  const tickets = (run.ticketList || []).map((t) => ({ ...t, outcome: outcomeOf(t), href: url(run, t) }));
  const N = tickets.length;
  const C = { ours: 0, even: 0, theirs: 0, dnf: 0 };
  for (const t of tickets) C[t.outcome]++;
  const panel = run.judge === 'panel';
  const judges = panel ? 'blind judges' : 'a blind judge';

  // ---- numbers
  const tested = tickets.filter((t) => t.tests);
  const newFailures = tested.reduce((s, t) => s + (t.tests.new_failures || 0), 0);
  const med = median(tickets.map((t) => t.solve?.duration_s));
  const cells = [
    `<div class="cp-cell"><p class="cp-num">${C.ours}<span class="cp-sep"> / </span>${N}</p><p class="cp-k">judged better than the maintainers’ fix</p></div>`,
    tested.length
      ? `<div class="cp-cell"><p class="cp-num">${fmt(newFailures)}</p><p class="cp-k">existing tests broken${tested.length < N ? ` (tests ran on ${tested.length} of ${N} issues)` : ''}</p></div>`
      : '<div class="cp-cell"><p class="cp-num">—</p><p class="cp-k">existing tests broken: not recorded for this run</p></div>',
    med != null
      ? `<div class="cp-cell"><p class="cp-num">${minutes(med)}</p><p class="cp-k">median time per bug, no human involved</p></div>`
      : '<div class="cp-cell"><p class="cp-num">—</p><p class="cp-k">time per bug: not recorded for this run</p></div>',
  ];

  // ---- squares
  const squareTitle = (t) => `#${t.number} · ${t.title} · ${LABEL[t.outcome]}${t.tests ? ` · ${fmt(t.tests.passed || 0)}/${fmt(t.tests.total || 0)} tests` : ''}${Number.isFinite(t.solve?.duration_s) ? ` · ${minutes(t.solve.duration_s)}` : ''}`;
  const grid = `
<div class="cp-grid" aria-label="Every issue, one square">
  <p class="cp-gridlbl">${esc(dayMonthYear(run.date))} · ${N} issues</p>
  <div class="cp-squares">${tickets.map((t) => `<a class="sq sq-${t.outcome}" href="${esc(t.href)}" title="${esc(squareTitle(t))}" aria-label="${esc(squareTitle(t))}"><span aria-hidden="true">${GLYPH[t.outcome]}</span></a>`).join('')}</div>
  <p class="cp-legend">${['ours', 'even', 'theirs', 'dnf'].filter((o) => C[o]).map((o) => `<span><i class="sq sq-${o}"><span aria-hidden="true">${GLYPH[o]}</span></i>${LABEL[o]} ${C[o]}</span>`).join('')}<span class="cp-muted">Each square opens that issue with both diffs.</span></p>
</div>`;

  const hero = `
<header class="cp-hero" id="top">
  <div class="cp-hero-copy">
    <p class="cp-eyebrow"><a href="/backtests/">Backtests</a> / ${esc(repo.name)}</p>
    <h1>On ${C.ours} of ${N} real ${esc(short)} bugs, ${judges} preferred our fix to the maintainers’.</h1>
    <p class="cp-sub">We took bugs the ${esc(short)} maintainers had already fixed, rewound the code, and had sudo, our coding agent, fix them without seeing the real fix. ${panel ? 'Judges' : 'A judge'} compared both patches without knowing which was ours.</p>
  </div>
  <div class="cp-strip">${cells.join('')}</div>
  <div class="cp-hero-grid">${grid}</div>
</header>`;

  // ---- how
  const how = `
<section class="cp-sec" id="how">
  <h2>How the test works</h2>
  <ol class="cp-steps">
    <li>Pick real bugs from a public repo that the maintainers already fixed.${run.selection ? ` These ${N}: ${esc(run.selection)}.` : ''}</li>
    <li>Rewind the code to before the fix. The agent gets the bug report and that code, with no internet.</li>
    <li>Run the project’s own test suite on the agent’s patch.</li>
    <li>${panel ? 'Four AI judges see both patches labelled only A and B and vote.' : 'An AI judge sees both patches, labelled only A and B, and picks the better one or calls them even.'}</li>
  </ol>
</section>`;

  // ---- one line per issue
  // A line is labelled as the judge's only when the ticket has judge reasoning to back it;
  // a ticket scored on test failures alone (no judgment) says "Why it lost:".
  const reasonFor = (t) => {
    const written = reasons[String(t.number)];
    const judged = !!t.judge?.reasoning;
    const label = t.outcome === 'theirs' && !judged ? 'Why it lost:' : WHY[t.outcome];
    if (written) return { text: written, label };
    if (t.outcome === 'even') return { text: t.verdict === 'tie' ? 'The judges split evenly, so neither patch won.' : 'The judge rated both patches equally good.', label };
    if (t.outcome === 'dnf' && t.error) return { text: ERROR_TEXT[t.error] || t.error, label };
    if (t.outcome === 'theirs' && onlyLockfiles(t.patches?.ours)) return { text: 'Our patch only edited a lockfile and didn’t fix the bug.', label: 'Why it lost:' };
    return null;
  };
  const item = (t) => {
    const r = reasonFor(t);
    return `<li><a href="${esc(t.href)}"><span class="pill ${PILL[t.outcome][0]}">${PILL[t.outcome][1]}</span><span class="cp-lt">${md(t.title)}</span>${r ? `<span class="cp-lr"><span class="cp-why">${r.label}</span> ${esc(r.text)}</span>` : ''}</a></li>`;
  };
  const order = { theirs: 0, even: 1, dnf: 2 };
  const notWon = tickets.filter((t) => t.outcome !== 'ours').sort((a, b) => order[a.outcome] - order[b.outcome]);
  const judgeLines = notWon.filter((t) => t.judge?.reasoning && reasons[String(t.number)]).length;
  const lossIntro = !judgeLines ? '' : judgeLines === notWon.length
    ? 'Under each issue, the blind judge’s written reasoning in one line. '
    : 'Under each issue, one line on why: the blind judge’s written reasoning in brief, or what happened where there was no judgment. ';
  const losses = notWon.length ? `
<section class="cp-sec" id="losses">
  <h2>The ${notWon.length} it didn’t win</h2>
  <p class="cp-sub">${lossIntro}Open an issue for the full reasoning and both patches.</p>
  <ul class="cp-losslist">${notWon.map(item).join('')}</ul>
</section>` : '';

  const shownWins = tickets.filter((t) => t.outcome === 'ours' && reasons[String(t.number)]).slice(0, MAX_WINS);
  const wins = shownWins.length ? `
<section class="cp-sec" id="wins">
  <h2>${shownWins.length === C.ours ? `The ${C.ours} it won, and why` : `${shownWins.length} of the ${C.ours} it won, and why`}</h2>
  <p class="cp-sub">${shownWins.length < C.ours ? 'Picked to show the range of reasons; every win is a green square above. ' : ''}Each line is the blind judge’s reasoning in brief.</p>
  <ul class="cp-losslist">${shownWins.map(item).join('')}</ul>
</section>` : '';

  // ---- evidence
  const runLink = (r) => `<a href="${esc(url(r))}">${esc(dayMonthYear(r.date))}</a>`;
  const earlierLine = earlier.length ? `<p class="cp-ev">Earlier runs on ${esc(short)} (judged better / issues): ${earlier.map((r) => `${runLink(r)} ${r.better}/${r.tickets}`).join(' · ')}.</p>` : '';
  const unlistedLine = DISCLOSE_UNLISTED && unlisted.length ? unlisted.map((r) => `<p class="cp-ev">Not counted above: ${r.selection ? esc(r.selection) : `${r.tickets} issues picked separately (how is not documented)`} (run of ${runLink(r)}). ${r.better} of ${r.tickets} judged better.</p>`).join('') : '';
  const evidence = `
<section class="cp-sec cp-cta" id="evidence">
  <p class="cp-sub">Every issue, both patches and the judges’ full reasoning are public: <a href="${esc(url(run))}">all ${N} issues in this run →</a></p>
  ${earlierLine}${unlistedLine}
  <h2>Want this run on your own repo?</h2>
  <a class="cp-btn cp-primary" href="/#backtest">Request a backtest</a>
</section>`;

  const body = `${hero}${how}${losses}${wins}${evidence}`;
  return {
    body,
    css: CSS,
    title: `${N} real ${short} bugs, replayed blind — sudo backtests`,
    description: `We replayed ${N} already-fixed ${repo.name} issues. Blind judging preferred our patch ${C.ours} times, the maintainers’ ${C.theirs}, neither ${C.even}${C.dnf ? `, with ${C.dnf} unscored` : ''}. Every result and diff is public.`,
    counts: C,
    shownWins: shownWins.length,
  };
}

const CSS = `
body.bt{animation:none}
.wrap.cp{--muted:#b4b4b4}
.cp main{padding-bottom:40px}
.cp h1{overflow-wrap:break-word;font-size:clamp(28px,3.3vw,46px);line-height:1.1;margin:0 0 18px}
.cp h2{font-size:clamp(22px,2.2vw,30px);line-height:1.2;letter-spacing:-.02em;font-weight:600;margin:0 0 14px}
.cp code{font-family:var(--mono);font-size:.9em}
.cp-muted{color:var(--muted)}
.cp-eyebrow{font-family:var(--mono);font-size:12.5px;color:var(--muted);margin:0 0 14px}
.cp-eyebrow a{color:var(--muted);text-decoration:underline;text-decoration-color:#444;text-underline-offset:3px}
.cp-sub{color:#cdcdcd;font-size:17px;max-width:72ch;margin:0 0 22px}
.cp-sub a,.cp-ev a{color:var(--fg)}
.cp-hero{display:grid;grid-template-columns:minmax(0,6fr) minmax(0,5fr);gap:20px 56px;align-items:center;padding:48px 0 0}
.cp-hero-copy{grid-column:1;grid-row:1}
.cp-hero-grid{grid-column:2;grid-row:1}
.cp-btn{display:inline-block;font-size:14px;border:1px solid var(--line);border-radius:8px;padding:10px 16px;color:var(--fg)}
.cp-primary{background:var(--fg);color:var(--bg);border-color:var(--fg);font-weight:600}
.cp-primary:hover{opacity:.9}
.cp-strip{grid-column:1/-1;grid-row:2;display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--line);border-radius:12px;margin-top:28px}
.cp-cell{display:block;padding:18px 22px;border-left:1px solid var(--line)}
.cp-cell:first-child{border-left:0}
.cp-num{font-size:32px;font-weight:600;letter-spacing:-.02em;margin:0;line-height:1.1}
.cp-num .cp-sep{color:var(--muted);font-weight:400}
.cp-k{font-size:13px;color:var(--muted);margin:6px 0 0}
.cp-grid{border:1px solid var(--line);border-radius:12px;padding:18px 18px 12px;background:#0d0d0d}
.cp-gridlbl{font-family:var(--mono);font-size:12px;color:var(--muted);margin:0 0 8px}
.cp-squares{display:grid;grid-template-columns:repeat(10,1fr);gap:6px;margin-bottom:14px}
.sq{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:5px;font-style:normal;font-family:var(--mono);font-size:14px;font-weight:700;line-height:1}
.sq-ours{background:var(--good)}
.sq-even{background:var(--tie);color:#14102a}
.sq-theirs{background:var(--bad-bg);box-shadow:inset 0 0 0 2px var(--bad);color:var(--bad)}
.sq-dnf{background:var(--warn-bg);box-shadow:inset 0 0 0 2px var(--warn);color:var(--warn)}
a.sq:hover,a.sq:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.cp-legend{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:12.5px;margin:4px 0 0}
.cp-legend span{display:inline-flex;align-items:center;gap:6px}
.cp-legend .sq{width:16px;height:16px;font-size:10px;border-radius:3px}
.cp-sec{padding:64px 0 0}
.cp-steps{margin:0;padding:0;list-style:none;counter-reset:s;display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.cp-steps li{counter-increment:s;border:1px solid var(--line);border-radius:10px;padding:14px 16px;font-size:14.5px}
.cp-steps li::before{content:counter(s);display:block;font-family:var(--mono);font-size:12px;color:var(--muted);margin-bottom:6px}
.cp-losslist{list-style:none;margin:16px 0 0;padding:0;border-top:1px solid var(--line)}
.bt .cp-losslist li a{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;align-items:baseline;padding:14px 4px;border-bottom:1px solid var(--line);color:inherit;text-decoration:none}
.cp-losslist li a:hover .cp-lt{text-decoration:underline}
.cp-lt{font-weight:500;min-width:0;overflow-wrap:anywhere}
.cp-lr{grid-column:2;min-width:0;overflow-wrap:anywhere;color:#e2e2e2;font-size:15px}
.cp-why{color:var(--muted);font-size:13.5px}
.pill.warn{background:var(--warn-bg);color:var(--warn)}
.cp-ev{color:var(--muted);font-size:14px;max-width:80ch;margin:0 0 12px}
.cp-cta{padding-bottom:24px}
.cp-cta h2{margin-top:28px}
@media (max-width:1100px){.cp-steps{grid-template-columns:1fr 1fr}}
@media (max-width:960px){
  .cp-hero{display:flex;flex-direction:column;align-items:stretch;gap:0}
  .cp-hero-copy{display:contents}
  .cp-hero .cp-eyebrow{order:1}.cp-hero h1{order:2}.cp-strip{order:3;margin:0 0 20px}.cp-hero .cp-sub{order:4}.cp-hero-grid{order:7;margin-top:24px}
}
@media (max-width:700px){
  .cp h1{font-size:28px}
  .cp-hero{padding-top:28px}
  .cp-strip{grid-template-columns:1.5fr 1fr 1fr}
  .cp-cell{padding:12px 10px}
  .cp-num{font-size:22px}
  .cp-k{font-size:11.5px;line-height:1.35}
  .cp-squares{grid-template-columns:repeat(8,1fr)}
  .cp-steps{grid-template-columns:1fr;gap:8px}
  .cp-steps li{display:flex;gap:12px;padding:10px 14px}
  .cp-steps li::before{display:inline;margin:0}
  .cp-sec{padding-top:48px}
}`;
