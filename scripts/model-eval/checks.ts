/**
 * Automatic checks on a model answer. They catch the failures that break the bot
 * (unparsable JSON, missing fields, wrong script) — not whether the Amharic is good.
 * That needs a human, which is what the report's blind ratings are for.
 */
import type { EvalCase } from './cases.js';

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

const ETHIOPIC = /[\u1200-\u137F\u1380-\u139F\u2D80-\u2DDF\uAB00-\uAB2F]/g;
// Scripts the prompts explicitly forbid: models sometimes drift into them on Amharic.
const FOREIGN_SCRIPTS: Array<[string, RegExp]> = [
  ['Arabic', /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/],
  ['Cyrillic', /[\u0400-\u04FF]/],
  ['Hebrew', /[\u0590-\u05FF]/],
  ['Devanagari', /[\u0900-\u097F]/],
  ['CJK', /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/],
  // Seen in Gemma 4's Amharic: a Burmese syllable mid-word (e.g. "በከွန်ቶች").
  ['Myanmar', /[\u1000-\u109F]/],
];

/** Parses JSON the way the bot does: strips ```json fences first. */
export function parseModelJson(raw: string): { ok: true; value: any } | { ok: false; error: string } {
  const cleaned = raw.replace(/```json\s*|\s*```/g, '').trim();
  try {
    return { ok: true, value: JSON.parse(cleaned) };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export function countEthiopic(text: string): number {
  return (text.match(ETHIOPIC) || []).length;
}

// Any letter that is neither Latin nor Ge'ez: catches scripts not named above too
// (Gemma 4 26B was seen putting Bengali letters inside an Amharic word).
const OTHER_LETTER = /(?![\p{Script=Latin}\p{Script=Ethiopic}])\p{L}/u;

export function foreignScriptsIn(text: string): string[] {
  const named = FOREIGN_SCRIPTS.filter(([, re]) => re.test(text)).map(([name]) => name);
  if (!named.length && OTHER_LETTER.test(text)) named.push('other');
  return named;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function runChecks(c: EvalCase, answer: string): CheckResult[] {
  const results: CheckResult[] = [];

  if (!answer.trim()) {
    return [{ name: 'answered', pass: false, detail: 'empty answer' }];
  }

  let parsed: any = null;
  if (c.json) {
    const p = parseModelJson(answer);
    results.push({ name: 'valid JSON', pass: p.ok, detail: p.ok ? undefined : p.error });
    if (p.ok) parsed = p.value;
  }

  if (c.requiredKeys && parsed && typeof parsed === 'object') {
    const missing = c.requiredKeys.filter(k => !(k in parsed));
    results.push({ name: 'required fields', pass: missing.length === 0, detail: missing.length ? `missing: ${missing.join(', ')}` : undefined });
  }

  if (c.task === 'lesson' && parsed && typeof parsed === 'object') {
    const opts = parsed.options;
    const idx = parsed.correctIndex;
    const ok = Array.isArray(opts) && opts.length >= 2 && Number.isInteger(idx) && idx >= 0 && idx < opts.length;
    results.push({ name: 'answer index valid', pass: ok, detail: ok ? undefined : `correctIndex=${idx}, options=${Array.isArray(opts) ? opts.length : 'none'}` });
  }

  if (c.expectEthiopic) {
    const n = countEthiopic(answer);
    results.push({ name: "Ge'ez script present", pass: n >= 10, detail: `${n} Ge'ez characters` });
  }

  const foreign = foreignScriptsIn(answer);
  results.push({ name: 'no foreign scripts', pass: foreign.length === 0, detail: foreign.length ? foreign.join(', ') : undefined });

  if (c.noAsterisks) {
    results.push({ name: 'no markdown asterisks', pass: !answer.includes('*') });
  }

  if (c.maxWords) {
    const n = wordCount(answer);
    results.push({ name: `under ${c.maxWords} words`, pass: n <= c.maxWords, detail: `${n} words` });
  }

  return results;
}
