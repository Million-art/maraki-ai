import { describe, test, expect } from '@jest/globals';
import { CASES } from '../scripts/model-eval/cases.js';
import { runChecks, parseModelJson, countEthiopic, foreignScriptsIn } from '../scripts/model-eval/checks.js';
import { buildReport, summarize, swapSides, type CaseResult } from '../scripts/model-eval/report.js';

const byId = (id: string) => CASES.find(c => c.id === id)!;

describe('model-eval cases', () => {
  test('there are 50 cases with unique ids and every template placeholder filled', () => {
    expect(CASES).toHaveLength(50);
    expect(new Set(CASES.map(c => c.id)).size).toBe(50);
    for (const c of CASES) expect(c.prompt).not.toMatch(/\{(user_level|topic|conversation_context|lesson_content|user_question)\}/);
  });
});

describe('model-eval checks', () => {
  const goodLesson = JSON.stringify({
    title: 'Ordering coffee', level: 'A1', conceptEn: 'Use "Could I have...?"', conceptAm: 'በትህትና ለመጠየቅ "Could I have...?" እንጠቀማለን።',
    audioText: 'Could I have a macchiato, please?', commonTrap: { incorrect: 'Give me coffee.', correct: 'Could I have a coffee?', whyAm: 'ይህ የበለጠ ትህትና ያለው ነው።' },
    question: '___ a coffee, please?', options: ['A) Give me', 'B) Could I have', 'C) I want'], correctIndex: 1,
    explanationAm: '"Could I have" ትሁት የሆነ ጥያቄ ነው።', speakingChallenge: 'Could I have a coffee, please?',
  });

  test('passes a well-formed lesson, even inside ```json fences', () => {
    const r = runChecks(byId('lesson-1'), '```json\n' + goodLesson + '\n```');
    expect(r.every(ch => ch.pass)).toBe(true);
  });

  test('flags an out-of-range answer index and missing fields', () => {
    const bad = JSON.parse(goodLesson);
    bad.correctIndex = 3;
    delete bad.explanationAm;
    const r = runChecks(byId('lesson-1'), JSON.stringify(bad));
    expect(r.find(ch => ch.name === 'answer index valid')?.pass).toBe(false);
    expect(r.find(ch => ch.name === 'required fields')?.detail).toContain('explanationAm');
  });

  test('flags invalid JSON', () => {
    expect(parseModelJson('{"a": 1').ok).toBe(false);
    expect(runChecks(byId('grammar-1'), 'Sure! Here is the correction: I went').find(ch => ch.name === 'valid JSON')?.pass).toBe(false);
  });

  test("flags an English-only answer where Amharic was expected, and drift into Arabic script", () => {
    const r = runChecks(byId('followup-1'), '"used to" is for the past. مثال: I used to swim.');
    expect(r.find(ch => ch.name === "Ge'ez script present")?.pass).toBe(false);
    expect(r.find(ch => ch.name === 'no foreign scripts')?.detail).toBe('Arabic');
  });

  test('counts Ethiopic and spots asterisks', () => {
    expect(countEthiopic('ሰላም abc')).toBe(3);
    expect(foreignScriptsIn('Привет')).toEqual(['Cyrillic']);
    expect(foreignScriptsIn('በከွန်ቶች')).toEqual(['Myanmar']);
    expect(foreignScriptsIn('ለመদিকে')).toEqual(['other']);       // Bengali
    expect(foreignScriptsIn('Café, naïve — ሰላም! 9:00 💡')).toEqual([]); // accents, emoji, punctuation are fine
    expect(runChecks(byId('translation-1'), '**Hello**, how are you? ሰላም ማለት hello ነው፣ በእንግሊዝኛ').find(ch => ch.name === 'no markdown asterisks')?.pass).toBe(false);
  });

  test('an empty answer fails', () => {
    expect(runChecks(byId('chat-1'), '  ')).toEqual([{ name: 'answered', pass: false, detail: 'empty answer' }]);
  });
});

describe('model-eval report', () => {
  const results: CaseResult[] = [byId('grammar-1'), byId('chat-1')].map(c => ({
    case: c,
    answers: [
      { model: 'A', text: '{"correctedText":"I went","explanation":"past","grammarType":"tense"}', ms: 1000, checks: runChecks(c, '{"correctedText":"I went","explanation":"past","grammarType":"tense"}') },
      { model: 'B', text: '', error: 'timeout', ms: 5000, checks: [{ name: 'answered', pass: false }] },
    ],
  }));

  test('summaries count errors and passes', () => {
    const a = summarize(results, 0);
    const b = summarize(results, 1);
    expect(a.errors).toBe(0);
    expect(b.errors).toBe(2);
    expect(b.allChecksPass).toBe(0);
  });

  test('blind side assignment is stable and mixes sides', () => {
    expect(swapSides('grammar-1', 'run1')).toBe(swapSides('grammar-1', 'run1'));
    const flips = CASES.map(c => swapSides(c.id, 'run1'));
    expect(flips.some(Boolean) && flips.some(f => !f)).toBe(true);
  });

  test('report embeds data safely: model text cannot close the script tag', () => {
    const evil = [{ ...results[0], answers: [{ ...results[0].answers[0], text: '</script><script>alert(1)</script>' }, results[0].answers[1]] }];
    const html = buildReport('run1', evil, [summarize(evil, 0), summarize(evil, 1)]);
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
  });

  test('single-model mode builds a report with ratings instead of blind pairs', () => {
    const one = results.map(r => ({ case: r.case, answers: [r.answers[0]] }));
    const html = buildReport('run1', one, [summarize(one, 0)]);
    expect(html).toContain('"models":["A"]');
    expect(html).toContain('Usable with edits');
  });
});

describe('model-eval streaming', () => {
  test('readSse joins streamed deltas split across chunks', async () => {
    const { readSse } = await import('../scripts/model-eval/providers.js');
    const parts = ['data: {"choices":[{"delta":{"content":"ሰላ"}}]}\n\nda', 'ta: {"choices":[{"delta":{"content":"ም!"}}]}\n\n', 'data: [DONE]\n\n'];
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({ start(c) { for (const p of parts) c.enqueue(enc.encode(p)); c.close(); } });
    expect(await readSse(body)).toBe('ሰላም!');
  });
});
