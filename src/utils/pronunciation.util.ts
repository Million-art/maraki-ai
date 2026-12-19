/**
 * "Say it after Maraki" — pronunciation practice helpers.
 *
 * The bot sends a sentence built around sounds Ethiopian learners commonly find hard
 * (th, s-clusters at the start of words, the /eɪ/ in "snake", final -s/-z, v, short vs long i),
 * the learner replies with a voice note, and the pronunciation service scores it.
 * This module holds the sentence bank, the Amharic tips, the service client and the
 * feedback formatter. It has no Telegram dependencies so it can be unit-tested directly.
 */

export type PracticeLevel = 'beginner' | 'intermediate' | 'advanced';

export interface PracticeSentence {
  id: string;
  level: PracticeLevel;
  text: string;
  /** Short Amharic note on what this sentence trains. */
  focusAm: string;
}

export const PRACTICE_SENTENCES: PracticeSentence[] = [
  // Beginner: short, everyday, one or two target sounds each.
  { id: 'b1', level: 'beginner', text: 'I think these three are mine.', focusAm: 'th (θ / ð) እና ረዥም "ee"' },
  { id: 'b2', level: 'beginner', text: 'The snake is in the snow.', focusAm: 'sn- በቃል መጀመሪያ እና "ay" / "oh" ድምፆች' },
  { id: 'b3', level: 'beginner', text: 'Please call Stella.', focusAm: 'st- በቃል መጀመሪያ' },
  { id: 'b4', level: 'beginner', text: 'We need two spoons.', focusAm: 'sp- እና የመጨረሻው -s (z)' },
  { id: 'b5', level: 'beginner', text: 'Thank you very much.', focusAm: 'th (θ) እና v' },
  { id: 'b6', level: 'beginner', text: 'I take the bus to school.', focusAm: '"ay" (take) እና sk- (school)' },
  { id: 'b7', level: 'beginner', text: 'This is my sister\'s phone.', focusAm: 'th (ð)፣ -s (z) እና "oh"' },
  { id: 'b8', level: 'beginner', text: 'I drink coffee with my brother.', focusAm: 'th (ð) እና dr- በቃል መጀመሪያ' },

  // Intermediate: longer sentences with Ethiopian settings.
  { id: 'i1', level: 'intermediate', text: 'Ethiopia has thirteen months of sunshine.', focusAm: 'th (θ) እና "ur" (thir-)' },
  { id: 'i2', level: 'intermediate', text: 'My sister sells spices at Merkato.', focusAm: 'sp- እና የመጨረሻው -s' },
  { id: 'i3', level: 'intermediate', text: 'These students study English every day.', focusAm: 'st- እና ð / ረዥም "ee"' },
  { id: 'i4', level: 'intermediate', text: 'We visited the stone churches in Lalibela.', focusAm: 'v፣ st- እና "oh" (stone)' },
  { id: 'i5', level: 'intermediate', text: 'The bus from Bole to Piassa is full.', focusAm: 'ð (the) እና አጭር "u" (full)' },
  { id: 'i6', level: 'intermediate', text: 'Three thick snakes slept near the stream.', focusAm: 'θ፣ sn- / sl- / str- እና "ay"' },
  { id: 'i7', level: 'intermediate', text: 'Please bring the black bags from the store.', focusAm: 'br- / bl- እና "a" (æ) በ bags' },
  { id: 'i8', level: 'intermediate', text: 'The weather this month is very warm.', focusAm: 'ð / θ፣ v እና w' },

  // Advanced: dense clusters and connected speech.
  { id: 'a1', level: 'advanced', text: 'Strong students think through their mistakes.', focusAm: 'str-፣ θ / ð እና -ks' },
  { id: 'a2', level: 'advanced', text: 'Thirty-three thousand people thanked the speaker.', focusAm: 'θ በተደጋጋሚ እና -ked (t)' },
  { id: 'a3', level: 'advanced', text: 'She thoroughly explained the strategy to the board.', focusAm: 'θ፣ str- እና -ained (d)' },
  { id: 'a4', level: 'advanced', text: 'Whether the weather is warm or cold, we will travel.', focusAm: 'ð፣ w እና v' },
  { id: 'a5', level: 'advanced', text: 'The sixth sheep\'s sick.', focusAm: 'ks-θ-s ተደራራቢ ተነባቢዎች' },
  { id: 'a6', level: 'advanced', text: 'Small businesses in Addis grew steadily this year.', focusAm: 'sm- / st- እና -sses (ɪz)' },
];

export function normalizeLevel(level?: string | null): PracticeLevel {
  const l = (level || '').toLowerCase();
  if (l.startsWith('adv') || l === 'c1' || l === 'c2') return 'advanced';
  if (l.startsWith('inter') || l === 'b1' || l === 'b2') return 'intermediate';
  return 'beginner';
}

/** Pick a sentence for the level, avoiding the ones in `recent` when possible. */
export function pickSentence(level: PracticeLevel, recent: string[] = [], rand: () => number = Math.random): PracticeSentence {
  const pool = PRACTICE_SENTENCES.filter((s) => s.level === level);
  const fresh = pool.filter((s) => !recent.includes(s.id));
  const choices = fresh.length > 0 ? fresh : pool;
  return choices[Math.floor(rand() * choices.length) % choices.length];
}

export function findSentence(id?: string | null): PracticeSentence | undefined {
  return PRACTICE_SENTENCES.find((s) => s.id === id);
}

// ─── Tips ────────────────────────────────────────────────────────────────────

/** Tips keyed by the IPA symbol the scorer reports as a word's weakest sound. */
const PHONE_TIPS: Record<string, string> = {
  'θ': 'ምላስዎን በጥርሶችዎ መካከል ትንሽ አውጥተው አየር ይንፉ — "ት" ወይም "ስ" አይደለም።',
  'ð': 'ምላስዎን በጥርሶችዎ መካከል አድርገው ድምፅ ያውጡ — "ዝ" ወይም "ድ" አይደለም።',
  'eɪ': '"ኤ" ብለው በ"ይ" ይጨርሱ — "ስኔይክ" እንጂ "ስኔክ" አይደለም።',
  'oʊ': '"ኦ" ብለው በ"ው" ይጨርሱ — "ስኖው"።',
  'aɪ': '"አ" ብለው በ"ይ" ይጨርሱ — "ማይ"።',
  'aʊ': '"አ" ብለው በ"ው" ይጨርሱ — "ሃው"።',
  'æ': 'አፍዎን ሰፋ አድርገው ይክፈቱ፤ በ"ኣ" እና "ኤ" መካከል ያለ ድምፅ ነው።',
  'i': '"ኢ"ን ረዘም አድርገው ይበሉ፤ ፈገግ እንዳሉ ከንፈርዎን ይዘርጉ።',
  'iː': '"ኢ"ን ረዘም አድርገው ይበሉ፤ ፈገግ እንዳሉ ከንፈርዎን ይዘርጉ።',
  'ɪ': 'አጭርና ዘና ያለ "ኢ" ነው — ረዥም አያድርጉት።',
  'u': 'ከንፈርዎን አሹለው ረዥም "ኡ" ይበሉ።',
  'uː': 'ከንፈርዎን አሹለው ረዥም "ኡ" ይበሉ።',
  'ʊ': 'አጭርና ዘና ያለ "ኡ" ነው — ከንፈርዎን ብዙ አያሹሉ።',
  'ɛ': 'አጭር "ኤ" ነው — "ስቴላ"።',
  'ə': 'ዘና ያለ አጭር "አ" (ə) ነው — አያጥብቁት።',
  'ʌ': 'አጭር "አ" ነው — አፍዎን ብዙ ሳይከፍቱ።',
  'ɑ': 'አፍዎን ከፍተው ረዘም ያለ "ኣ" ይበሉ።',
  'ɔ': 'ከንፈርዎን ክብ አድርገው "ኦ" ይበሉ።',
  'ɜ˞': '"ኧር" — አፍዎን ዘና አድርገው ምላስዎን ወደ ኋላ ይጠቅልሉ።',
  'ɝ': '"ኧር" — አፍዎን ዘና አድርገው ምላስዎን ወደ ኋላ ይጠቅልሉ።',
  'ɚ': '"ኧር" — አፍዎን ዘና አድርገው ምላስዎን ወደ ኋላ ይጠቅልሉ።',
  'ɹ': 'ምላስዎን አያንቀጥቅጡ፤ ወደ ኋላ ጠቅለል አድርገው ለስላሳ "ር" ይበሉ።',
  'z': 'መጨረሻው "ዝ" ይመስላል — እንደ ንብ "ዝዝዝ" ይበሉ።',
  'v': 'የላይኛ ጥርሶችዎን በታችኛው ከንፈርዎ ላይ አድርገው "ቭ" ይበሉ — "ብ" አይደለም።',
  'w': 'ከንፈርዎን ክብ አድርገው "ው" ብለው ይጀምሩ — "ቭ" አይደለም።',
  'ŋ': '"ንግ" ብለው በአፍንጫ ይጨርሱ፤ "ግ"ን አይጥሩት።',
  's': 'ቀጭን "ስ" ነው — ከ"ስ" በፊት አናባቢ አይጨምሩ።',
  'k': 'ቃሉን በ"ክ" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።',
  't': 'ቃሉን በ"ት" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።',
  'd': 'ቃሉን በ"ድ" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።',
};

const CLUSTER_TIP = 'ከ"s" በፊት ወይም በተነባቢዎቹ መካከል አናባቢ አይጨምሩ — "እስኔክ" ወይም "ሲኔክ" ሳይሆን "ስኔይክ"።';
const FINAL_CONSONANT_TIP = 'ቃሉን በአናባቢ አይጨርሱ — "ባግስ" እንጂ "ባግሲ" አይደለም።';
const GENERIC_TIP = 'ቃሉን ቀስ ብለው በክፍል በክፍል ይበሉት፤ ከዚያ ሙሉውን ዓረፍተ ነገር ይድገሙ።';

const INITIAL_S_CLUSTER = /^s[ptkcmnlwq]/i;
const INITIAL_CLUSTER = /^(s[ptkcmnlwq]|[bcdfgkpt][lr]|thr|str|spr|scr|spl)/i;
const FINAL_CLUSTER = /[bcdfgkpstvxz]{2,}s?$|[bdgkpt]s$/i;

/** Pick an Amharic tip for a weak word, from its weakest sound first, then its spelling. */
export function tipForWord(word: string, weakestPhone?: string | null): string {
  const w = word.toLowerCase().replace(/[^a-z']/g, '');
  const phone = (weakestPhone || '').trim();

  // A weak /s/ or the first consonant of a word starting with a cluster is almost always
  // an inserted vowel ("isnake", "sinake"), so give the cluster tip.
  if (INITIAL_S_CLUSTER.test(w) && (phone === 's' || phone === '' || !PHONE_TIPS[phone])) return CLUSTER_TIP;
  if (phone && PHONE_TIPS[phone]) return PHONE_TIPS[phone];

  if (w.startsWith('th')) return PHONE_TIPS['θ'];
  if (INITIAL_CLUSTER.test(w)) return CLUSTER_TIP;
  if (FINAL_CLUSTER.test(w)) return FINAL_CONSONANT_TIP;
  if (w.includes('v')) return PHONE_TIPS['v'];
  return GENERIC_TIP;
}

// ─── Service result & feedback ──────────────────────────────────────────────

export interface PronunciationWord {
  text: string;
  prob: number;
  weakest_phone?: string | null;
  weakest_phone_prob?: number | null;
}

export interface PronunciationResult {
  total: number | null;
  accuracy?: number | null;
  fluency?: number | null;
  prosodic?: number | null;
  completeness?: number | null;
  words: PronunciationWord[];
  audio?: { retry_recommended?: boolean; issues?: string[] };
  warnings?: string[];
  duration_s?: number;
}

/** Below this word score a word is worth fixing. Calibrated on Speech Accent Archive readings:
 *  native speakers almost never fall under 0.5 on a word; Ethiopian speakers often do on
 *  "snake", "these", "slabs", "scoop", "three". */
export const WEAK_WORD_THRESHOLD = 0.5;
const SKIP_WORDS = new Set(['a', 'an']);

export function pickWeakWords(result: PronunciationResult, max = 3): PronunciationWord[] {
  return result.words
    .filter((w) => w.prob < WEAK_WORD_THRESHOLD && !SKIP_WORDS.has(w.text.toLowerCase().replace(/[^a-z]/g, '')))
    .sort((a, b) => a.prob - b.prob)
    .slice(0, max);
}

export function toPercent(x: number | null | undefined): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) return 0;
  return Math.max(0, Math.min(100, Math.round(x * 100)));
}

/** Score bands. Native US speakers' median total is ~82 on this scale, Ethiopian speakers' ~70. */
export function scoreBand(percent: number): { emoji: string; en: string; am: string } {
  if (percent >= 85) return { emoji: '🌟', en: 'Excellent!', am: 'በጣም ጥሩ!' };
  if (percent >= 72) return { emoji: '✅', en: 'Good — clear and easy to understand.', am: 'ጥሩ ነው — በግልጽ ይሰማል።' };
  if (percent >= 60) return { emoji: '💪', en: 'Getting there.', am: 'እየተሻሻለ ነው።' };
  return { emoji: '🔁', en: 'Let\'s practise this one again.', am: 'እንደገና እንለማመደው።' };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function bar(percent: number): string {
  const filled = Math.round(percent / 10);
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

/** Build the HTML feedback message for a scored attempt. */
export function formatFeedback(sentence: string, result: PronunciationResult): string {
  if (result.audio?.retry_recommended) {
    return (
      `🎙️ <b>ድምፁ በግልጽ አልተሰማም።</b>\n` +
      `ጸጥ ያለ ቦታ ሆነው ስልኩን ወደ አፍዎ አቅርበው እንደገና ይቅዱ።\n` +
      `<i>The recording was too noisy or quiet. Find a quiet spot, hold the phone closer and try again.</i>`
    );
  }

  const completeness = typeof result.completeness === 'number' ? result.completeness : 1;
  if (completeness < 0.6) {
    return (
      `🤔 <b>ሙሉውን ዓረፍተ ነገር አልሰማሁም።</b>\n` +
      `እባክዎ ይህንን ዓረፍተ ነገር በሙሉ ያንብቡ፦\n<b>${escapeHtml(sentence)}</b>\n` +
      `<i>I couldn't hear the whole sentence — please read all of it.</i>`
    );
  }

  const total = toPercent(result.total);
  const band = scoreBand(total);
  const weak = pickWeakWords(result);

  let msg =
    `${band.emoji} <b>Pronunciation score: ${total}/100</b>\n` +
    `${bar(total)}\n` +
    `${band.am} <i>${band.en}</i>\n`;

  if (typeof result.accuracy === 'number' && typeof result.fluency === 'number') {
    msg += `\n🎯 Accuracy: <b>${toPercent(result.accuracy)}</b>   🌊 Fluency: <b>${toPercent(result.fluency)}</b>\n`;
  }

  if (weak.length === 0) {
    msg += `\n👏 ሁሉም ቃላት በግልጽ ተሰምተዋል! <i>Every word came through clearly.</i>\n`;
  } else {
    msg += `\n🔧 <b>የሚስተካከሉ ቃላት (Words to fix):</b>\n`;
    for (const w of weak) {
      const phone = w.weakest_phone ? ` <code>/${escapeHtml(w.weakest_phone)}/</code>` : '';
      msg += `\n• <b>${escapeHtml(w.text)}</b>${phone}\n  💡 ${tipForWord(w.text, w.weakest_phone)}\n`;
    }
  }

  msg += `\n<i>ቃላቱን ከተለማመዱ በኋላ "🔁 Try again" ይጫኑ።</i>`;
  return msg;
}

// ─── Service client ─────────────────────────────────────────────────────────

export class PronunciationServiceError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
    this.name = 'PronunciationServiceError';
  }
}

export function isPronunciationEnabled(): boolean {
  return Boolean(process.env.PRONUNCIATION_SERVICE_URL);
}

/** Send a voice note to the pronunciation service and return its summary. */
export async function scorePronunciation(
  audio: Uint8Array,
  text: string,
  opts: { baseUrl?: string; apiKey?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<PronunciationResult> {
  const baseUrl = (opts.baseUrl ?? process.env.PRONUNCIATION_SERVICE_URL ?? '').replace(/\/+$/, '');
  if (!baseUrl) throw new PronunciationServiceError('PRONUNCIATION_SERVICE_URL is not set');
  const apiKey = opts.apiKey ?? process.env.PRONUNCIATION_API_KEY;
  const doFetch = opts.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20000);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
    if (apiKey) headers['X-Api-Key'] = apiKey;
    const res = await doFetch(`${baseUrl}/score?text=${encodeURIComponent(text)}`, {
      method: 'POST',
      headers,
      body: new Blob([audio as Uint8Array<ArrayBuffer>]),
      signal: controller.signal,
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new PronunciationServiceError(body?.error || `HTTP ${res.status}`, res.status);
    if (!Array.isArray(body?.words)) throw new PronunciationServiceError('malformed response');
    return body as PronunciationResult;
  } finally {
    clearTimeout(timer);
  }
}
