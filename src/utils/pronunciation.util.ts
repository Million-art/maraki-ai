/**
 * "Say it after Maraki": client for the pronunciation practice API (services/pronunciation)
 * and the Telegram rendering of its feedback.
 *
 * The exercise logic is NOT here: sentences, scoring rules and the Amharic/English tips live
 * in the service. The Telegram bot, the mobile app and the web mini app all call the same API
 * and get the same structured feedback. This file only talks HTTP and turns that feedback
 * into a Telegram HTML message, so it has no grammY dependency.
 */

// ─── API types (mirror services/pronunciation, api_version 1) ───────────────

export interface Bilingual {
  am: string;
  en: string;
}

export interface PracticeSentence {
  id: string;
  level: 'beginner' | 'intermediate' | 'advanced';
  text: string;
  focus: Bilingual;
}

export interface WordToFix {
  word: string;
  score: number;
  sound: string | null;
  tip: Bilingual;
}

export interface PracticeFeedback {
  status: 'scored' | 'retry_audio' | 'incomplete';
  message: Bilingual | null;
  score: number;
  band: { key: string; emoji: string; am: string; en: string };
  accuracy: number;
  fluency: number;
  words_to_fix: WordToFix[];
  words: { word: string; score: number }[];
}

export interface AttemptResult {
  sentence: { id: string | null; text: string };
  feedback: PracticeFeedback;
}

// ─── Client ─────────────────────────────────────────────────────────────────

export class PronunciationServiceError extends Error {
  constructor(message: string, public status?: number, public code?: string) {
    super(message);
    this.name = 'PronunciationServiceError';
  }
}

export interface ClientOptions {
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function isPronunciationEnabled(): boolean {
  return Boolean(process.env.PRONUNCIATION_SERVICE_URL);
}

async function request<T>(path: string, init: RequestInit, opts: ClientOptions = {}): Promise<T> {
  const baseUrl = (opts.baseUrl ?? process.env.PRONUNCIATION_SERVICE_URL ?? '').replace(/\/+$/, '');
  if (!baseUrl) throw new PronunciationServiceError('PRONUNCIATION_SERVICE_URL is not set');
  const apiKey = opts.apiKey ?? process.env.PRONUNCIATION_API_KEY;
  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000);
  try {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
    if (apiKey) headers['X-Api-Key'] = apiKey;
    const res = await doFetch(`${baseUrl}${path}`, { ...init, headers, signal: controller.signal });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new PronunciationServiceError(body?.error?.message || `HTTP ${res.status}`, res.status, body?.error?.code);
    }
    return body as T;
  } finally {
    clearTimeout(timer);
  }
}

/** A sentence for the learner's level (CEFR or beginner/intermediate/advanced), avoiding `exclude`. */
export async function getNextSentence(level: string | null | undefined, exclude: string[] = [], opts?: ClientOptions): Promise<PracticeSentence> {
  const q = new URLSearchParams({ level: level || 'beginner', exclude: exclude.join(',') });
  const body = await request<{ sentence: PracticeSentence }>(`/v1/sentences/next?${q}`, { method: 'GET' }, opts);
  return body.sentence;
}

export async function getSentence(id: string, opts?: ClientOptions): Promise<PracticeSentence> {
  const body = await request<{ sentence: PracticeSentence }>(`/v1/sentences/${encodeURIComponent(id)}`, { method: 'GET' }, opts);
  return body.sentence;
}

/** Score a recording of a bank sentence. Any common audio format; Telegram voice notes as-is. */
export async function submitAttempt(sentenceId: string, audio: Uint8Array, opts?: ClientOptions): Promise<AttemptResult> {
  const body = await request<AttemptResult>(
    `/v1/attempts?sentence_id=${encodeURIComponent(sentenceId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: new Blob([audio as Uint8Array<ArrayBuffer>]),
    },
    opts
  );
  if (!body?.feedback || !Array.isArray(body.feedback.words_to_fix)) {
    throw new PronunciationServiceError('malformed response');
  }
  return body;
}

// ─── Telegram rendering ─────────────────────────────────────────────────────

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function bar(percent: number): string {
  const filled = Math.max(0, Math.min(10, Math.round(percent / 10)));
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

/** The practice prompt for a sentence, as Telegram HTML. */
export function formatPrompt(sentence: PracticeSentence): string {
  return (
    `🗣️ <b>Say it after Maraki</b>\n\n` +
    `ይህንን ዓረፍተ ነገር በድምፅ መልዕክት (voice note) ያንብቡ፦\n\n` +
    `📖 <b>${escapeHtml(sentence.text)}</b>\n\n` +
    `🎯 <i>ትኩረት፦ ${escapeHtml(sentence.focus.am)}</i>\n\n` +
    `🎙️ የማይክሮፎን ምልክቱን ተጭነው ይያዙ፣ ያንብቡ፣ ከዚያ ይልቀቁ።\n` +
    `<i>Hold the 🎤 button, read the sentence, then release.</i>`
  );
}

/** The service's feedback for an attempt, as Telegram HTML. */
export function formatFeedback(result: AttemptResult): string {
  const fb = result.feedback;
  if (fb.status === 'retry_audio' && fb.message) {
    return `🎙️ <b>${escapeHtml(fb.message.am)}</b>\n<i>${escapeHtml(fb.message.en)}</i>`;
  }
  if (fb.status === 'incomplete' && fb.message) {
    return (
      `🤔 <b>${escapeHtml(fb.message.am)}</b>\n\n<b>${escapeHtml(result.sentence.text)}</b>\n\n` +
      `<i>${escapeHtml(fb.message.en)}</i>`
    );
  }

  let msg =
    `${fb.band.emoji} <b>Pronunciation score: ${fb.score}/100</b>\n` +
    `${bar(fb.score)}\n` +
    `${escapeHtml(fb.band.am)} <i>${escapeHtml(fb.band.en)}</i>\n` +
    `\n🎯 Accuracy: <b>${fb.accuracy}</b>   🌊 Fluency: <b>${fb.fluency}</b>\n`;

  if (fb.words_to_fix.length === 0) {
    msg += `\n👏 ሁሉም ቃላት በግልጽ ተሰምተዋል! <i>Every word came through clearly.</i>\n`;
  } else {
    msg += `\n🔧 <b>የሚስተካከሉ ቃላት (Words to fix):</b>\n`;
    for (const w of fb.words_to_fix) {
      const sound = w.sound ? ` <code>/${escapeHtml(w.sound)}/</code>` : '';
      msg += `\n• <b>${escapeHtml(w.word)}</b>${sound}\n  💡 ${escapeHtml(w.tip.am)}\n`;
    }
  }
  msg += `\n<i>ቃላቱን ከተለማመዱ በኋላ "🔁 Try again" ይጫኑ።</i>`;
  return msg;
}
