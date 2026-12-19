import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import {
  PRACTICE_SENTENCES,
  normalizeLevel,
  pickSentence,
  findSentence,
  tipForWord,
  pickWeakWords,
  formatFeedback,
  scorePronunciation,
  scoreBand,
  toPercent,
  PronunciationResult,
  PronunciationServiceError,
} from '../src/utils/pronunciation.util.js';
import { handleVoiceMessage, pronounceCommand, PRONUNCIATION_MODE } from '../src/commands/pronounce.command.js';
import { getSession, setSession } from '../src/utils/redis.js';
import { apiService } from '../src/services/api.service.js';

// Shape of a real service response: an Amharic speaker reading "Please call Stella..." (Speech Accent Archive).
const sample: PronunciationResult = {
  total: 0.693, accuracy: 0.735, fluency: 0.722, prosodic: 0.7, completeness: 1,
  words: [
    { text: 'Please', prob: 0.921, weakest_phone: 'z' },
    { text: 'these', prob: 0.193, weakest_phone: 'i' },
    { text: 'snake', prob: 0.31, weakest_phone: 'eɪ' },
    { text: 'a', prob: 0.2, weakest_phone: 'ə' },
    { text: 'slabs', prob: 0.45, weakest_phone: 's' },
    { text: 'scoop', prob: 0.48, weakest_phone: 'u' },
    { text: 'store', prob: 0.891, weakest_phone: 'ɹ' },
  ],
  audio: { retry_recommended: false, issues: [] },
};

describe('sentence bank', () => {
  test('every level has sentences and ids are unique', () => {
    for (const level of ['beginner', 'intermediate', 'advanced'] as const) {
      expect(PRACTICE_SENTENCES.filter((s) => s.level === level).length).toBeGreaterThanOrEqual(5);
    }
    const ids = PRACTICE_SENTENCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('normalizeLevel maps CEFR and words', () => {
    expect(normalizeLevel('A2')).toBe('beginner');
    expect(normalizeLevel('B1')).toBe('intermediate');
    expect(normalizeLevel('intermediate')).toBe('intermediate');
    expect(normalizeLevel('C1')).toBe('advanced');
    expect(normalizeLevel(undefined)).toBe('beginner');
    expect(normalizeLevel('UNTESTED')).toBe('beginner');
  });

  test('pickSentence avoids recent sentences and stays in level', () => {
    const pool = PRACTICE_SENTENCES.filter((s) => s.level === 'beginner').map((s) => s.id);
    const recent = pool.slice(0, pool.length - 1);
    const s = pickSentence('beginner', recent, () => 0.5);
    expect(s.level).toBe('beginner');
    expect(s.id).toBe(pool[pool.length - 1]);
    // all used: falls back to the whole pool
    expect(pool).toContain(pickSentence('beginner', pool, () => 0.99).id);
    expect(findSentence('b2')?.text).toBe('The snake is in the snow.');
    expect(findSentence('nope')).toBeUndefined();
  });
});

describe('tips', () => {
  test('phone-based tips for the main Ethiopian trouble sounds', () => {
    expect(tipForWord('snake', 'eɪ')).toContain('ስኔይክ');
    expect(tipForWord('three', 'θ')).toContain('ምላስዎን');
    expect(tipForWord('these', 'ð')).toContain('"ዝ" ወይም "ድ"');
    expect(tipForWord('very', 'v')).toContain('ቭ');
  });

  test('initial s-cluster with weak /s/ gets the no-inserted-vowel tip', () => {
    expect(tipForWord('slabs', 's')).toContain('አናባቢ አይጨምሩ');
    expect(tipForWord('Stella', null)).toContain('አናባቢ አይጨምሩ');
  });

  test('spelling fallback when the phone is unknown', () => {
    expect(tipForWord('think', 'x')).toContain('ምላስዎን');
    expect(tipForWord('bags', null)).toContain('ባግሲ');
    expect(tipForWord('hello', null)).toContain('በክፍል');
  });
});

describe('feedback', () => {
  test('weak words: worst first, at most 3, articles skipped', () => {
    expect(pickWeakWords(sample).map((w) => w.text)).toEqual(['these', 'snake', 'slabs']);
  });

  test('score bands and percent clamp', () => {
    expect(toPercent(0.693)).toBe(69);
    expect(toPercent(null)).toBe(0);
    expect(toPercent(1.4)).toBe(100);
    expect(scoreBand(90).emoji).toBe('🌟');
    expect(scoreBand(75).emoji).toBe('✅');
    expect(scoreBand(65).emoji).toBe('💪');
    expect(scoreBand(40).emoji).toBe('🔁');
  });

  test('formats score, words to fix and Amharic tips', () => {
    const msg = formatFeedback('Please call Stella.', sample);
    expect(msg).toContain('69/100');
    expect(msg).toContain('<b>these</b>');
    expect(msg).toContain('<b>snake</b>');
    expect(msg).toContain('/eɪ/');
    expect(msg).not.toContain('<b>a</b>');
    expect(msg).not.toContain('<b>store</b>');
  });

  test('clean reading praises instead of listing words', () => {
    const msg = formatFeedback('Hi.', { total: 0.88, completeness: 1, words: [{ text: 'Hi', prob: 0.97 }] });
    expect(msg).toContain('88/100');
    expect(msg).toContain('Every word came through clearly');
  });

  test('noisy audio asks for a re-record', () => {
    const msg = formatFeedback('Hi.', { ...sample, audio: { retry_recommended: true } });
    expect(msg).toContain('too noisy or quiet');
    expect(msg).not.toContain('/100');
  });

  test('incomplete reading asks for the whole sentence (HTML-escaped)', () => {
    const msg = formatFeedback('Tom & Jerry <3', { ...sample, completeness: 0.3 });
    expect(msg).toContain('whole sentence');
    expect(msg).toContain('Tom &amp; Jerry &lt;3');
  });
});

describe('service client', () => {
  test('posts audio with text and key, returns parsed result', async () => {
    const fetchImpl = jest.fn(async (_url: any, _init: any) => ({ ok: true, status: 200, json: async () => sample })) as any;
    const res = await scorePronunciation(new Uint8Array([1, 2, 3]), 'I think these three are mine.', {
      baseUrl: 'http://pron:8790/', apiKey: 'secret', fetchImpl,
    });
    expect(res.total).toBe(0.693);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://pron:8790/score?text=I%20think%20these%20three%20are%20mine.');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Api-Key']).toBe('secret');
    expect(Buffer.from(await (init.body as Blob).arrayBuffer())).toEqual(Buffer.from([1, 2, 3]));
  });

  test('raises with status on service errors', async () => {
    const fetchImpl = jest.fn(async () => ({ ok: false, status: 422, json: async () => ({ error: 'recording is too short' }) })) as any;
    await expect(scorePronunciation(new Uint8Array([1]), 'x', { baseUrl: 'http://p', fetchImpl })).rejects.toMatchObject({
      name: 'PronunciationServiceError', status: 422, message: 'recording is too short',
    });
  });

  test('refuses to run without a service URL', async () => {
    await expect(scorePronunciation(new Uint8Array([1]), 'x', { baseUrl: '' })).rejects.toBeInstanceOf(PronunciationServiceError);
  });
});

describe('bot flow', () => {
  const userId = 777000111;
  const originalFetch = global.fetch;
  let ctx: any;

  beforeEach(async () => {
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

  test('/speak picks a sentence for the level and stores it', async () => {
    global.fetch = jest.fn(async () => { throw new Error('no network in tests'); }) as any; // TTS fails quietly
    await pronounceCommand(ctx);
    const s = await getSession(userId);
    expect(s?.mode).toBe(PRONUNCIATION_MODE);
    expect(findSentence(s?.pronSentenceId)?.level).toBe('intermediate');
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining(findSentence(s?.pronSentenceId)!.text), expect.anything());
  });

  test('voice note in practice mode is downloaded, scored and answered', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentenceId: 'b2' });
    const calls: string[] = [];
    global.fetch = jest.fn(async (url: any) => {
      calls.push(String(url));
      if (String(url).startsWith('https://api.telegram.org/file/botTEST/')) {
        return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array([9, 9]).buffer } as any;
      }
      return { ok: true, status: 200, json: async () => sample } as any;
    }) as any;
    await handleVoiceMessage(ctx);
    expect(calls[0]).toBe('https://api.telegram.org/file/botTEST/voice/file_1.oga');
    expect(calls[1]).toContain('http://pron.test/score?text=The%20snake%20is%20in%20the%20snow.');
    const [text, opts] = ctx.reply.mock.calls[0];
    expect(text).toContain('69/100');
    expect(opts.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data)).toEqual(['pron_retry', 'pron_next', 'back_to_main']);
  });

  test('over-long recordings are refused before download', async () => {
    await setSession(userId, { mode: PRONUNCIATION_MODE, pronSentenceId: 'b2' });
    ctx.message.voice.duration = 95;
    await handleVoiceMessage(ctx);
    expect(ctx.api.getFile).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('too long'), expect.anything());
  });

  test('feature off: friendly coming-soon message', async () => {
    delete process.env.PRONUNCIATION_SERVICE_URL;
    await pronounceCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringContaining('coming soon'), expect.anything());
  });
});
