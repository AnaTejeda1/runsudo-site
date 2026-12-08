// The repo page of /backtests/<repo>/: a lean brief for a cold reader (a CTO or an investor).
// Five parts: the headline with one square per issue (wins first) and the counts under it,
// a flow chart of how the backtest worked, the issues it lost (ties collapsed) and some it won
// (the rest collapsed), each with the judge's reason in one line, then a table of every run. Rendered by scripts/build-backtests.mjs.
//
// It shows the repo's latest listed run only, then a table of every listed run (date,
// better · par · worse, % better). Earlier runs were older versions of the agent and are
// never mixed into the headline numbers. Unlisted runs are not shown.
//
// Everything is taken from data/backtests/. Nothing is filled in when the data lacks it:
//   - The one-line reasons are each ticket's "reason" in data/backtests/<repo>/<run-id>/run.json,
//     written from that ticket's judge.reasoning.
//     A ticket without a line gets none (ties, lockfile-only patches and errors excepted,
//     whose line follows from the data itself).
//   - How the issues were picked comes from the run's optional "selection" in run.json.
//     Without one, the brief says nothing about it. On a listed run it completes
//     "These 30: ...", e.g. "a random sample of closed issues"; on an unlisted run it is a
//     whole phrase, e.g. "10 issues fixed by one maintainer, picked to share with them".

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
 * @param {(run, t?) => string} o.url  run or ticket URL
 * @param {string} o.runsTable  HTML table of every listed run, newest first
 * @returns {{ body: string, css: string, title: string, description: string, visibleText: string }}
 */
export function renderBrief({ repo, run, url, runsTable = '' }) {
  const short = repo.slug;
  const tickets = (run.ticketList || []).map((t) => ({ ...t, outcome: outcomeOf(t), href: url(run, t) }));
  const N = tickets.length;
  const C = { ours: 0, even: 0, theirs: 0, dnf: 0 };
  for (const t of tickets) C[t.outcome]++;
  const panel = run.judge === 'panel';
  const judges = panel ? 'blind judges' : 'a blind judge';

  // ---- hero: the headline, one square per issue (wins first), and the counts under it
  // A ticket whose change touched no folder any test suite covers has tests.ran false: no
  // related tests exist, which is neither a pass nor a failure.
  const tested = tickets.filter((t) => t.tests?.ran);
  const untested = tickets.filter((t) => t.tests && !t.tests.ran).length;
  const newFailures = tested.reduce((s, t) => s + (t.tests.new_failures || 0), 0);
  const med = median(tickets.map((t) => t.solve_s));
  const rank = { ours: 0, even: 1, theirs: 2, dnf: 3 };
  const sorted = [...tickets].sort((p, q) => rank[p.outcome] - rank[q.outcome] || p.number - q.number);
  const squareTitle = (t) => `#${t.number} · ${t.title} · ${LABEL[t.outcome]}`;
  const squares = sorted.map((t) => `<a class="sq sq-${t.outcome}" href="${esc(t.href)}" title="${esc(squareTitle(t))}" aria-label="${esc(squareTitle(t))}"><span aria-hidden="true">${GLYPH[t.outcome]}</span></a>`).join('');
  const NUM = { ours: ['g', 'Sudo preferred'], even: ['p', 'no preference'], theirs: ['r', 'maintainers preferred'], dnf: ['w', 'no result'] };
  const nums = ['ours', 'even', 'theirs', 'dnf'].filter((o) => C[o] || o !== 'dnf')
    .map((o) => `<span><b class="${NUM[o][0]}">${C[o]}</b> ${NUM[o][1]}</span>`).join('')
    + '<span class="cp-nsep"></span>'
    + (tested.length ? `<span><b>${fmt(newFailures)}</b> new test failures</span>` : '')
    + (untested ? `<span><b>${untested}</b> with no related tests</span>` : '')
    + (med != null ? `<span><b>${minutes(med)}</b> median per issue</span>` : '');
  const langs = (repo.languages || []).join(', ');

  const hero = `
<header class="cp-hero" id="top">
  <p class="cp-eyebrow"><a href="/backtests/">Backtests</a> · <a href="https://github.com/${esc(repo.name)}" rel="noopener" target="_blank">${esc(repo.name)}</a>${langs ? ` · ${esc(langs)}` : ''} · ${esc(dayMonthYear(run.date))}</p>
  <h1>We replayed ${N} closed ${esc(short)} issues. ${panel ? 'Blind judges' : 'A blind judge'} preferred Sudo’s patch to the one the maintainers merged on <em>${C.ours}</em>.</h1>
  <div class="cp-score">
    <div class="cp-sqs" aria-label="${C.ours} preferred Sudo, ${C.even} no preference, ${C.theirs} preferred the maintainers${C.dnf ? `, ${C.dnf} no result` : ''}">${squares}</div>
    <div class="cp-nums">${nums}</div>
  </div>
</header>`;

  // ---- how: the run as a flow, start to verdict
  const judged = N - C.dnf;
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const flow = [
    [`${N} issues`, run.selection ? `${cap(run.selection)}.` : 'Real issues the maintainers had already fixed.'],
    ['Sudo fixes blind', 'Repo rewound to before the fix. Sudo sees only the issue.'],
    ['Tests written and run', 'A test-writer agent writes tests for the issue. Those and the related existing tests run on Sudo’s fix.'],
    [`${judged} judged`, panel ? '4 AI judges compare both fixes without knowing whose is whose.' : 'An AI judge compares both fixes without knowing whose is whose.', 'end'],
  ];
  const how = `
<section class="cp-sec" id="how">
  <h2>How this backtest worked</h2>
  <ol class="cp-flow">${flow.map(([h, d, c]) => `<li${c ? ` class="${c}"` : ''}><b>${esc(h)}</b><span>${esc(d)}</span></li>`).join('')}</ol>
</section>`;

  // ---- one line per issue
  // A line is labelled as the judge's only when the ticket has judge reasoning to back it;
  // a ticket scored on test failures alone (no judgment) says "Why it lost:".
  const reasonFor = (t) => {
    const written = t.reason;
    const judged = !!t.judge?.reasoning;
    const label = t.outcome === 'theirs' && !judged ? 'Why it lost:' : WHY[t.outcome];
    if (written) return { text: written, label };
    if (t.outcome === 'even') return { text: t.verdict === 'tie' ? 'The judges split evenly, so neither patch won.' : 'The judge rated both patches equally good.', label };
    if (t.outcome === 'dnf' && t.error) return { text: ERROR_TEXT[t.error] || t.error, label };
    if (t.outcome === 'theirs' && onlyLockfiles(t.patches.ours)) return { text: 'Our patch only edited a lockfile and didn’t fix the bug.', label: 'Why it lost:' };
    return null;
  };
  const item = (t) => {
    const r = reasonFor(t);
    return `<li><a href="${esc(t.href)}"><span class="pill ${PILL[t.outcome][0]}">${PILL[t.outcome][1]}</span><span class="cp-lt">${md(t.title)}</span>${r ? `<span class="cp-lr"><span class="cp-why">${r.label}</span> ${esc(r.text)}</span>` : ''}</a></li>`;
  };
  // Lost issues (and ones with no result) are listed; ties and the full win list sit behind
  // an expansion. Headings carry totals only, so a sample size never reads as a count.
  const more = (label, list) => `
  <details class="cp-more"><summary>${label}</summary>
  <ul class="cp-losslist">${list.map(item).join('')}</ul>
  </details>`;
  const lost = tickets.filter((t) => t.outcome === 'theirs' || t.outcome === 'dnf').sort((a, b) => (a.outcome === 'dnf') - (b.outcome === 'dnf'));
  const ties = tickets.filter((t) => t.outcome === 'even');
  const losses = lost.length || ties.length ? `
<section class="cp-sec" id="losses">
  <h2>${C.theirs ? `The ${C.theirs} it lost` : 'It lost none'}${C.dnf ? `, ${C.dnf} with no result` : ''}</h2>
  ${lost.length ? `<ul class="cp-losslist">${lost.map(item).join('')}</ul>` : ''}${ties.length ? more(`${ties.length} ${ties.length === 1 ? 'tie' : 'ties'}`, ties) : ''}
</section>` : '';

  const allWins = tickets.filter((t) => t.outcome === 'ours');
  const shownWins = allWins.filter((t) => t.reason).slice(0, MAX_WINS);
  const restWins = allWins.filter((t) => !shownWins.includes(t));
  const wins = allWins.length ? `
<section class="cp-sec" id="wins">
  <h2>The ${C.ours} it won</h2>
  ${shownWins.length ? `<ul class="cp-losslist">${shownWins.map(item).join('')}</ul>` : ''}${restWins.length ? more(`Show all ${C.ours}`, restWins) : ''}
</section>` : '';

  // ---- every run on this repo, newest first (table rendered by build-backtests.mjs)
  const runs = runsTable ? `
<section class="cp-sec" id="runs">
  <h2>Runs</h2>
  ${runsTable}
</section>` : '';

  const body = `${hero}${how}${losses}${wins}${runs}`;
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
.cp-hero{padding:48px 0 0}
.cp h1 em{font-style:normal;color:var(--good)}
.cp-hero h1{max-width:26ch}
.cp-score{border:1px solid var(--line);border-radius:14px;background:#0e0e0e;padding:18px 20px;display:grid;gap:14px}
.cp-sqs{display:grid;grid-template-columns:repeat(30,minmax(0,1fr));gap:5px}
.sq{display:flex;align-items:center;justify-content:center;min-width:0;aspect-ratio:1;border-radius:4px;font-style:normal;font-family:var(--mono);font-size:11px;font-weight:700;line-height:1}
.sq-ours{background:var(--good)}
.sq-even{background:var(--tie);color:#14102a}
.sq-theirs{background:var(--bad-bg);box-shadow:inset 0 0 0 2px var(--bad);color:var(--bad)}
.sq-dnf{background:var(--warn-bg);box-shadow:inset 0 0 0 2px var(--warn);color:var(--warn)}
a.sq:hover,a.sq:focus-visible{outline:2px solid var(--fg);outline-offset:2px}
.cp-nums{display:flex;flex-wrap:wrap;gap:6px 22px;font-size:14px;color:var(--muted);align-items:baseline}
.cp-nums b{color:var(--fg);font-size:20px;font-weight:600;margin-right:6px;letter-spacing:-.01em}
.cp-nums b.g{color:var(--good)} .cp-nums b.p{color:var(--tie)} .cp-nums b.r{color:var(--bad)} .cp-nums b.w{color:var(--warn)}
.cp-nsep{flex:0 0 1px;align-self:center;height:18px;background:#2c2c2c}
.cp-flow{list-style:none;margin:20px 0 0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:28px}
.cp-flow li{position:relative;border:1px solid #2c2c2c;border-radius:10px;padding:14px;background:#0e0e0e}
.cp-flow li:not(:last-child)::after{content:"";position:absolute;right:-21px;top:50%;width:14px;height:14px;border-top:2px solid #555;border-right:2px solid #555;transform:translateY(-50%) rotate(45deg) scale(.7)}
.cp-flow b{display:block;font-size:22px;font-weight:700;letter-spacing:-.02em;line-height:1.15}
.cp-flow span{display:block;color:var(--muted);font-size:13px;margin-top:6px;line-height:1.4}
.cp-flow li.end{border-color:var(--good);background:var(--good-bg)}
.cp-flow li.end b{color:var(--good)}
.cp-sec{padding:64px 0 0}
.cp-losslist{list-style:none;margin:16px 0 0;padding:0;border-top:1px solid var(--line)}
.bt .cp-losslist li a{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;align-items:baseline;padding:14px 4px;border-bottom:1px solid var(--line);color:inherit;text-decoration:none}
.cp-losslist li a:hover .cp-lt{text-decoration:underline}
.cp-lt{font-weight:500;min-width:0;overflow-wrap:anywhere}
.cp-lr{grid-column:2;min-width:0;overflow-wrap:anywhere;color:#e2e2e2;font-size:15px}
.cp-why{color:var(--muted);font-size:13.5px}
.cp-more{margin-top:14px}
.cp-more summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:10px;color:var(--muted);font-size:15px;padding:6px 0}
.cp-more summary::-webkit-details-marker{display:none}
.cp-more summary::before{content:"";width:7px;height:7px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(-45deg);transition:transform .15s}
.cp-more[open] summary::before{transform:rotate(45deg)}
.cp-more summary:hover{color:var(--fg)}
.pill.warn{background:var(--warn-bg);color:var(--warn)}
.cp-ev{color:var(--muted);font-size:14px;max-width:80ch;margin:0 0 12px}
@media (max-width:820px){.cp-flow{grid-template-columns:1fr;gap:22px}.cp-flow li:not(:last-child)::after{right:auto;left:50%;top:auto;bottom:-18px;transform:translateX(-50%) rotate(135deg) scale(.7)}}
@media (max-width:760px){.cp-sqs{grid-template-columns:repeat(10,minmax(0,1fr));gap:6px}}
@media (max-width:560px){.cp-nsep{display:none}}
@media (max-width:700px){
  .cp h1{font-size:28px}
  .cp-hero{padding-top:28px}
  .cp-score{padding:14px}
  .cp-sec{padding-top:48px}
}`;
