#!/usr/bin/env node
// Generates the static /backtests section of runsudo.dev from data/backtests/**.
// No dependencies. Run from the repo root: node scripts/build-backtests.mjs
//
// Every route gets a real index.html so GitHub Pages can serve it without routing:
//   backtests/index.html
//   backtests/<repo>/index.html                      (brief on the latest run, see brief.mjs)
//   backtests/<repo>/<run-id>/index.html
//   backtests/<repo>/<run-id>/patches/<ticket>.json  (both patches, for the run page's side panel)
//
// Tickets have no pages of their own: a ticket's link is its run page plus #<ticket>, which
// opens the side panel on that ticket (see run-grid.mjs).
//
// Runs are addressed by their harness run id (e.g. run-20260930-144322), which is unique,
// so several runs of one repo can land on the same day. The run's `date` is display only.
//
// All data is treated as untrusted: diffs, judge text and every other string are escaped.

import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderBrief } from './brief.mjs';
import { renderRunGrid } from './run-grid.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data', 'backtests');
const OUT = join(ROOT, 'backtests');
const SITE = 'https://runsudo.dev';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const VERDICTS = ['better', 'par', 'tie', 'worse', 'error'];
const VERDICT_LABEL = { better: 'Better', par: 'Par', tie: 'Tie', worse: 'Worse', error: 'Error' };

// Anything that is not better/par/tie/worse is displayed as an error (incl. no_patch).
// A tie is a judge panel split evenly between better and worse; like error, it is
// listed in counts only when a run has one.
const displayVerdict = (t) => (['better', 'par', 'tie', 'worse'].includes(t.verdict) ? t.verdict : 'error');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
function fmtShort(iso) {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
const dateMs = (iso) => Date.UTC(...iso.split('-').map((n, i) => Number(n) - (i === 1 ? 1 : 0)));

// Harness run ids look like run-YYYYMMDD-HHMMSS. The time part is used only to spread
// same-day runs along the chart's x-axis; the run's `date` field remains the date shown.
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function runTimeFraction(id) {
  const m = String(id || '').match(/^run-\d{8}-(\d{2})(\d{2})(\d{2})$/);
  if (!m) return 0.5;
  return (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) / 86400;
}
const runMs = (run) => dateMs(run.date) + runTimeFraction(run.id) * 86400000;
// Newest first: by date, then by id (ids sort chronologically within a day).
const byNewest = (a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

const pct = (num, den) => (den ? Math.round((num / den) * 100) : 0);

function readJSON(p) { return JSON.parse(readFileSync(p, 'utf8')); }
function writePage(relDir, html) {
  const dir = join(OUT, relDir);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
}

// ---------------------------------------------------------------------------
// Shared page chrome
// ---------------------------------------------------------------------------

function layout({ title, description, path, body, scripts = '', canonical, noindex = false, head = '', wrapClass = 'wrap' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">\n' : ''}<link rel="canonical" href="${SITE}${esc(canonical || path)}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/styles.css">
<script>document.documentElement.classList.add('js')</script>
${head}</head>
<body class="bt">
<div class="${wrapClass}">
  <nav>
    <a href="/" aria-label="sudo home"><img class="logo" src="/sudo-logo.png" alt="sudo" width="2092" height="752"></a>
    <div class="links"><a href="/backtests/" class="keep" aria-current="page">Backtests</a><a href="/#replay">How it works</a><a href="/#backtest">Request a backtest</a></div>
  </nav>
  <main>
${body}
  </main>
  <footer>
    <div class="row">
      <img class="logo" src="/sudo-logo.png" alt="sudo" width="2092" height="752">
      <div class="meta"><a href="https://runsudo.dev">runsudo.dev</a><a href="mailto:support@runsudo.dev">support@runsudo.dev</a><a href="/privacy/">Privacy policy</a><a href="/terms/">Terms of service</a></div>
    </div>
  </footer>
</div>
${scripts}
</body>
</html>
`;
}

function crumbs(items) {
  return '<p class="crumbs">' + items.map((it, k) => {
    const last = k === items.length - 1;
    const sep = k ? '<span aria-hidden="true">/</span>' : '';
    return sep + (last ? `<span aria-current="page">${esc(it.label)}</span>` : `<a href="${esc(it.href)}">${esc(it.label)}</a>`);
  }).join('') + '</p>';
}

function pill(verdict, lg = false) {
  return `<span class="pill ${verdict}${lg ? ' lg' : ''}">${VERDICT_LABEL[verdict]}</span>`;
}

function stackedBar(c, thin = false) {
  const total = c.better + c.par + (c.tie || 0) + c.worse + c.error || 1;
  const seg = (k) => (c[k] ? `<span class="b-${k}" style="width:${(c[k] / total) * 100}%"></span>` : '');
  const label = `${c.better} better, ${c.par} par, ${c.tie ? `${c.tie} tie, ` : ''}${c.worse} worse, ${c.error} error`;
  return `<div class="bar${thin ? ' thin' : ''}" role="img" aria-label="${esc(label)}">${seg('better')}${seg('par')}${seg('tie')}${seg('worse')}${seg('error')}</div>`;
}

function countsRow(c, withError = true) {
  const keys = VERDICTS.filter((k) => (k !== 'tie' || c.tie > 0) && (k !== 'error' || withError));
  return '<div class="counts">' + keys.map((k) => `<span class="${k}"><i></i>${c[k]} ${k}</span>`).join('') + '</div>';
}

const runUrl = (repo, run) => `/backtests/${repo.slug}/${run.id}/`;
// A ticket has no page of its own: its link opens the run page with that ticket's side panel.
const ticketUrl = (repo, run, t) => `${runUrl(repo, run)}#${t.number}`;
// Both patches for a ticket, fetched by the side panel when it opens.
const patchesUrl = (repo, run, t) => `${runUrl(repo, run)}patches/${t.number}.json`;

// ---------------------------------------------------------------------------
// Data loading and consistency checks
// ---------------------------------------------------------------------------

const index = readJSON(join(DATA, 'index.json'));
const warnings = [];

for (const repo of index.repos) {
  const seen = new Set();
  for (const run of repo.runs || []) {
    if (!run.id || !RUN_ID_RE.test(run.id)) throw new Error(`${repo.slug}: run dated ${run.date} has no usable "id" (got ${JSON.stringify(run.id)}); runs are addressed by id`);
    if (seen.has(run.id)) throw new Error(`${repo.slug}: run id ${run.id} appears twice in index.json`);
    seen.add(run.id);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(run.date))) throw new Error(`${repo.slug}/${run.id}: "date" must be YYYY-MM-DD (got ${JSON.stringify(run.date)})`);
  }
  repo.runs = (repo.runs || []).slice().sort(byNewest);
  for (const run of repo.runs) {
    const key = `${repo.slug}/${run.id}`;
    const file = join(DATA, repo.slug, run.id, 'tickets.json');
    run.ticketList = existsSync(file) ? readJSON(file) : null;
    // One-line summaries of the judge's reasoning, shown on the repo page (see brief.mjs).
    const reasonsFile = join(DATA, repo.slug, run.id, 'reasons.json');
    run.reasons = existsSync(reasonsFile) ? readJSON(reasonsFile) : {};
    // Every judge seat's vote and reasoning, and the judge tests (scripts/import-votes.mjs).
    const votesFile = join(DATA, repo.slug, run.id, 'votes.json');
    run.votes = existsSync(votesFile) ? readJSON(votesFile) : null;
    if (run.ticketList) {
      const numbers = new Set(run.ticketList.map((t) => String(t.number)));
      for (const n of Object.keys(run.reasons)) if (!numbers.has(n)) warnings.push(`${key}: reasons.json has #${n}, which is not in tickets.json`);
      for (const n of Object.keys(run.votes || {})) if (!numbers.has(n)) warnings.push(`${key}: votes.json has #${n}, which is not in tickets.json`);
    }
    if (run.ticketList) {
      const c = { better: 0, par: 0, tie: 0, worse: 0, error: 0 };
      for (const t of run.ticketList) c[displayVerdict(t)]++;
      for (const k of VERDICTS) {
        if ((run[k] ?? 0) !== c[k]) warnings.push(`${key}: index.json says ${k}=${run[k] ?? 0}, tickets.json has ${c[k]}; using tickets.json`);
      }
      if (run.tickets !== run.ticketList.length) warnings.push(`${key}: index.json says tickets=${run.tickets}, tickets.json has ${run.ticketList.length}; using tickets.json`);
      Object.assign(run, c, { tickets: run.ticketList.length });
    } else {
      const legacy = join(DATA, repo.slug, run.date, 'tickets.json');
      warnings.push(`${key}: no tickets.json at data/backtests/${key}/, run page will list no tickets${existsSync(legacy) ? ` (found one under the date folder ${run.date}; move it to ${run.id})` : ''}`);
      for (const k of VERDICTS) run[k] = run[k] ?? 0;
      const sum = VERDICTS.reduce((s, k) => s + run[k], 0);
      if (run.tickets !== sum) warnings.push(`${key}: counts sum to ${sum} but tickets=${run.tickets}`);
    }
    run.pct = pct(run.better, run.tickets);
  }
  // An unlisted run (`"unlisted": true`) gets its pages, but no listing: it is left out of
  // the repo's run list, its latest run, the chart and the overview, and its pages carry
  // noindex. Used for a run shared with one person by link, e.g. a hand-picked set of
  // one engineer's tickets that is not a random sample and must not move the chart.
  repo.unlisted = repo.runs.filter((r) => r.unlisted);
  repo.runs = repo.runs.filter((r) => !r.unlisted);
  repo.hidden = repo.runs.length === 0 && repo.unlisted.length > 0;
  repo.latest = repo.status !== 'pending' && repo.runs.length ? repo.runs[0] : null;
}
const listedRepos = index.repos.filter((r) => !r.hidden);

const featured = listedRepos.find((r) => r.latest) || null;

// ---------------------------------------------------------------------------
// Chart (inline SVG)
// ---------------------------------------------------------------------------

const PALETTE = ['#f5e900', '#8ab4f8', '#e39ad6', '#7fd1d1', '#f0b27a', '#b5a7f5', '#a8e05f', '#f06292', '#ff6f3c', '#4fd18b', '#26c6da', '#9575cd', '#d4a373', '#ef5350'];

function chart() {
  const series = listedRepos.filter((r) => r.runs.length).map((r, k) => ({ repo: r, color: PALETTE[k % PALETTE.length] }));
  const runDates = series.flatMap((s) => s.repo.runs.map((r) => r.date));
  const evDates = (index.events || []).map((e) => e.date);
  const all = [...runDates, ...evDates].map(dateMs);
  // Runs sit at their date plus the time of day from the run id, so two runs on one day
  // appear as two nearby points instead of one on top of the other.
  all.push(...series.flatMap((s) => s.repo.runs.map(runMs)));
  if (!all.length) return '<div class="pending">No runs yet.</div>';

  const DAY = 86400000;
  let min = Math.min(...all), max = Math.max(...all);
  const pad = Math.max(DAY, (max - min) * 0.12);
  min -= pad; max += pad;

  const W = 960, H = 340, ml = 64, mr = 26, mt = 62, mb = 42;
  const iw = W - ml - mr, ih = H - mt - mb;
  const x = (ms) => ml + ((ms - min) / (max - min)) * iw;
  const y = (p) => mt + ih - (p / 100) * ih;

  const parts = [];
  // y axis title
  parts.push(`<text class="axis title" transform="translate(14 ${mt + ih / 2}) rotate(-90)" text-anchor="middle">% marked better</text>`);
  // y grid + labels
  for (const p of [0, 25, 50, 75, 100]) {
    parts.push(`<line class="grid" x1="${ml}" x2="${W - mr}" y1="${y(p)}" y2="${y(p)}"/>`);
    parts.push(`<text class="axis" x="${ml - 8}" y="${y(p) + 4}" text-anchor="end">${p}%</text>`);
  }
  // x labels: unique run dates, thinned if crowded
  const uniq = [...new Set(runDates)].sort();
  const step = Math.ceil(uniq.length / 8);
  uniq.forEach((d, k) => {
    if (k % step) return;
    // Centre the label on noon, since points sit at their run's time of day.
    parts.push(`<text class="axis" x="${x(dateMs(d) + DAY / 2)}" y="${H - mb + 20}" text-anchor="middle">${fmtShort(d)}</text>`);
  });
  // events
  // Labels alternate between sitting above the plot and hanging inside it at
  // staggered heights, and swap sides of the line, so nearby events don't collide.
  const LEVELS = [mt - 14, mt + 24, mt + 60, mt + 96];
  (index.events || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((e, k) => {
    const ex = x(dateMs(e.date));
    const ly = LEVELS[k % LEVELS.length];
    const textW = e.label.length * 6.8 + 12;
    let side = k % 2 ? 'start' : 'end';
    if (side === 'end' && ex - textW < ml) side = 'start';
    if (side === 'start' && ex + textW > W - mr) side = 'end';
    const tx = side === 'start' ? ex + 8 : ex - 8;
    const bx = side === 'start' ? tx - 4 : tx - textW + 4;
    parts.push(`<line class="ev-line" x1="${ex}" x2="${ex}" y1="${mt - 4}" y2="${H - mb}"><title>${esc(fmtDate(e.date))}: ${esc(e.label)}</title></line>`);
    parts.push(`<rect class="ev-bg" x="${bx}" y="${ly - 11}" width="${textW}" height="16" rx="3"/>`);
    parts.push(`<text class="ev-label" x="${tx}" y="${ly}" text-anchor="${side}">${esc(e.label)}</text>`);
  });
  // lines and points
  for (const s of series) {
    const pts = s.repo.runs.slice().sort((a, b) => -byNewest(a, b));
    if (pts.length > 1) {
      parts.push(`<polyline class="line" stroke="${s.color}" points="${pts.map((r) => `${x(runMs(r))},${y(r.pct)}`).join(' ')}"/>`);
    }
    for (const r of pts) {
      const label = `${fmtDate(r.date)} · ${s.repo.name} · ${r.id}: ${r.pct}% better (${r.better} better, ${r.par} par, ${r.tie ? `${r.tie} tie, ` : ''}${r.worse} worse, ${r.error} error)${r.notes ? '. ' + r.notes : ''}`;
      parts.push(`<a href="${runUrl(s.repo, r)}" data-tip data-date="${esc(fmtDate(r.date))}" data-run="${esc(r.id)}" data-repo="${esc(s.repo.name)}" data-pct="${r.pct}" data-better="${r.better}" data-par="${r.par}" data-tie="${r.tie}" data-worse="${r.worse}" data-error="${r.error}" data-notes="${esc(r.notes || '')}"><circle class="hit" cx="${x(runMs(r))}" cy="${y(r.pct)}" r="16"/><circle class="pt" fill="${s.color}" cx="${x(runMs(r))}" cy="${y(r.pct)}" r="7"><title>${esc(label)}</title></circle></a>`);
    }
    // Two runs of one repo hours apart sit so close that their dots (r 7 + a 2.5 ring)
    // hide the line between them (litellm's 18 and 19 Oct runs): draw that short link
    // over the dots.
    for (let k = 1; k < pts.length; k++) {
      const [x1, y1, x2, y2] = [x(runMs(pts[k - 1])), y(pts[k - 1].pct), x(runMs(pts[k])), y(pts[k].pct)];
      if (Math.hypot(x2 - x1, y2 - y1) < 20) {
        parts.push(`<line class="line" stroke="${s.color}" pointer-events="none" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`);
      }
    }
  }


  return `<div class="chart" id="chart">
<div class="scroll"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Percentage of tickets judged better than the merged fix, per run and repo">
${parts.join('\n')}
</svg></div>
<div class="legend">${series.map((s) => `<span><i class="sw" style="background:${s.color}"></i>${esc(s.repo.slug)}</span>`).join('')}</div>
<p class="caption">Each point is one run on that repo's fixed ticket sample, placed at the day it ran; two runs on one day sit side by side. Dotted lines and text label any changes we made.</p>
<div class="tip" id="tip" role="status"></div>
</div>`;
}

const CHART_JS = `<script>
(function(){
  var c=document.getElementById('chart'),tip=document.getElementById('tip');if(!c||!tip)return;
  var cur=null;
  function show(a){
    var d=a.dataset;
    tip.innerHTML='<b>'+d.repo+'</b>'+d.date+' · '+d.pct+'% better'+(d.run?'<div class="muted small">'+d.run+'</div>':'')
      +'<div class="counts"><span class="better"><i></i>'+d.better+'</span><span class="par"><i></i>'+d.par+'</span>'+(+d.tie?'<span class="tie"><i></i>'+d.tie+'</span>':'')+'<span class="worse"><i></i>'+d.worse+'</span><span class="error"><i></i>'+d.error+'</span></div>'
      +(d.notes?'<div class="muted" style="margin-top:6px">'+d.notes+'</div>':'');
    var r=a.querySelector('circle.pt').getBoundingClientRect(),cr=c.getBoundingClientRect();
    tip.style.display='block';
    var left=r.left-cr.left+r.width/2-tip.offsetWidth/2;
    left=Math.max(8,Math.min(left,cr.width-tip.offsetWidth-8));
    var top=r.top-cr.top-tip.offsetHeight-12;if(top<4)top=r.bottom-cr.top+12;
    tip.style.left=left+'px';tip.style.top=top+'px';cur=a;
  }
  function hide(){tip.style.display='none';cur=null}
  c.addEventListener('mouseover',function(e){var a=e.target.closest&&e.target.closest('a[data-tip]');if(a)show(a)});
  c.addEventListener('mouseout',function(e){var a=e.target.closest&&e.target.closest('a[data-tip]');if(a)hide()});
  c.addEventListener('focusin',function(e){var a=e.target.closest&&e.target.closest('a[data-tip]');if(a)show(a)});
  c.addEventListener('focusout',hide);
  c.addEventListener('touchend',function(e){var a=e.target.closest&&e.target.closest('a[data-tip]');if(!a)return;if(cur!==a){e.preventDefault();show(a)}},{passive:false});
  document.addEventListener('touchstart',function(e){if(!e.target.closest||!e.target.closest('#chart'))hide()},{passive:true});
})();
</script>`;

// ---------------------------------------------------------------------------
// Page 1: overview
// ---------------------------------------------------------------------------

function overviewPage() {
  const chartTitle = 'Our progress:';

  const verdictCards = `<div class="verdicts">
  <div class="vcard better">${pill('better')}<p>Our patch passes the full test suite and the judge preferred it to the merged fix.</p></div>
  <div class="vcard par">${pill('par')}<p>Both are equally good.</p></div>
  <div class="vcard tie">${pill('tie')}<p>The judges split evenly: half preferred our patch, half the merged fix.</p></div>
  <div class="vcard worse">${pill('worse')}<p>The merged fix was better, or our patch broke a test that passed before. We show every one.</p></div>
  <div class="vcard error">${pill('error')}<p>The harness couldn't finish the ticket. Counted in the total, never dropped.</p></div>
</div>`;

  const rows = listedRepos.map((repo) => {
    const href = `/backtests/${repo.slug}/`;
    const r = repo.latest;
    if (!r) {
      return `<tr class="link"><td class="title"><a href="${href}">${esc(repo.name)}</a></td><td class="muted">${esc((repo.languages || []).join(', '))}</td><td colspan="3" class="muted">Rerun scheduled</td></tr>`;
    }
    return `<tr class="link"><td class="title"><a href="${href}">${esc(repo.name)}</a></td><td class="muted">${esc((repo.languages || []).join(', '))}</td><td class="id"><a href="${runUrl(repo, r)}">${fmtDate(r.date)}</a></td><td>${stackedBar(r, true)}${countsRow(r, r.error > 0)}</td><td class="num">${r.pct}%</td></tr>`;
  }).join('\n');

  const body = `
<div class="intro">
  <h1 class="big">How Our Software Factory Compares</h1>
  <p class="lead">We replay real, already-fixed GitHub issues from public repos. Our software factory gets the issue and the code as it was before the fix, works in an isolated container with the network locked down, and never sees the real fix. A blind judge then compares our patch to the one maintainers merged, labelled only A and B.</p>
</div>

<section class="first">
  <h2>${chartTitle}</h2>
  ${chart()}
</section>

<section>
  <h2>How to read a verdict</h2>
  ${verdictCards}
</section>

<section>
  <h2>Repos</h2>
  <div class="tablewrap"><table class="table">
    <thead><tr><th>Repo</th><th>Language</th><th>Latest run</th><th>Better · par · worse</th><th class="num">% better</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table></div>
</section>`;

  return layout({
    title: 'Backtests — sudo',
    description: 'Public results of replaying real, already-fixed GitHub issues: every repo, every run, every ticket, with the verdict and both patches.',
    path: '/backtests/',
    body,
    scripts: CHART_JS,
  });
}

// ---------------------------------------------------------------------------
// Page 2: repo / run
// ---------------------------------------------------------------------------

// The run page: breadcrumbs, the repo name, then one tile per ticket. A tile opens a side panel
// with every judge's vote, both patches and the judge tests (scripts/run-grid.mjs).
function runPage(repo, run, { isRepoPage }) {
  const crumbItems = [{ label: 'Backtests', href: '/backtests/' }];
  if (isRepoPage || !run) crumbItems.push({ label: repo.slug });
  else crumbItems.push({ label: repo.slug, href: `/backtests/${repo.slug}/` }, { label: run.id });

  const header = `
${crumbs(crumbItems)}
<h1>${esc(repo.name)}</h1>`;

  if (!run) {
    const body = `${header}
<section><div class="pending">No valid run yet. Rerun scheduled.</div></section>`;
    return layout({ title: `${repo.name} backtests — sudo`, description: `Backtest results for ${repo.name}.`, path: `/backtests/${repo.slug}/`, body });
  }

  let grid = '<section><div class="pending">Ticket details for this run are not published yet.</div></section>';
  let head = '', scripts = '';
  if ((run.ticketList || []).length) {
    const g = renderRunGrid({ run, repoName: repo.slug, ticketHref: (t) => ticketUrl(repo, run, t), patchesHref: (t) => patchesUrl(repo, run, t) });
    grid = g.html;
    head = `<style>${g.css}</style>\n`;
    scripts = g.js;
  }

  return layout({
    title: `${repo.name} · ${fmtDate(run.date)} — sudo backtests`,
    description: `${run.better} of ${run.tickets} tickets judged better than the merged fix on ${repo.name}, run ${fmtDate(run.date)}.`,
    path: isRepoPage ? `/backtests/${repo.slug}/` : runUrl(repo, run),
    canonical: runUrl(repo, run),
    body: `${header}${grid}`,
    head,
    scripts,
    noindex: !!run.unlisted,
  });
}

// Every listed run of a repo, newest first, in the overview table's style.
function runsTable(repo) {
  const rows = repo.runs.map((r) => `<tr class="link"><td class="id"><a href="${runUrl(repo, r)}">${fmtDate(r.date)}</a></td><td>${stackedBar(r, true)}${countsRow(r, r.error > 0)}</td><td class="num">${r.pct}%</td></tr>`).join('\n');
  return `<div class="tablewrap"><table class="table">
    <thead><tr><th>Run</th><th>Better · par · worse</th><th class="num">% better</th></tr></thead>
    <tbody>
${rows}
    </tbody>
  </table></div>`;
}

// The repo page: a short brief on the latest listed run (scripts/brief.mjs). The full
// run list and every ticket table live on the run pages it links to.
function repoPage(repo) {
  const run = repo.latest;
  if (!run || !(run.ticketList || []).length) return runPage(repo, run, { isRepoPage: true });
  const b = renderBrief({
    repo, run, reasons: run.reasons,
    url: (r, t) => (t ? ticketUrl(repo, r, t) : runUrl(repo, r)),
    runsTable: runsTable(repo),
  });
  return layout({
    title: b.title,
    description: b.description,
    path: `/backtests/${repo.slug}/`,
    body: b.body,
    head: `<style>${b.css}</style>\n`,
    wrapClass: 'wrap cp',
  });
}

// Old URLs that now live elsewhere. Each gets a small page that sends the reader on.
const REDIRECTS = [
  ['opencode/brief', '/backtests/opencode/'], // the brief prototype, now the opencode repo page
];
function redirectPage(to) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Moved — sudo backtests</title>
<meta name="robots" content="noindex">
<link rel="canonical" href="${SITE}${esc(to)}">
<meta http-equiv="refresh" content="0; url=${esc(to)}">
</head>
<body><p>This page has moved to <a href="${esc(to)}">${esc(SITE + to)}</a>.</p></body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

rmSync(OUT, { recursive: true, force: true });
let pages = 0;

writePage('', overviewPage()); pages++;

for (const repo of index.repos) {
  if (!repo.hidden) { writePage(repo.slug, repoPage(repo)); pages++; }
  // An unlisted run's page lists only itself, so it never links to the public runs.
  const views = [...repo.runs.map((run) => [repo, run]), ...repo.unlisted.map((run) => [{ ...repo, runs: [run] }, run])];
  for (const [view, run] of views) {
    writePage(`${repo.slug}/${run.id}`, runPage(view, run, { isRepoPage: false })); pages++;
    // Both patches per ticket for the run page's side panel, fetched when a ticket is opened.
    const tickets = run.ticketList || [];
    if (tickets.length) mkdirSync(join(OUT, repo.slug, run.id, 'patches'), { recursive: true });
    for (const t of tickets) {
      writeFileSync(join(OUT, repo.slug, run.id, 'patches', `${t.number}.json`),
        JSON.stringify({ ours: t.patches?.ours ?? '', merged: t.patches?.merged ?? '' }));
    }
  }
}

for (const [from, to] of REDIRECTS) { writePage(from, redirectPage(to)); pages++; }

for (const w of warnings) console.warn('warning:', w);
console.log(`Wrote ${pages} pages to ${OUT}`);
