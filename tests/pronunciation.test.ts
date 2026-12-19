import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import {
  AttemptResult,
  PracticeSentence,
  PronunciationServiceError,
  formatFeedback,
  formatPrompt,
  getNextSentence,
  submitAttempt,
} from '../src/utils/pronunciation.util.js';
import { handleVoiceMessage, pronounceCommand, pronounceRetry, PRONUNCIATION_MODE } from '../src/commands/pronounce.command.js';
import { getSession, setSession } from '../src/utils/redis.js';
import { apiService } from '../src/services/api.service.js';

// Shapes copied from the service (services/pronunciation, api_version 1).
const snow: PracticeSentence = {
  id: 'b2', level: 'beginner', text: 'The snake is in the snow.',
  focus: { am: 'sn- በቃል መጀመሪያ', en: 'sn- at the start of a word' },
};
const attempt: AttemptResult = {
  sentence: { id: 'b2', text: snow.text },
  feedback: {
    status: 'scored', message: null, score: 69,
    band: { key: 'getting_there', emoji: '💪', am: 'እየተሻሻለ ነው።', en: 'Getting there.' },
    accuracy: 74, fluency: 72,
    words_to_fix: [
      { word: 'snake', score: 31, sound: 'eɪ', tip: { am: '"ስኔይክ" እንጂ "ስኔክ" አይደለም።', en: 'snayk, not snek' } },
      { word: 'snow', score: 45, sound: 'oʊ', tip: { am: '"ስኖው"።', en: 'snow' } },
    ],
    words: [{ word: 'The', score: 95 }, { word: 'snake', score: 31 }],
  },
};
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as any;

describe('API client', () => {
  test('getNextSentence passes level, exclusions and key', async () => {
    const fetchImpl = jest.fn(async () => json(200, { sentence: snow })) as any;
    const s = await getNextSentence('B1', ['b1', 'b3'], { baseUrl: 'http://pron:8790/', apiKey: 'k', fetchImpl });
    expect(s).toEqual(snow);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://pron:8790/v1/sentences/next?level=B1&exclude=b1%2Cb3');
    expect(init.headers['X-Api-Key']).toBe('k');
  });

  test('submitAttempt posts the raw recording for a sentence id', async () => {
    const fetchImpl = jest.fn(async () => json(200, attempt)) as any;
    const r = await submitAttempt('b2', new Uint8Array([1, 2, 3]), { baseUrl: 'http://pron', fetchImpl });
    expect(r.feedback.score).toBe(69);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://pron/v1/attempts?sentence_id=b2');
    expect(init.method).toBe('POST');
    expect(Buffer.from(await (init.body as Blob).arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  test('service errors carry status and code', async () => {
    const fetchImpl = jest.fn(async () => json(422, { error: { code: 'too_short', message: 'recording is too short' } })) as any;
    await expect(submitAttempt('b2', new Uint8Array([1]), { baseUrl: 'http://p', fetchImpl })).rejects.toMatchObject({
      name: 'PronunciationServiceError', status: 422, code: 'too_short', message: 'recording is too short',
    });
  });

  test('refuses to run without a service URL or with a malformed reply', async () => {
    await expect(getNextSentence('A1', [], { baseUrl: '' })).rejects.toBeInstanceOf(PronunciationServiceError);
    const fetchImpl = jest.fn(async () => json(200, { nope: 1 })) as any;
    await expect(submitAttempt('b2', new Uint8Array([1]), { baseUrl: 'http://p', fetchImpl })).rejects.toThrow('malformed');
  });
});

describe('Telegram rendering', () => {
  test('prompt shows the sentence and Amharic focus, HTML-escaped', () => {
    const msg = formatPrompt({ ...snow, text: 'Tom & Jerry <3' });
    expect(msg).toContain('Tom &amp; Jerry &lt;3');
    expect(msg).toContain('sn- በቃል መጀመሪያ');
  });

  test('scored feedback shows score, words, sounds and Amharic tips', () => {
    const msg = formatFeedback(attempt);
    expect(msg).toContain('💪 <b>Pronunciation score: 69/100</b>');
    expect(msg).toContain('<b>snake</b> <code>/eɪ/</code>');
    expect(msg).toContain('"ስኔይክ" እንጂ "ስኔክ" አይደለም።');
    expect(msg).toContain('Accuracy: <b>74</b>');
  });

  test('clean reading praises instead of listing words', () => {
    const msg = formatFeedback({ ...attempt, feedback: { ...attempt.feedback, score: 90, words_to_fix: [] } });
    expect(msg).toContain('Every word came through clearly');
  });

  test('retry_audio and incomplete show the service message, not a score', () => {
    const message = { am: 'ድምፁ በግልጽ አልተሰማም።', en: 'Too noisy.' };
    const retry = formatFeedback({ ...attempt, feedback: { ...attempt.feedback, status: 'retry_audio', message } });
    expect(retry).toContain('Too noisy.');
    expect(retry).not.toContain('/100');
    const inc = formatFeedback({ ...attempt, feedback: { ...attempt.feedback, status: 'incomplete', message } });
    expect(inc).toContain(snow.text);
    expect(inc).not.toContain('/100');
  });
});

describe('bot flow', () => {
  const userId = 777000111;
  const originalFetch = global.fetch;
  let ctx: any;
  let calls: string[];

  // Routes: Telegram file download, the practice API, and Google TTS (fails, as it would offline).
  const fakeNetwork = (attemptBody: unknown = attempt, attemptStatus = 200) =>
    jest.fn(async (url: any) => {
      const u = String(url);
      calls.push(u);
      if (u.startsWith('https://api.telegram.org/file/botTEST/')) {
        return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([9, 9]).buffer } as any;
      }
      if (u.startsWith('http://pron.test/v1/sentences/next')) return json(200, { sentence: snow });
      if (u.startsWith('http://pron.test/v1/attempts')) return json(attemptStatus, attemptBody);
      throw new Error('offline');
    }) as any;

  beforeEach(async () => {
    calls = [];
    process.env.PRONUNCIATION_SERVICE_URL = 'http://pron.test';
    await setSession(userId, {});
    jest.spyOn(apiService, 'getUserByTelegramId').mockResolvedValue({ cefrLevel: 'B1' } as never);
    ctx = {
      from: { id: userId, first_name: 'Abebe' },
      message: { voice: { file_id: 'voice-1', duration: 4 } },
      api: { token: 'TEST', getFile: jest.fn(async () => ({ file_path: 'voice/file_1.oga' })) },
      reply: jest.fn(async () => true),
      replyWithVoice: jest.fn(async () => true),
      replyWithChatAction: jest.fn(async () => true),
    };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete process.env.PRONUNCIATION_SERVICE_URL;
    jest.restoreAllMocks();
  });

  test('voice note outside practice mode points to /speak', async () => {
    await handleVoiceMessage(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('/speak'), expect.anything());
  });

  test('/speak asks the service for a sentence at the learner level and stores it', async () => {
    global.fetch = fakeNetwork();
    await pronounceCommand(ctx);
    expect(calls.find((u) => u.includes('/v1/sentences/next'))).toContain('level=B1');
    const s = await getSession(userId);
    expect(s?.mode).toBe(PRONUNCIATION_MODE);
    expect(s?.pronSentence).toEqual(snow);
    expect(s?.pronRecent).toEqual(['b2']);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining(snow.text), expect.anything());
  });

  test('try again re-shows the stored sentence without a new fetch', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentence: snow });
    global.fetch = fakeNetwork();
    await pronounceRetry(ctx);
    expect(calls.some((u) => u.includes('/v1/sentences'))).toBe(false);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining(snow.text), expect.anything());
  });

  test('voice note in practice mode is downloaded, scored and answered', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentence: snow });
    global.fetch = fakeNetwork();
    await handleVoiceMessage(ctx);
    expect(calls).toEqual(['https://api.telegram.org/file/botTEST/voice/file_1.oga', 'http://pron.test/v1/attempts?sentence_id=b2']);
    const [text, opts] = ctx.reply.mock.calls[0];
    expect(text).toContain('69/100');
    expect(opts.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data)).toEqual(['pron_retry', 'pron_next', 'back_to_main']);
  });

  test('unreadable audio asks for a re-record', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentence: snow });
    global.fetch = fakeNetwork({ error: { code: 'unreadable_audio', message: 'x' } }, 422);
    await handleVoiceMessage(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('record it again'), expect.anything());
  });

  test('over-long recordings are refused before download', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentence: snow });
    ctx.message.voice.duration = 95;
    await handleVoiceMessage(ctx);
    expect(ctx.api.getFile).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('too long'), expect.anything());
  });

  test('service down: friendly message, no crash', async () => {
    global.fetch = jest.fn(async () => { throw new Error('ECONNREFUSED'); }) as any;
    await pronounceCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('unavailable right now'), expect.anything());
  });

  test('feature off: friendly coming-soon message', async () => {
    delete process.env.PRONUNCIATION_SERVICE_URL;
    await pronounceCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('coming soon'), expect.anything());
  });
});
