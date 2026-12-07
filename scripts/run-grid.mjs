// The run page's ticket grid and side panel (drawer): one tile per ticket, coloured by who the
// judges preferred. Clicking a tile opens the drawer with every judge's vote and reasoning, the
// stats, both patches and the judge tests. Layout and wording follow
// report-prototypes/01-editorial-drawer.html.
//
// Tickets have no pages of their own. Each tile links to the run page with the ticket number as
// the hash (…/run-id/#11223); opening that URL opens the drawer on that ticket and highlights its
// tile, and the hash follows the drawer as it opens, steps and closes. Patches are not inlined
// (they run to megabytes on some repos); the drawer fetches patches/<ticket>.json when opened.

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Titles may carry `code` spans; nothing else from the title is rendered as markup.
const titleHtml = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');

const OUTCOME = { better: 'won', worse: 'lost', tie: 'tied', par: 'tied' };
const outcomeOf = (t) => OUTCOME[t.verdict] || 'nj';

function diffStats(diff) {
  let a = 0, d = 0;
  for (const l of String(diff ?? '').split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) a++;
    else if (l.startsWith('-')) d++;
  }
  return { a, d };
}

// Judges see the patches blind as "Patch A" and "Patch B". On the page, each letter is replaced
// with whose fix it was: "Sudo's fix" and "<repo>'s fix" (possessive "A's" becomes "Sudo's").
// Code spans are never touched, nor letters that are part of code (A=, A[, A|B, A-b), and an "A"
// opening a sentence is replaced only when the next word reads as a verb or adverb ("A adds",
// "A also"), so "A user following the issue…" keeps its article.
const VERBISH = new Set(['is', 'was', 'are', 'also', 'only', 'still', 'would', 'could', 'should', 'must', 'can', 'cannot', 'will', 'does', 'did', 'has', 'had', 'put', 'went', 'got', 'gave', 'left', 'kept', 'took', 'made', 'never', 'then', 'instead', 'not', 'via', 'with', 'and', 'or', 'but', 'for', 'on', 'in', 'by', 'under', 'because', 'while', 'therefore', 'too', 'alone', 'both', 'reads', 'set', 'hit', 'cut', 'fails', 'failing', 'leaving', 'passing', 'missing', 'doing', 'adding', 'using', 'keeping',
  'wrote', 'rewrote', 'chose', 'took', 'broke', 'built', 'lost', 'won', 'doesn', 'isn', 'didn', 'wasn', 'hasn', 'can', 'wouldn', 'shouldn']);
const COMPARATIVE = new Set(['better', 'more', 'far', 'much', 'slightly', 'clearly']);
const ARTICLE_NOUNS = new Set(['pass', 'process', 'class', 'access', 'loss', 'mess', 'success', 'bypass', 'address', 'stress', 'miss', 'boss', 'glass', 'gloss', 'progress', 'regress']);
function verbish(w) {
  if (!w) return true; // punctuation or end of text follows: it's the patch
  if (/^[A-Z]/.test(w)) return false; // "A UID FETCH…": an acronym after an article
  if (!/^[a-z]/.test(w)) return true;
  if (VERBISH.has(w)) return true;
  if (/[^s]s$/.test(w) && !ARTICLE_NOUNS.has(w)) return true; // adds, resolves, wins
  return false;
}
export function nameFixes(text, patchA, repo) {
  const ours = patchA === 'ours' ? 'A' : 'B';
  const name = (letter, poss) => (letter === ours ? (poss ? 'Sudo’s' : 'Sudo’s fix') : (poss ? `${repo}’s` : `${repo}’s fix`));
  const prose = (s) => s
    .replace(/\b[Pp]atch(?:es)? ([AB]) and \b(?:[Pp]atch )?([AB])\b(?![=\[|(-])/g, (_, x, y) => `${name(x)} and ${name(y)}`)
    .replace(/(^|[^\w`=|\[-])(?:[Pp]atch\s+)?([AB])(['’]s)\b/g, (_, pre, l) => pre + name(l, true))
    .replace(/(^|[^\w`=|\[\-.])[Pp]atch\s+([AB])\b(?![=\[|(-])/g, (_, pre, l) => pre + name(l))
    .replace(/([^\n]{0,4})\b([AB])\b(?![=\[|(\-'’<>\/]|,\S)(\s+([\w-]+))?/g, (m, pre, l, rest, w, off, all) => {
      if (/[\w=|\[\-.<>\/,]$/.test(pre)) return m;
      const at = off + pre.length;
      const before = (at < 16 ? '\n' : '') + all.slice(Math.max(0, at - 16), at);
      if (l === 'A') {
        const start = /(^|[.!?:;]\s+|\n\s*(?:[-*]\s+|\d+[.)]\s+)?|\*\*\s*)$/.test(before);
        const next2 = (all.slice(at + m.length - pre.length).match(/^\s+([\w-]+)/) || [])[1];
        // An adverb or comparative counts only when a verb follows: "A clearly fixes" is the
        // patch, "A locally mirrored counter" is an article.
        const qualifier = COMPARATIVE.has(w) || /ly$/.test(w || '');
        if (start && (qualifier ? !verbish(next2) : !verbish(w))) return m;
      }
      return pre + name(l) + (rest || '');
    })
    .replace(/fix fix(es|ed)\b/g, 'fix solv$1');
  // Some issues name their own things A and B (agents "A->B", turn pairs "A,A then B,B"). There a
  // bare letter may not be a patch, so only the explicit "Patch A"/"A's" forms are replaced.
  const namesClash = /\b[AB](?:->|<->|,[AB]\b|\/[AB]\b)|\b(?:start|end|agent|node|model|class|type) [AB]\b/.test(String(text).replace(/`+[^`]*`+/g, ''));
  const patchOnly = (s) => s
    .replace(/\b[Pp]atch ([AB])(['’]s)\b/g, (_, l) => name(l, true))
    .replace(/\b[Pp]atch ([AB])\b/g, (_, l) => name(l));
  // Leave `code` untouched: transform only the text between backtick spans.
  return String(text).split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : (namesClash ? patchOnly(part) : prose(part)))).join('');
}

const ERROR_TEXT = {
  no_patch: 'Sudo produced no patch, so there was nothing to judge.',
  'no-patch': 'Sudo produced no patch, so there was nothing to judge.',
};

/**
 * @param {object} o
 * @param {object} o.run        index.json run entry with ticketList, reasons, votes and judge
 * @param {(t) => string} o.ticketHref   link that opens a ticket's drawer (the run page + #number)
 * @param {(t) => string} o.patchesHref  URL of the ticket's patches JSON
 * @returns {{ html: string, css: string, js: string }}
 */
export function renderRunGrid({ run, repoName, ticketHref, patchesHref }) {
  // Swap the blind labels for names; keep a note of the labels only where a bare letter remains.
  const named = (v) => {
    const reasoning = nameFixes(v.reasoning, v.patch_a, repoName);
    const left = reasoning.split(/(`+[^`]*`+)/).some((p, i) => !(i % 2) && /(^|[\s(])[AB](['’]s)?([\s,.;:)]|$)/.test(p));
    return { ...v, reasoning, ...(left ? { labels_left: true } : {}) };
  };
  const panel = run.judge === 'panel';
  const votesFile = run.votes || {};
  const reasons = run.reasons || {};
  const tickets = (run.ticketList || []).map((t) => {
    const n = String(t.number);
    const outcome = outcomeOf(t);
    const href = ticketHref(t);
    const imported = votesFile[n];
    // Seat-by-seat votes come from votes.json. A single-judge run has one vote: the published one.
    // A panel run without votes.json shows only the published reasoning, with no count.
    let votes = imported ? imported.votes : [];
    let counted = !!imported;
    if (!imported && !panel && t.judge?.reasoning && outcome !== 'nj') {
      votes = [{ seat: 1, vote: { won: 'ours', lost: 'theirs', tied: 'tie' }[outcome], patch_a: String(t.judge.agent_is).toUpperCase() === 'B' ? 'theirs' : 'ours', reasoning: t.judge.reasoning }];
      counted = true;
    }
    if (!imported && panel && t.judge?.reasoning && outcome !== 'nj') {
      votes = [{ seat: null, vote: { won: 'ours', lost: 'theirs', tied: 'tie' }[outcome], patch_a: String(t.judge.agent_is).toUpperCase() === 'B' ? 'theirs' : 'ours', reasoning: t.judge.reasoning }];
    }
    votes = votes.map(named);
    return {
      n, outcome, href,
      patches: patchesHref(t),
      title: t.title || '',
      titleHtml: titleHtml(t.title || ''),
      issue_url: t.issue_url || '',
      pr: t.pr ?? '', pr_url: t.pr_url || '',
      one_line: reasons[n] || '',
      solve_min: Number.isFinite(t.solve?.duration_s) ? Math.max(1, Math.round(t.solve.duration_s / 60)) : null,
      tests: t.tests ? { passed: t.tests.passed ?? 0, skipped: t.tests.skipped ?? 0, total: t.tests.total ?? 0, new_failures: t.tests.new_failures ?? 0 } : null,
      ours: diffStats(t.patches?.ours),
      merged: diffStats(t.patches?.merged),
      has_patch: !!String(t.patches?.ours ?? '').trim(),
      votes, counted, panel,
      judge_tests: imported?.tests || null,
      error: outcome === 'nj' ? (ERROR_TEXT[t.verdict] || (t.error ? String(t.error) : 'The harness couldn’t finish this ticket, so it wasn’t judged. It counts as an error in the run total.')) : '',
    };
  });

  const C = { won: 0, tied: 0, lost: 0, nj: 0 };
  for (const t of tickets) C[t.outcome]++;
  const allCounted = tickets.filter((t) => t.outcome !== 'nj').every((t) => t.counted && t.votes.length === 4);

  const filters = [['all', `All ${tickets.length}`], ['won', `Sudo ${C.won}`], ['tied', `Tie ${C.tied}`], ['lost', `Engineer ${C.lost}`]]
    .concat(C.nj ? [['nj', `Not judged ${C.nj}`]] : [])
    .map(([f, label]) => `<button type="button" data-f="${f}" aria-pressed="${f === 'all'}">${esc(label)}</button>`).join('');

  const LONG = { won: 'Sudo preferred', tied: 'Tie or split vote', lost: 'Your engineer’s fix preferred', nj: 'Not judged' };
  const tiles = tickets.map((t) => `<a class="rp-tile ${t.outcome}" href="${esc(t.href)}" data-n="${esc(t.n)}" aria-label="${esc(`#${t.n}: ${t.title}. ${LONG[t.outcome]}`)}"><span class="tk"><span>#${esc(t.n)}</span></span><span class="tt">${t.titleHtml}</span></a>`).join('');

  const note = allCounted
    ? 'One tile per ticket. Click any tile for all four verdicts, both patches and the tests.'
    : panel
      ? 'One tile per ticket. Click any tile for the judges’ verdict, both patches and the tests.'
      : 'One tile per ticket. Click any tile for the judge’s verdict, both patches and the tests.';

  const html = `
<section class="rp-sec" aria-labelledby="rp-grid-h">
  <div class="rp-sechead">
    <div style="flex:1 1 100%"><h2 id="rp-grid-h">Every judged ticket</h2><p class="rp-secnote">${note}</p></div>
    <div class="rp-filters" id="rp-filters" role="group" aria-label="Filter tiles">${filters}</div>
  </div>
  <div class="rp-tiles" id="rp-tiles">${tiles}</div>
  <div class="rp-legend">
    <span><i class="sw won"></i>Sudo preferred</span>
    <span><i class="sw tied"></i>Tie or split vote</span>
    <span><i class="sw lost"></i>Your engineer's fix preferred</span>${C.nj ? '\n    <span><i class="sw nj"></i>Not judged</span>' : ''}
  </div>
</section>
<div class="rp-scrim" id="rp-scrim"></div>
<aside class="rp-drawer" id="rp-drawer" role="dialog" aria-modal="true" aria-labelledby="rp-d-title" aria-hidden="true" tabindex="-1">
  <div class="rp-dbar">
    <span class="pos" id="rp-d-pos"></span>
    <span class="kbdhint">← → <span class="kbd">esc</span></span>
    <button class="rp-ibtn" id="rp-d-prev" type="button" aria-label="Previous ticket"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 3 5 8l5 5"/></svg></button>
    <button class="rp-ibtn" id="rp-d-next" type="button" aria-label="Next ticket"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 3 5 5-5 5"/></svg></button>
    <button class="rp-ibtn" id="rp-d-close" type="button" aria-label="Close"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3.5 3.5l9 9m0-9-9 9"/></svg></button>
  </div>
  <div class="rp-dbody" id="rp-d-body"></div>
</aside>
<script type="application/json" id="rp-data">${JSON.stringify({ repo: repoName, tickets }).replace(/</g, '\\u003c')}</script>`;

  return { html, css: CSS, js: `<script>${JS}</script>` };
}

const CSS = `
body.rp-locked{overflow:hidden}
.rp-sec{padding:28px 0 0}
.bt section.rp-sec{padding:28px 0 0}
.rp-sechead{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:10px 16px;margin:0 0 16px}
.bt .rp-sechead h2{font-size:clamp(22px,2.3vw,28px);letter-spacing:-.02em;font-weight:600;line-height:1.2;margin:0}
.rp-secnote{color:var(--muted);font-size:14px;margin:6px 0 0}
.rp-filters{display:flex;flex-wrap:wrap;gap:6px}
html:not(.js) .rp-filters{display:none}
.rp-filters button{background:#0d0d0d;border:1px solid var(--line);color:var(--muted);border-radius:999px;padding:4px 11px;font-family:var(--mono);font-size:12px;cursor:pointer}
.rp-filters button[aria-pressed="true"]{color:var(--fg);border-color:#555}

.rp-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(172px,1fr));gap:10px}
@media (max-width:420px){.rp-tiles{grid-template-columns:1fr 1fr;gap:8px}}
.bt a.rp-tile{position:relative;display:flex;flex-direction:column;gap:8px;text-align:left;border:0;border-radius:10px;padding:12px 12px 11px;cursor:pointer;min-height:118px;transition:transform .12s,opacity .2s,box-shadow .12s;text-decoration:none}
.bt a.rp-tile:hover{transform:translateY(-2px)}
.rp-tile[hidden]{display:none!important}
.bt a.rp-tile.won{background:var(--good);color:#0b1a11}
.bt a.rp-tile.tied{background:var(--tie);color:#14102a}
.bt a.rp-tile.lost{background:var(--bad-bg);box-shadow:inset 0 0 0 2px var(--bad);color:var(--bad)}
.bt a.rp-tile.nj{background:var(--par-bg);box-shadow:inset 0 0 0 2px #555;color:var(--par)}
.rp-tile .tk{font-family:var(--mono);font-size:12px;font-weight:600;opacity:.85;display:flex;justify-content:space-between;gap:6px}
.rp-tile .tt{font-size:13.5px;font-weight:500;line-height:1.3;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;flex:1;overflow-wrap:anywhere}
.rp-tile .tt code{font-family:var(--mono);font-size:.92em}
.rp-tile.lost .tt{color:#f6d0cc}
.rp-tile.nj .tt{color:#d6d6d6}
.rp-tile:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
/* The open ticket's tile sits above the scrim, so it stays lit while every other tile is dimmed. */
.bt a.rp-tile.rp-sel{z-index:41;transform:none;outline:2px solid var(--accent);outline-offset:3px}
@media (max-width:420px){.bt a.rp-tile{min-height:104px;padding:10px}.rp-tile .tt{font-size:13px}}
.rp-legend{display:flex;flex-wrap:wrap;gap:6px 18px;align-items:center;font-size:12.5px;color:var(--muted);margin:14px 0 0}
.rp-legend span{display:inline-flex;align-items:center;gap:7px}
.rp-legend .sw{width:14px;height:14px;border-radius:3px;display:inline-block}
.rp-legend .sw.won{background:var(--good)} .rp-legend .sw.tied{background:var(--tie)} .rp-legend .sw.lost{background:var(--bad-bg);box-shadow:inset 0 0 0 2px var(--bad)} .rp-legend .sw.nj{background:var(--par-bg);box-shadow:inset 0 0 0 2px #555}

.rp-dots{display:inline-flex;gap:3px}
.rp-dots i{width:12px;height:12px;border-radius:50%;display:block}
.rp-dots i.c-ours{background:var(--good)} .rp-dots i.c-theirs{background:var(--bad)} .rp-dots i.c-tie{background:var(--tie)}

.rp-scrim{position:fixed;inset:0;background:rgba(0,0,0,.6);opacity:0;pointer-events:none;transition:opacity .2s;z-index:40}
.rp-scrim.on{opacity:1;pointer-events:auto}
.rp-drawer{position:fixed;top:0;right:0;bottom:0;width:var(--rp-dw);background:#0c0c0c;border-left:1px solid #2e2e2e;z-index:41;transform:translateX(102%);visibility:hidden;transition:transform .24s cubic-bezier(.2,.8,.2,1),visibility 0s linear .24s;display:flex;flex-direction:column;box-shadow:-24px 0 60px rgba(0,0,0,.5);font-size:16px;line-height:1.55}
.rp-drawer.on{transform:none;visibility:visible;transition:transform .24s cubic-bezier(.2,.8,.2,1)}
@media (max-width:700px){.rp-drawer{width:100vw;border-left:0}}
/* Wide screens: the drawer sits beside the page instead of over it. The page makes room on the
   right, so the grid reflows into fewer columns and the open ticket's tile is never covered. */
:root{--rp-dw:min(780px,92vw)}
@media (min-width:1100px){
  :root{--rp-dw:min(780px,56vw)}
  body.bt{transition:padding-right .24s cubic-bezier(.2,.8,.2,1)}
  body.rp-split{padding-right:var(--rp-dw)}
  body.rp-split .rp-drawer{box-shadow:none}
  /* No scrim beside the page, so the other tiles are dimmed directly (hover brings one back). */
  body.rp-split a.rp-tile:not(.rp-sel){opacity:.18}
  body.rp-split a.rp-tile:not(.rp-sel):hover,body.rp-split a.rp-tile:not(.rp-sel):focus-visible{opacity:.7}
}
@media (min-width:1100px) and (prefers-reduced-motion:reduce){body.bt{transition:none}}
@media (prefers-reduced-motion:reduce){.rp-drawer,.rp-scrim,.bt a.rp-tile{transition:none}}
.rp-drawer:focus{outline:none}
.rp-dbar{display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--line);flex:none}
.rp-dbar .pos{font-family:var(--mono);font-size:12px;color:var(--muted);margin-right:auto}
.rp-dbar .kbdhint{font-family:var(--mono);font-size:11px;color:var(--muted)}
.rp-dbar .kbd{font-family:var(--mono);font-size:11px;color:var(--muted);border:1px solid #2e2e2e;border-radius:4px;padding:0 5px;margin-left:4px}
@media (max-width:560px){.rp-dbar .kbdhint{display:none}}
.rp-ibtn{width:32px;height:32px;display:inline-flex;align-items:center;justify-content:center;border:1px solid #2e2e2e;background:#0d0d0d;border-radius:8px;cursor:pointer;color:var(--fg);padding:0}
.rp-ibtn:hover{border-color:#4a4a4a}
.rp-ibtn:disabled{opacity:.35;cursor:default}
.rp-ibtn svg{width:16px;height:16px}
.rp-dbody{overflow-y:auto;overflow-x:hidden;padding:22px 24px 40px;flex:1;overscroll-behavior:contain}
@media (max-width:560px){.rp-dbody{padding:18px 16px 40px}}
.rp-dmeta{display:flex;flex-wrap:wrap;gap:6px 14px;font-family:var(--mono);font-size:12.5px;color:var(--muted)}
.rp-dmeta a{color:var(--fg);text-decoration:underline;text-decoration-color:#444;text-underline-offset:3px}
.rp-dmeta a:hover{text-decoration-color:var(--fg)}
.bt .rp-dtitle{font-size:clamp(21px,2.6vw,26px);line-height:1.22;letter-spacing:-.02em;font-weight:600;margin:10px 0 0;overflow-wrap:anywhere;max-width:none}
.rp-dtitle code{font-family:var(--mono);font-size:.88em}
.rp-consensus{margin-top:20px;border:1px solid var(--line);border-radius:12px;padding:16px 18px;background:#0d0d0d;border-top:3px solid var(--line)}
.rp-consensus.won{border-top-color:var(--good)} .rp-consensus.tied{border-top-color:var(--tie)} .rp-consensus.lost{border-top-color:var(--bad)} .rp-consensus.nj{border-top-color:#777}
.rp-consensus .row{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}
.rp-consensus .big{font-size:20px;font-weight:600;letter-spacing:-.015em}
.rp-consensus .big.won{color:var(--good)} .rp-consensus .big.tied{color:var(--tie)} .rp-consensus .big.lost{color:var(--bad)} .rp-consensus .big.nj{color:var(--par)}
.rp-consensus .tally{font-family:var(--mono);font-size:12px;color:var(--muted)}
.rp-consensus p{margin:10px 0 0;font-size:15px;color:#dcdcdc}
.rp-pill{display:inline-block;padding:3px 10px;border-radius:999px;font-family:var(--mono);font-size:12px;line-height:1.4;white-space:nowrap}
.rp-pill.ours{background:var(--good-bg);color:var(--good)} .rp-pill.theirs{background:var(--bad-bg);color:var(--bad)} .rp-pill.tie{background:var(--tie-bg);color:var(--tie)}
.rp-pill.PASS{background:var(--good-bg);color:var(--good)} .rp-pill.FAIL{background:var(--bad-bg);color:var(--bad)} .rp-pill.NONE{background:var(--par-bg);color:var(--par)}

.rp-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-top:14px}
.rp-stats>div{background:#0d0d0d;padding:12px 14px;min-width:0}
.rp-stats .sk{font-family:var(--mono);font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.rp-stats .sv{font-size:17px;font-weight:600;margin-top:3px;letter-spacing:-.01em}
.rp-stats .sd{font-size:12.5px;color:var(--muted);font-family:var(--mono);margin-top:2px;overflow-wrap:anywhere}
.rp-stats .sd a{color:var(--fg);text-decoration:underline;text-decoration-color:#444;text-underline-offset:3px}
.rp-drawer .a{color:var(--add)} .rp-drawer .r{color:var(--del)}
.rp-stats .sv.okc{color:var(--good)} .rp-stats .sv.badc{color:var(--bad)}
@media (max-width:640px){.rp-stats{grid-template-columns:1fr 1fr}}

.rp-dsec{margin-top:30px}
.rp-dsec h3{font-family:var(--mono);font-size:12px;color:var(--muted);letter-spacing:.04em;text-transform:uppercase;font-weight:500;margin:0 0 10px;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
.rp-dsec h3 button{background:none;border:0;color:var(--muted);font-family:var(--mono);font-size:12px;cursor:pointer;text-transform:none;letter-spacing:0;padding:0}
.rp-dsec h3 button:hover{color:var(--fg)}
.rp-judges{display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.rp-judge{min-width:0;border:1px solid var(--line);border-radius:10px;background:#0d0d0d;border-left:3px solid var(--line)}
.rp-judge.ours{border-left-color:var(--good)} .rp-judge.theirs{border-left-color:var(--bad)} .rp-judge.tie{border-left-color:var(--tie)}
.rp-judge summary{list-style:none;cursor:pointer;display:flex;align-items:center;flex-wrap:wrap;gap:6px 12px;padding:11px 14px}
.rp-judge summary::-webkit-details-marker{display:none}
.rp-judge summary::before{content:"";width:7px;height:7px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:rotate(-45deg);transition:transform .15s;flex:none}
.rp-judge[open] summary::before{transform:rotate(45deg)}
.rp-judge .jn{font-weight:600;font-size:14.5px}
.rp-judge .jx{margin-left:auto;font-size:13px;color:var(--muted);flex:1 1 220px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:right}
.rp-judge[open] .jx{display:none}
@media (max-width:560px){.rp-judge .jx{display:none}}
.rp-judge .jb{padding:0 16px 14px 34px;font-size:15px;line-height:1.62;color:#e4e4e4}
.rp-judge .jb p{margin:0 0 10px}
.rp-judge .jb p:last-child{margin:0}
.rp-judge .map{font-size:12.5px;color:var(--muted);margin:0 0 10px;font-family:var(--mono)}
@media (max-width:560px){.rp-judge .jb{padding:0 14px 14px 14px}}

.rp-tabs{display:flex;gap:2px;border-bottom:1px solid var(--line);overflow-x:auto}
.rp-tabs button{background:none;border:0;border-bottom:2px solid transparent;padding:9px 12px;font-size:14px;color:var(--muted);cursor:pointer;white-space:nowrap;margin-bottom:-1px}
.rp-tabs button[aria-selected="true"]{color:var(--fg);border-bottom-color:var(--accent)}
.rp-tabs button small{font-family:var(--mono);font-size:11.5px;margin-left:6px}
.rp-tabpanel{padding-top:14px}
.rp-ph{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px 12px;font-size:13.5px;color:var(--muted);margin:0 0 10px}
.rp-ph a{color:var(--fg);text-decoration:underline;text-decoration-color:#444;text-underline-offset:3px}
.rp-drawer .diff{border:1px solid var(--line);border-radius:10px;background:#0d0d0d;max-height:520px}
.rp-drawer .diff .a{color:var(--add);background:var(--add-bg)} .rp-drawer .diff .r{color:var(--del);background:var(--del-bg)}
.rp-jt{width:100%;border-collapse:collapse;font-size:13.5px}
.rp-jt th{font-family:var(--mono);font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;font-weight:500;text-align:left;padding:8px 10px;border-bottom:1px solid var(--line)}
.rp-jt td{padding:10px;border-bottom:1px solid var(--line);vertical-align:top}
.rp-jt td.n{font-family:var(--mono);font-size:12.5px;overflow-wrap:anywhere}
.rp-jt td.c,.rp-jt th.c{text-align:center;white-space:nowrap}
@media (max-width:560px){
  .rp-jt thead{display:none}
  .rp-jt tr{display:grid;grid-template-columns:repeat(3,auto);gap:6px 10px;padding:10px 0;border-bottom:1px solid var(--line);justify-content:start}
  .rp-jt td{border:0;padding:0}
  .rp-jt td.n{grid-column:1/-1}
  .rp-jt td.c::before{content:attr(data-l) " ";font-family:var(--mono);font-size:11px;color:var(--muted)}
}
.rp-explain{font-size:13px;color:var(--muted);margin:12px 0 0}
.rp-njbox{margin-top:20px;font-size:15px;color:var(--muted)}
`;

// The drawer. Plain ES5 so it runs anywhere the rest of the site does.
const JS = `
(function () {
  'use strict';
  var D = JSON.parse(document.getElementById('rp-data').textContent);
  var T = D.tickets, byN = {};
  T.forEach(function (t) { byN[t.n] = t; });
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var fmt = function (n) { return Number(n).toLocaleString('en-US'); };

  function count(t) {
    var v = { ours: 0, theirs: 0, tie: 0 };
    t.votes.forEach(function (j) { v[j.vote]++; });
    return v;
  }
  function consensus(t) {
    if (t.outcome === 'nj') return { long: 'Not judged', cls: 'nj' };
    var v = count(t), N = t.votes.length;
    if (!t.counted) return { long: { won: 'The judges preferred Sudo', lost: 'The judges preferred your engineer’s fix', tied: 'The judges split evenly' }[t.outcome], cls: t.outcome };
    if (N === 1) return { long: { won: 'The judge preferred Sudo', lost: 'The judge preferred your engineer’s fix', tied: 'The judge rated both fixes equally good' }[t.outcome], cls: t.outcome };
    if (t.outcome === 'won') return { long: v.ours + '/' + N + ' judges preferred Sudo', cls: 'won' };
    if (t.outcome === 'lost') return { long: v.theirs + '/' + N + ' judges preferred your engineer’s fix', cls: 'lost' };
    if (v.ours === v.theirs && v.tie === 0) return { long: 'Split ' + v.ours + '–' + v.theirs + ': judges disagreed', cls: 'tied' };
    return { long: v.tie + '/' + N + ' judges called it a tie', cls: 'tied' };
  }
  function tally(v) {
    var p = [];
    if (v.ours) p.push(v.ours + ' Sudo');
    if (v.tie) p.push(v.tie + ' tie');
    if (v.theirs) p.push(v.theirs + ' engineer');
    return p.join(' · ');
  }
  function dots(t) {
    var v = count(t), h = '', i;
    for (i = 0; i < v.ours; i++) h += '<i class="c-ours"></i>';
    for (i = 0; i < v.tie; i++) h += '<i class="c-tie"></i>';
    for (i = 0; i < v.theirs; i++) h += '<i class="c-theirs"></i>';
    return '<span class="rp-dots" aria-label="' + esc(tally(v)) + '">' + h + '</span>';
  }

  // ---------- filters ----------
  var tilesEl = $('rp-tiles'), filtersEl = $('rp-filters');
  filtersEl.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var f = b.getAttribute('data-f');
    Array.prototype.forEach.call(filtersEl.children, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    Array.prototype.forEach.call(tilesEl.children, function (tile) { tile.hidden = f !== 'all' && !tile.classList.contains(f); });
  });
  tilesEl.addEventListener('click', function (e) {
    var a = e.target.closest('.rp-tile');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(a.getAttribute('data-n'), a);
  });

  // ---------- drawer ----------
  var navOrder = T.map(function (t) { return t.n; });
  var cur = null, lastFocus = null, tab = 'ours', patchCache = {};
  var drawer = $('rp-drawer'), scrim = $('rp-scrim');

  function diffHtml(src) {
    if (!src || !String(src).trim()) return '<pre class="diff"><span class="empty">No patch was produced.</span></pre>';
    var out = [], shown = false;
    String(src).replace(/\\r\\n?/g, '\\n').split('\\n').forEach(function (l) {
      if (l.indexOf('diff --git') === 0) { var m = l.match(/ b\\/(.+)$/); out.push('<span class="f">' + esc(m ? m[1] : l) + '</span>'); shown = true; return; }
      if (l.indexOf('+++') === 0) { if (!shown) out.push('<span class="f">' + esc(l.replace(/^\\+\\+\\+\\s+(b\\/)?/, '')) + '</span>'); shown = false; return; }
      if (l.indexOf('---') === 0) return;
      if (l.indexOf('index ') === 0 || /^(new|deleted) file mode/.test(l) || /^(similarity|rename|copy) /.test(l) || /^(old|new) mode/.test(l)) { out.push('<span class="h">' + esc(l) + '</span>'); return; }
      var c = l.indexOf('@@') === 0 || l.charAt(0) === '\\\\' ? 'h' : l.charAt(0) === '+' ? 'a' : l.charAt(0) === '-' ? 'r' : 'c';
      if (!l && !out.length) return;
      out.push('<span class="' + c + '">' + esc(l || ' ') + '</span>');
    });
    return '<pre class="diff">' + out.join('') + '</pre>';
  }
  function solveCell(t) {
    return '<div><div class="sk">Solve time</div><div class="sv">' + (t.solve_min != null ? t.solve_min + ' min' : '—') + '</div><div class="sd">no human involved</div></div>';
  }
  function testsCell(t) {
    var x = t.tests;
    if (!x) return '<div><div class="sk">Test suite</div><div class="sv">Not run</div><div class="sd">the harness didn’t reach the tests</div></div>';
    var nf = x.new_failures;
    return '<div><div class="sk">Test suite</div><div class="sv ' + (nf ? 'badc' : 'okc') + '">' + (nf ? nf + ' new failure' + (nf > 1 ? 's' : '') : 'No new failures') + '</div>' +
      '<div class="sd">' + fmt(x.passed) + ' passed · ' + fmt(x.skipped) + ' skipped · ' + fmt(x.total) + ' total</div></div>';
  }
  function paras(text) {
    return String(text).split(/\\n\\s*\\n/).map(function (p) { return '<p>' + esc(p.trim()) + '</p>'; }).join('');
  }
  var VOTE = { ours: 'Preferred Sudo', theirs: 'Preferred engineer', tie: 'Tie' };
  function judgeCard(j, i, t) {
    var first = String(j.reasoning).split(/(?<=\\.)\\s/)[0];
    var who = j.seat != null ? 'Judge ' + j.seat : 'Judge';
    var map = j.labels_left ? '<p class="map">' + esc('This judge saw Sudo’s fix as Patch ' + (j.patch_a === 'ours' ? 'A' : 'B') + ' and ' + D.repo + '’s fix as Patch ' + (j.patch_a === 'ours' ? 'B' : 'A') + '.') + '</p>' : '';
    return '<details class="rp-judge ' + j.vote + '"' + (i === 0 ? ' open' : '') + '><summary>' +
      '<span class="jn">' + who + '</span><span class="rp-pill ' + j.vote + '">' + VOTE[j.vote] + '</span>' +
      '<span class="jx">' + esc(first) + '</span></summary>' +
      '<div class="jb">' + map + paras(j.reasoning) + '</div></details>';
  }
  function judgesHead(t) {
    var N = t.votes.length;
    if (!t.counted) return 'One judge’s reasoning';
    if (N === 1) return 'The judge';
    if (N === 4) return 'The four judges';
    return 'The ' + N + ' judges';
  }
  function judgesNote(t) {
    var named = ' The reasoning is the judge’s own words, with the labels A and B replaced by whose fix each was.';
    if (!t.counted) return 'Four judges ruled on this ticket and the verdict is their vote. The seat-by-seat votes for this run were not kept, so only the reasoning published with the verdict is shown.' + named;
    if (t.votes.length === 1) return 'The judge saw the issue and both patches labelled A and B in random order, with no indication which was Sudo’s.' + named;
    return 'Each judge saw the issue and both patches labelled A and B in random order, with no indication which was Sudo’s.' + named;
  }
  function render() {
    var t = byN[cur], c = consensus(t), idx = navOrder.indexOf(cur);
    $('rp-d-pos').textContent = (idx + 1) + ' of ' + navOrder.length;
    $('rp-d-prev').disabled = idx <= 0; $('rp-d-next').disabled = idx >= navOrder.length - 1;
    var h = '<div class="rp-dmeta">' +
      (t.issue_url ? '<a href="' + esc(t.issue_url) + '" target="_blank" rel="noopener">#' + esc(t.n) + ' on GitHub ↗</a>' : '') +
      (t.pr_url ? '<a href="' + esc(t.pr_url) + '" target="_blank" rel="noopener">Merged PR #' + esc(t.pr) + ' ↗</a>' : '') + '</div>' +
      '<h2 class="rp-dtitle" id="rp-d-title">' + t.titleHtml + '</h2>';
    if (t.outcome === 'nj') {
      h += '<div class="rp-consensus nj"><div class="row"><span class="big nj">Not judged</span></div><p>' + esc(t.error) + '</p></div>' +
        '<p class="rp-njbox">Tickets the harness couldn’t finish are counted as errors in the run total, not as losses.</p>';
      $('rp-d-body').innerHTML = h; return;
    }
    var v = count(t);
    h += '<div class="rp-consensus ' + c.cls + '"><div class="row"><span class="big ' + c.cls + '">' + esc(c.long) + '</span>' +
      (t.counted ? dots(t) + '<span class="tally">' + esc(tally(v)) + '</span>' : '') + '</div>' +
      (t.one_line ? '<p>' + esc(t.one_line) + '</p>' : '') + '</div>';
    h += '<div class="rp-stats">' + solveCell(t) + testsCell(t) +
      '<div><div class="sk">Sudo’s patch</div><div class="sv"><span class="a">+' + fmt(t.ours.a) + '</span> <span class="r">−' + fmt(t.ours.d) + '</span></div><div class="sd">lines changed</div></div>' +
      '<div><div class="sk">Engineer’s patch</div><div class="sv"><span class="a">+' + fmt(t.merged.a) + '</span> <span class="r">−' + fmt(t.merged.d) + '</span></div><div class="sd">' +
      (t.pr_url ? '<a href="' + esc(t.pr_url) + '" target="_blank" rel="noopener">PR #' + esc(t.pr) + '</a>' : 'lines changed') + '</div></div></div>';
    if (t.votes.length) {
      h += '<div class="rp-dsec"><h3><span>' + judgesHead(t) + '</span>' + (t.votes.length > 1 ? '<button type="button" id="rp-d-expand">Expand all</button>' : '') + '</h3><div class="rp-judges">' +
        t.votes.map(function (j, i) { return judgeCard(j, i, t); }).join('') + '</div>' +
        '<p class="rp-explain">' + judgesNote(t) + '</p></div>';
    }
    h += '<div class="rp-dsec"><div class="rp-tabs" role="tablist" aria-label="Patches">' +
      tabBtn('ours', 'Sudo’s patch', '+' + t.ours.a + ' −' + t.ours.d) +
      tabBtn('theirs', 'Engineer’s patch', '+' + t.merged.a + ' −' + t.merged.d) +
      '</div><div class="rp-tabpanel" role="tabpanel" id="rp-d-panel"></div></div>';
    if (t.judge_tests) h += '<div class="rp-dsec"><h3><span>Judge tests</span><span>' + t.judge_tests.length + '</span></h3>' + judgeTestsHtml(t.judge_tests) + '</div>';
    $('rp-d-body').innerHTML = h;
    renderTab();
    var ex = $('rp-d-expand');
    if (ex) ex.addEventListener('click', function () {
      var ds = drawer.querySelectorAll('.rp-judge'), all = Array.prototype.every.call(ds, function (d) { return d.open; });
      Array.prototype.forEach.call(ds, function (d) { d.open = !all; });
      this.textContent = all ? 'Expand all' : 'Collapse all';
    });
    drawer.querySelector('.rp-tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) { tab = b.getAttribute('data-tab'); renderTab(); } });
  }
  function tabBtn(id, label, n) { return '<button type="button" role="tab" data-tab="' + id + '" aria-selected="false">' + label + '<small>' + esc(n) + '</small></button>'; }
  function renderTab() {
    var t = byN[cur], n = cur;
    Array.prototype.forEach.call(drawer.querySelectorAll('[data-tab]'), function (b) { b.setAttribute('aria-selected', b.getAttribute('data-tab') === tab ? 'true' : 'false'); });
    var head = tab === 'ours'
      ? '<div class="rp-ph"><span>Written blind from the issue, without seeing the merged fix.</span></div>'
      : '<div class="rp-ph"><span>The fix the maintainers merged.</span>' + (t.pr_url ? '<a href="' + esc(t.pr_url) + '" target="_blank" rel="noopener">Open PR #' + esc(t.pr) + ' on GitHub ↗</a>' : '') + '</div>';
    var p = patchCache[n];
    if (!p) {
      $('rp-d-panel').innerHTML = head + '<p class="rp-explain">Loading the patch…</p>';
      fetch(t.patches).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (x) {
        patchCache[n] = x; if (cur === n) renderTab();
      }).catch(function () {
        if (cur === n) $('rp-d-panel').innerHTML = head + '<p class="rp-explain">The patch didn’t load. Reload the page to try again.</p>';
      });
      return;
    }
    $('rp-d-panel').innerHTML = head + diffHtml(tab === 'ours' ? p.ours : p.merged);
  }
  function status(s) { s = String(s || ''); return /^PASS/.test(s) ? 'PASS' : s ? 'FAIL' : 'NONE'; }
  function judgeTestsHtml(jt) {
    return '<p class="rp-ph"><span>A separate agent wrote these tests from the issue alone, then ran them on the original code (base) and on both patches. Judges saw the results.</span></p>' +
      (jt.length ? '<table class="rp-jt"><thead><tr><th>Test</th><th class="c">Base</th><th class="c">Sudo</th><th class="c">Engineer</th></tr></thead><tbody>' +
        jt.map(function (x) {
          return '<tr><td class="n" title="' + esc(x.scenario) + '">' + esc(x.name) + '</td>' + ['base', 'ours', 'theirs'].map(function (k, i) {
            var s = status(x[k]);
            return '<td class="c" data-l="' + ['Base', 'Sudo', 'Engineer'][i] + '"><span class="rp-pill ' + s + '" title="' + esc(x[k] || 'not run') + '">' + (s === 'NONE' ? '—' : s) + '</span></td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table>' : '<p class="rp-explain">No judge tests for this ticket.</p>');
  }

  // Wide screens show the drawer beside the page (split); narrower ones over it, with the scrim.
  var wide = window.matchMedia('(min-width:1100px)');
  function applyMode() {
    if (!cur) return;
    var split = wide.matches;
    document.body.classList.toggle('rp-split', split);
    document.body.classList.toggle('rp-locked', !split);
    scrim.classList.toggle('on', !split);
    drawer.setAttribute('aria-modal', split ? 'false' : 'true');
  }
  if (wide.addEventListener) wide.addEventListener('change', applyMode); else if (wide.addListener) wide.addListener(applyMode);

  // The open ticket's tile: outlined and lifted above the scrim, scrolled into view if needed.
  // In the split view the grid reflows as the page makes room, so the check waits for that.
  function tileOf(n) { return tilesEl.querySelector('.rp-tile[data-n="' + n + '"]'); }
  function select(n, scroll) {
    var old = tilesEl.querySelector('.rp-sel');
    if (old) old.classList.remove('rp-sel');
    var el = n && tileOf(n);
    if (!el) return;
    el.classList.add('rp-sel');
    var check = function () { var r = el.getBoundingClientRect(); if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' }); };
    if (wide.matches) setTimeout(check, 280); else if (scroll) check();
  }
  function open(n, from) {
    if (!byN[n]) return;
    var wasOpen = !!cur;
    cur = n; tab = 'ours';
    select(n, !from);
    if (!wasOpen) lastFocus = from || document.activeElement;
    render();
    $('rp-d-body').scrollTop = 0;
    drawer.classList.add('on');
    drawer.setAttribute('aria-hidden', 'false');
    applyMode();
    if (!wasOpen) drawer.focus();
    try { history.replaceState(null, '', '#' + n); } catch (e) {}
  }
  function close() {
    if (!cur) return;
    cur = null;
    select(null);
    drawer.classList.remove('on'); scrim.classList.remove('on');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('rp-locked', 'rp-split');
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
  }
  function step(d) {
    if (!cur) return;
    var i = navOrder.indexOf(cur) + d;
    if (i >= 0 && i < navOrder.length) open(navOrder[i]);
  }
  $('rp-d-close').addEventListener('click', close);
  scrim.addEventListener('click', close);
  $('rp-d-prev').addEventListener('click', function () { step(-1); });
  $('rp-d-next').addEventListener('click', function () { step(1); });
  document.addEventListener('keydown', function (e) {
    if (!cur) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.altKey && !e.metaKey && !e.ctrlKey) {
      var tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      e.preventDefault(); step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (e.key === 'Tab' && !wide.matches) {
      var f = drawer.querySelectorAll('button:not([disabled]),a[href],summary,[tabindex="0"]');
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === drawer)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  // A link to …/run-id/#11223 opens that ticket, on load or when the hash changes in place.
  function fromHash() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (byN[h]) { if (h !== cur) open(h); } else if (!h) close();
  }
  fromHash();
  window.addEventListener('hashchange', fromHash);
})();
`;
