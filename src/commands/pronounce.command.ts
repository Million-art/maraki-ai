import { Context, InlineKeyboard, InputFile } from 'grammy';
import * as googleTTS from 'google-tts-api';
import { apiService } from '../services/api.service.js';
import { getSession, setSession } from '../utils/redis.js';
import { checkRateLimit } from '../utils/security.util.js';
import {
  PracticeSentence,
  formatFeedback,
  formatPrompt,
  getNextSentence,
  isPronunciationEnabled,
  submitAttempt,
} from '../utils/pronunciation.util.js';

// Telegram front end for the pronunciation practice API. The exercise itself (sentences,
// scoring, tips) lives in services/pronunciation so the mobile app can reuse it unchanged.

export const PRONUNCIATION_MODE = 'pronunciation';
const MAX_VOICE_SECONDS = 30;
const RECENT_KEEP = 5;

const DISABLED_MSG =
  '🎙️ የድምፅ ልምምዱ በቅርቡ ይጀምራል! እስከዚያው ድረስ በ Voice App ከ Maraki ጋር መነጋገር ይችላሉ።\n' +
  '<i>Pronunciation practice is coming soon. Meanwhile you can talk with Maraki in the Voice App.</i>';

function promptKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('➡️ Another sentence', 'pron_next').text('⬅️ Menu', 'back_to_main');
}

function feedbackKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('🔁 Try again', 'pron_retry').text('➡️ Next sentence', 'pron_next').row().text('⬅️ Menu', 'back_to_main');
}

async function sendModelAudio(ctx: Context, text: string): Promise<void> {
  try {
    const parts = await googleTTS.getAllAudioBase64(text, { lang: 'en', slow: true, timeout: 12000 });
    if (parts?.length) {
      const audio = Buffer.concat(parts.map((p) => Buffer.from(p.base64, 'base64')));
      await ctx.replyWithVoice(new InputFile(audio, 'maraki_model.mp3'));
    }
  } catch (e: any) {
    console.warn('[Pronunciation] Model audio failed:', e?.message || e);
  }
}

async function sendPrompt(ctx: Context, sentence: PracticeSentence, withAudio: boolean): Promise<void> {
  if (withAudio) await sendModelAudio(ctx, sentence.text);
  await ctx.reply(formatPrompt(sentence), { parse_mode: 'HTML', reply_markup: promptKeyboard() });
}

const UNAVAILABLE_MSG =
  '⚠️ የድምፅ ልምምዱ አሁን አይገኝም። እባክዎ ትንሽ ቆይተው ይሞክሩ። <i>Pronunciation practice is unavailable right now — please try again shortly.</i>';

async function userLevel(userId: number): Promise<string> {
  try {
    const user: any = await apiService.getUserByTelegramId(userId);
    return user?.cefrLevel || user?.level || 'beginner';
  } catch {
    return 'beginner';
  }
}

/** /speak and the "pronounce" / "pron_next" buttons: start or advance practice. */
export async function pronounceCommand(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  if (!isPronunciationEnabled()) {
    await ctx.reply(DISABLED_MSG, { parse_mode: 'HTML' });
    return;
  }
  const session = (await getSession(ctx.from.id)) || {};
  const recent: string[] = Array.isArray(session.pronRecent) ? session.pronRecent : [];
  let sentence: PracticeSentence;
  try {
    sentence = await getNextSentence(await userLevel(ctx.from.id), recent);
  } catch (e: any) {
    console.error('[Pronunciation] Could not fetch a sentence:', e?.message || e);
    await ctx.reply(UNAVAILABLE_MSG, { parse_mode: 'HTML' });
    return;
  }
  await setSession(ctx.from.id, {
    ...session,
    mode: PRONUNCIATION_MODE,
    pronSentence: sentence,
    pronRecent: [sentence.id, ...recent.filter((id) => id !== sentence.id)].slice(0, RECENT_KEEP),
    timestamp: Date.now(),
    userId: ctx.from.id,
  });
  await sendPrompt(ctx, sentence, true);
}

/** "pron_retry" button: show the same sentence again. */
export async function pronounceRetry(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const session = await getSession(ctx.from.id);
  const sentence: PracticeSentence | undefined = session?.pronSentence;
  if (!sentence?.id || session?.mode !== PRONUNCIATION_MODE) {
    await pronounceCommand(ctx);
    return;
  }
  await sendPrompt(ctx, sentence, true);
}

async function downloadTelegramFile(ctx: Context, fileId: string): Promise<Uint8Array> {
  const file = await ctx.api.getFile(fileId);
  if (!file.file_path) throw new Error('Telegram returned no file_path');
  const res = await fetch(`https://api.telegram.org/file/bot${ctx.api.token}/${file.file_path}`);
  if (!res.ok) throw new Error(`Telegram file download failed: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Voice notes and audio messages. Scored when the learner is in pronunciation mode. */
export async function handleVoiceMessage(ctx: Context): Promise<void> {
  if (!ctx.from || !ctx.message) return;
  const media = ctx.message.voice || ctx.message.audio;
  if (!media) return;

  const session = await getSession(ctx.from.id);
  const sentence: PracticeSentence | undefined = session?.pronSentence;
  if (session?.mode !== PRONUNCIATION_MODE || !sentence?.id) {
    await ctx.reply(
      isPronunciationEnabled()
        ? '🎙️ የድምፅ መልዕክትዎ ደርሷል! አጠራርዎን ለመለማመድ /speak ይጫኑ — ዓረፍተ ነገር እሰጥዎታለሁ፣ እርስዎ ያነባሉ፣ እኔ ነጥብ እሰጣለሁ።\n' +
          '<i>To practise pronunciation, tap /speak: I give you a sentence, you read it, I score it.</i>'
        : DISABLED_MSG,
      { parse_mode: 'HTML' }
    );
    return;
  }

  if (!isPronunciationEnabled()) {
    await ctx.reply(DISABLED_MSG, { parse_mode: 'HTML' });
    return;
  }

  if ((media.duration ?? 0) > MAX_VOICE_SECONDS) {
    await ctx.reply(`⏱️ ቅጂው ረዥም ነው። እባክዎ ዓረፍተ ነገሩን ብቻ ያንብቡ (ከ${MAX_VOICE_SECONDS} ሰከንድ በታች)።\n<i>That recording is too long — just read the sentence.</i>`, { parse_mode: 'HTML' });
    return;
  }

  if (!(await checkRateLimit(`pronunciation:${ctx.from.id}`, 40, 60 * 60))) {
    await ctx.reply('⏳ ብዙ ሞክረዋል! ትንሽ እረፍት ወስደው በቅርቡ ይመለሱ። <i>Take a short break and come back soon.</i>', { parse_mode: 'HTML' });
    return;
  }

  try {
    await ctx.replyWithChatAction('typing').catch(() => {});
    const audio = await downloadTelegramFile(ctx, media.file_id);
    const result = await submitAttempt(sentence.id, audio);
    const fb = result.feedback;
    console.log(`[Pronunciation] user ${ctx.from.id} sentence ${sentence.id} ${fb.status} ${fb.score} fix ${fb.words_to_fix.length}`);
    await ctx.reply(formatFeedback(result), { parse_mode: 'HTML', reply_markup: feedbackKeyboard() });
  } catch (e: any) {
    console.error('[Pronunciation] Scoring failed:', e?.message || e);
    const unreadable = e?.status === 422 || e?.status === 415;
    await ctx.reply(
      unreadable
        ? '🎙️ ቅጂውን ማዳመጥ አልቻልኩም። እባክዎ እንደገና ይቅዱ። <i>I couldn\'t hear that recording — please record it again.</i>'
        : UNAVAILABLE_MSG,
      { parse_mode: 'HTML', reply_markup: feedbackKeyboard() }
    );
  }
}
