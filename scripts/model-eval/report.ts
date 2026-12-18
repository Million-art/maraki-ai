/**
 * Builds a self-contained HTML report (no external scripts or fonts, so it opens
 * offline). Answers are shown blind — "Answer 1 / Answer 2", sides shuffled per case —
 * so reviewers judge the Amharic without knowing which model wrote it.
 * Ratings are kept in the browser (localStorage) and can be exported as JSON.
 */
import type { EvalCase } from './cases.js';
import type { CheckResult } from './checks.js';

export interface Answer {
  model: string;
  text: string;
  error?: string;
  ms: number;
  checks: CheckResult[];
}

export interface CaseResult {
  case: EvalCase;
  answers: Answer[]; // [modelA, modelB], or just [model] in single-model mode
}

export interface ModelSummary {
  model: string;
  answered: number;
  errors: number;
  allChecksPass: number;
  checkPassRate: Record<string, { pass: number; total: number }>;
  medianMs: number;
  p90Ms: number;
  byTask: Record<string, { pass: number; total: number }>;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

export function summarize(results: CaseResult[], modelIndex: number): ModelSummary {
  const answers = results.map(r => ({ c: r.case, a: r.answers[modelIndex] }));
  const checkPassRate: ModelSummary['checkPassRate'] = {};
  const byTask: ModelSummary['byTask'] = {};
  let allChecksPass = 0;
  for (const { c, a } of answers) {
    const ok = !a.error && a.checks.every(ch => ch.pass);
    if (ok) allChecksPass++;
    byTask[c.task] ??= { pass: 0, total: 0 };
    byTask[c.task].total++;
    if (ok) byTask[c.task].pass++;
    for (const ch of a.checks) {
      checkPassRate[ch.name] ??= { pass: 0, total: 0 };
      checkPassRate[ch.name].total++;
      if (ch.pass) checkPassRate[ch.name].pass++;
    }
  }
  const times = answers.filter(x => !x.a.error).map(x => x.a.ms).sort((x, y) => x - y);
  return {
    model: answers[0]?.a.model ?? '',
    answered: answers.filter(x => !x.a.error).length,
    errors: answers.filter(x => x.a.error).length,
    allChecksPass,
    checkPassRate,
    medianMs: percentile(times, 50),
    p90Ms: percentile(times, 90),
    byTask,
  };
}

/** Deterministic per-case coin flip, so the blind order is stable across reloads. */
export function swapSides(caseId: string, runId: string): boolean {
  let h = 2166136261;
  for (const ch of `${runId}:${caseId}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 2 === 1;
}

export function buildReport(runId: string, results: CaseResult[], summaries: ModelSummary[]): string {
  const payload = {
    runId,
    models: summaries.map(s => s.model),
    summaries,
    cases: results.map(r => ({
      id: r.case.id,
      task: r.case.task,
      input: r.case.input,
      lookFor: r.case.lookFor,
      swapped: swapSides(r.case.id, runId),
      answers: r.answers.map(a => ({ text: a.text, error: a.error, ms: a.ms, checks: a.checks })),
    })),
  };
  // Safe inside <script type="application/json">: no "</script>" can close it early.
  const data = JSON.stringify(payload).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Maraki model comparison · ${runId}</title>
<style>
  :root {
    --bg: #f7f6f2; --card: #ffffff; --ink: #1d1d1b; --muted: #6b6a64; --line: #e3e1da;
    --pass: #1f7a4d; --pass-bg: #e6f3ec; --fail: #b3261e; --fail-bg: #fbe9e7;
    --accent: #2b5d8a; --accent-bg: #e8eff6;
    font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Ethiopic", "Abyssinica SIL", "Nyala", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #161615; --card: #1f1f1d; --ink: #ecebe6; --muted: #a09f98; --line: #33332f;
      --pass: #6fcf9b; --pass-bg: #1c3127; --fail: #f2948c; --fail-bg: #3a2220; --accent: #8db8e0; --accent-bg: #1f2c39; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--ink); line-height: 1.5; }
  main { max-width: 1180px; margin: 0 auto; padding: 32px 20px 80px; }
  h1 { font-size: 1.6rem; margin: 0 0 4px; }
  h2 { font-size: 1.15rem; margin: 40px 0 12px; }
  .sub { color: var(--muted); margin: 0 0 24px; }
  table { border-collapse: collapse; width: 100%; background: var(--card); border: 1px solid var(--line); border-radius: 8px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--line); font-size: .92rem; }
  th { font-weight: 600; color: var(--muted); }
  td.num { font-variant-numeric: tabular-nums; }
  .note { color: var(--muted); font-size: .88rem; margin-top: 8px; }
  .toolbar { position: sticky; top: 0; z-index: 2; background: var(--bg); padding: 12px 0; border-bottom: 1px solid var(--line);
    display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; }
  .toolbar .tally { font-variant-numeric: tabular-nums; }
  button, select { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid var(--line); background: var(--card); color: var(--ink); cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .case { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px; margin-top: 16px; scroll-margin-top: 72px; }
  .case header { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
  .tag { font-size: .78rem; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--accent); background: var(--accent-bg); padding: 2px 8px; border-radius: 99px; }
  .input { font-size: 1.05rem; font-weight: 600; }
  .look { color: var(--muted); font-size: .9rem; margin: 4px 0 12px; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 760px) { .pair { grid-template-columns: 1fr; } }
  .ans { border: 1px solid var(--line); border-radius: 8px; padding: 12px; min-width: 0; }
  .ans h3 { margin: 0 0 6px; font-size: .95rem; display: flex; justify-content: space-between; gap: 8px; }
  .ans .who { color: var(--muted); font-weight: 400; font-size: .85rem; }
  .ans pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: .95rem; margin: 8px 0 0; max-height: 420px; overflow: auto; }
  .ans .err { color: var(--fail); }
  .badges { display: flex; flex-wrap: wrap; gap: 4px; }
  .b { font-size: .75rem; padding: 1px 7px; border-radius: 99px; }
  .b.ok { color: var(--pass); background: var(--pass-bg); }
  .b.no { color: var(--fail); background: var(--fail-bg); }
  .rate { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; align-items: center; }
  .rate button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #fff; }
  .rate input { flex: 1 1 220px; font: inherit; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--line); background: var(--card); color: var(--ink); }
  .hidden { display: none; }
</style>
</head>
<body>
<main>
  <h1>Maraki model comparison</h1>
  <p class="sub" id="sub"></p>

  <h2>Automatic checks</h2>
  <p class="note">These catch answers that would break the bot (bad JSON, missing fields, wrong script). They can't tell whether the Amharic is good: use the blind ratings below for that.</p>
  <div id="summary"></div>
  <div id="bytask"></div>

  <h2 id="rh">Blind ratings</h2>
  <p class="note" id="rnote">For each case, pick the better answer. The two models are randomly assigned to "Answer 1" and "Answer 2" per case and hidden until you reveal them. Ratings are saved in this browser; use Export to share them.</p>
  <div class="toolbar">
    <label>Task <select id="filter"><option value="">All</option></select></label>
    <span class="tally" id="tally"></span>
    <button id="reveal">Reveal models</button>
    <button class="primary" id="export">Export ratings</button>
  </div>
  <div id="cases"></div>
</main>
<script type="application/json" id="data">${data}</script>
<script>
(() => {
  const D = JSON.parse(document.getElementById('data').textContent);
  const KEY = 'maraki-eval:' + D.runId;
  const ratings = JSON.parse(localStorage.getItem(KEY) || '{}');
  const SINGLE = D.models.length === 1;
  let revealed = SINGLE;
  if (SINGLE) {
    document.getElementById('rh').textContent = 'Ratings';
    document.getElementById('rnote').textContent = 'Rate each answer: is it good enough to show a learner? Ratings are saved in this browser; use Export to share them.';
    document.getElementById('reveal').classList.add('hidden');
  }
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const k of kids) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
    return n;
  };
  const pct = (p, t) => t ? Math.round(100 * p / t) + '%' : '–';
  const sec = ms => (ms / 1000).toFixed(1) + ' s';

  document.getElementById('sub').textContent =
    D.cases.length + ' cases · run ' + D.runId + (SINGLE ? ' · model: ' + D.models[0] : ' · A = ' + D.models[0] + ' · B = ' + D.models[1]);

  // Summary table
  const checkNames = [...new Set(D.summaries.flatMap(s => Object.keys(s.checkPassRate)))];
  const t = el('table');
  t.append(el('tr', {}, el('th', {}, ''), ...D.summaries.map((s, i) => el('th', {}, (SINGLE ? '' : i ? 'B · ' : 'A · ') + s.model))));
  const row = (label, f) => t.append(el('tr', {}, el('th', {}, label), ...D.summaries.map(s => el('td', { class: 'num' }, f(s)))));
  row('Answered', s => s.answered + ' / ' + D.cases.length + (s.errors ? ' (' + s.errors + ' errors)' : ''));
  row('Passed every check', s => s.allChecksPass + ' / ' + D.cases.length);
  for (const name of checkNames) row(name, s => { const r = s.checkPassRate[name]; return r ? r.pass + ' / ' + r.total + ' (' + pct(r.pass, r.total) + ')' : '–'; });
  row('Median response time', s => sec(s.medianMs));
  row('90th percentile time', s => sec(s.p90Ms));
  document.getElementById('summary').append(t);
  const tasks = [...new Set(D.cases.map(c => c.task))];
  const t2 = el('table', { style: 'margin-top:12px' });
  t2.append(el('tr', {}, el('th', {}, 'Passed every check, by task'), ...D.summaries.map((s, i) => el('th', {}, SINGLE ? s.model : i ? 'B' : 'A'))));
  for (const task of tasks) t2.append(el('tr', {}, el('td', {}, task), ...D.summaries.map(s => { const r = s.byTask[task]; return el('td', { class: 'num' }, r.pass + ' / ' + r.total); })));
  document.getElementById('bytask').append(t2);

  // Filter
  const filter = document.getElementById('filter');
  for (const task of tasks) filter.append(el('option', { value: task }, task));
  filter.addEventListener('change', () => {
    for (const card of document.querySelectorAll('.case')) card.classList.toggle('hidden', !!filter.value && card.dataset.task !== filter.value);
  });

  const save = () => { localStorage.setItem(KEY, JSON.stringify(ratings)); tally(); };
  // Model index shown on the left / right for a case
  const order = c => SINGLE ? [0] : c.swapped ? [1, 0] : [0, 1];
  const CHOICES = SINGLE
    ? [['good', 'Good'], ['ok', 'Usable with edits'], ['bad', 'Bad']]
    : [['left', 'Answer 1 better'], ['tie', 'Equally good'], ['right', 'Answer 2 better'], ['bad', 'Both bad']];

  function tally() {
    if (SINGLE) {
      const n = { good: 0, ok: 0, bad: 0 };
      for (const c of D.cases) { const r = ratings[c.id]; if (r && r.choice in n) n[r.choice]++; }
      document.getElementById('tally').textContent = 'Rated ' + (n.good + n.ok + n.bad) + ' / ' + D.cases.length +
        ' · good ' + n.good + ' · usable ' + n.ok + ' · bad ' + n.bad;
      return;
    }
    const wins = [0, 0]; let ties = 0, bad = 0, n = 0;
    for (const c of D.cases) {
      const r = ratings[c.id]; if (!r || !r.choice) continue; n++;
      const [l, rt] = order(c);
      if (r.choice === 'left') wins[l]++; else if (r.choice === 'right') wins[rt]++; else if (r.choice === 'tie') ties++; else bad++;
    }
    document.getElementById('tally').textContent = 'Rated ' + n + ' / ' + D.cases.length +
      (revealed ? ' · A wins ' + wins[0] + ' · B wins ' + wins[1] + ' · ties ' + ties + ' · both bad ' + bad : '');
  }

  const cases = document.getElementById('cases');
  for (const c of D.cases) {
    const [l, r] = order(c);
    const ansBox = (idx, label) => {
      const a = c.answers[idx];
      const badges = el('div', { class: 'badges' }, ...a.checks.map(ch =>
        el('span', { class: 'b ' + (ch.pass ? 'ok' : 'no'), title: ch.detail || '' }, (ch.pass ? '✓ ' : '✗ ') + ch.name)));
      return el('div', { class: 'ans' },
        el('h3', {}, label, el('span', { class: 'who' + (revealed ? '' : ' hidden'), 'data-who': '' }, (SINGLE ? '' : idx ? 'B · ' : 'A · ') + D.models[idx] + ' · ' + sec(a.ms))),
        badges,
        a.error ? el('pre', { class: 'err' }, 'Error: ' + a.error) : el('pre', {}, a.text));
    };
    const r0 = ratings[c.id] || {};
    const btns = CHOICES
      .map(([v, txt]) => el('button', { 'aria-pressed': String(r0.choice === v), 'data-v': v }, txt));
    const note = el('input', { placeholder: 'Note (optional): e.g. Amharic sounds unnatural', value: r0.note || '' });
    const rate = el('div', { class: 'rate' }, ...btns, note);
    rate.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      ratings[c.id] = { ...(ratings[c.id] || {}), choice: b.dataset.v };
      for (const x of btns) x.setAttribute('aria-pressed', String(x === b));
      save();
    });
    note.addEventListener('change', () => { ratings[c.id] = { ...(ratings[c.id] || {}), note: note.value }; save(); });
    cases.append(el('section', { class: 'case', 'data-task': c.task },
      el('header', {}, el('span', { class: 'tag' }, c.task), el('span', { class: 'input' }, c.input)),
      el('p', { class: 'look' }, 'Look for: ' + c.lookFor),
      el('div', { class: 'pair', style: SINGLE ? 'grid-template-columns:1fr' : '' }, ...(SINGLE ? [ansBox(l, 'Answer')] : [ansBox(l, 'Answer 1'), ansBox(r, 'Answer 2')])),
      rate));
  }

  document.getElementById('reveal').addEventListener('click', e => {
    revealed = !revealed;
    for (const w of document.querySelectorAll('[data-who]')) w.classList.toggle('hidden', !revealed);
    e.target.textContent = revealed ? 'Hide models' : 'Reveal models';
    tally();
  });

  document.getElementById('export').addEventListener('click', () => {
    const out = D.cases.map(c => {
      const r = ratings[c.id] || {}; const [l, rt] = order(c);
      if (SINGLE) return { id: c.id, task: c.task, input: c.input, rating: r.choice || null, note: r.note || '' };
      const winner = r.choice === 'left' ? D.models[l] : r.choice === 'right' ? D.models[rt] : r.choice || null;
      return { id: c.id, task: c.task, input: c.input, winner, note: r.note || '' };
    });
    const blob = new Blob([JSON.stringify({ runId: D.runId, models: D.models, ratings: out }, null, 2)], { type: 'application/json' });
    const a = el('a', { href: URL.createObjectURL(blob), download: 'maraki-ratings-' + D.runId + '.json' });
    document.body.append(a); a.click(); a.remove();
  });

  tally();
})();
</script>
</body>
</html>
`;
}
