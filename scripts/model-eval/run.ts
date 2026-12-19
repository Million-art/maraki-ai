/**
 * Compare two models on Maraki's real prompts.
 *
 *   npm run eval:models -- [--a <spec>] [--b <spec>] [--task grammar,lesson] [--limit 10]
 *                          [--concurrency 2] [--out scripts/model-eval/out]
 *
 * --a none runs only model B (no comparison; the report rates each answer on its own).
 *
 * Specs:  gemini:<model>               e.g. gemini:gemini-3.5-flash-lite (needs GEMINI_API_KEY)
 *         openai:<baseUrl>#<model>     e.g. openai:http://localhost:8080/v1#gemma-4-E4B-it
 *
 * Writes results.json and report.html into a new timestamped folder.
 *
 *   npm run eval:models -- --recheck <results.json>
 * re-scores saved answers with the current checks and rewrites the report next to them
 * (no model calls).
 */
import dotenv from 'dotenv';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CASES, type EvalCase } from './cases.js';
import { runChecks } from './checks.js';
import { makeProvider, type Provider } from './providers.js';
import { buildReport, summarize, type Answer, type CaseResult } from './report.js';

dotenv.config();

const DEFAULT_A = 'gemini:gemini-3.5-flash-lite'; // what the bot uses today (src/config/gemini.config.ts)
const DEFAULT_B = 'openai:http://localhost:8080/v1#gemma-4-E4B-it';

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function ask(provider: Provider, c: EvalCase): Promise<Answer> {
  const start = Date.now();
  try {
    const text = await provider.generate(c.prompt, c.json);
    return { model: provider.label, text, ms: Date.now() - start, checks: runChecks(c, text) };
  } catch (e: any) {
    return {
      model: provider.label, text: '', error: String(e?.message || e), ms: Date.now() - start,
      checks: [{ name: 'answered', pass: false, detail: 'request failed' }],
    };
  }
}

/** Runs every case on one provider with a small worker pool, printing progress. */
async function runAll(provider: Provider, cases: EvalCase[], concurrency: number): Promise<Answer[]> {
  const out: Answer[] = new Array(cases.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      out[i] = await ask(provider, cases[i]);
      done++;
      const a = out[i];
      const status = a.error ? `ERROR ${a.error.slice(0, 80)}` : a.checks.every(ch => ch.pass) ? 'ok' : 'check failed';
      console.log(`  [${done}/${cases.length}] ${cases[i].id.padEnd(15)} ${(a.ms / 1000).toFixed(1).padStart(6)}s  ${status}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return out;
}

function recheck(file: string) {
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  const results: CaseResult[] = saved.results.map((r: CaseResult) => ({
    case: r.case,
    answers: r.answers.map(a => (a.error ? a : { ...a, checks: runChecks(r.case, a.text) })),
  }));
  const summaries = results[0].answers.map((_, i) => summarize(results, i));
  writeFileSync(file, JSON.stringify({ ...saved, results }, null, 2));
  writeFileSync(join(dirname(file), 'report.html'), buildReport(saved.runId, results, summaries));
  for (const s of summaries) console.log(`  ${s.model}: ${s.allChecksPass}/${results.length} passed every check`);
  console.log(`Report: ${join(dirname(file), 'report.html')}`);
}

async function main() {
  const recheckFile = arg('recheck');
  if (recheckFile) return recheck(recheckFile);
  const specA = arg('a', DEFAULT_A)!;
  const specB = arg('b', DEFAULT_B)!;
  const tasks = arg('task')?.split(',').map(s => s.trim()).filter(Boolean);
  const limit = Number(arg('limit', '0'));
  const concurrency = Number(arg('concurrency', '2'));
  const outRoot = arg('out', join('scripts', 'model-eval', 'out'))!;

  let cases = CASES.filter(c => !tasks || tasks.includes(c.task));
  if (limit > 0) cases = cases.slice(0, limit);
  if (!cases.length) throw new Error(`No cases match --task ${tasks?.join(',')}`);

  const providers = specA === 'none' ? [makeProvider(specB)] : [makeProvider(specA), makeProvider(specB)];
  const runId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  // One model at a time: a local server is usually busy with one request already.
  const answers: Answer[][] = [];
  for (const p of providers) {
    console.log(`\n▶ ${p.label} — ${cases.length} cases`);
    answers.push(await runAll(p, cases, concurrency));
  }

  const results: CaseResult[] = cases.map((c, i) => ({ case: c, answers: answers.map(a => a[i]) }));
  const summaries = providers.map((_, i) => summarize(results, i));

  const dir = join(outRoot, runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'results.json'), JSON.stringify({ runId, models: providers.map(p => p.label), results }, null, 2));
  writeFileSync(join(dir, 'report.html'), buildReport(runId, results, summaries));

  console.log('\nSummary (passed every automatic check):');
  for (const s of summaries) {
    console.log(`  ${s.model}: ${s.allChecksPass}/${cases.length}, errors ${s.errors}, median ${(s.medianMs / 1000).toFixed(1)}s, p90 ${(s.p90Ms / 1000).toFixed(1)}s`);
  }
  console.log(`\nReport: ${join(dir, 'report.html')}`);
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
