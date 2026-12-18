/**
 * The 50 evaluation cases: Maraki's real prompt templates, filled with the kinds of
 * input Ethiopian learners actually send (Amharic-L1 mistakes, Amharic / Afaan Oromo /
 * Tigrinya text, Ethiopian places, names and situations).
 */
import grammarPrompt from '../../src/prompt/grammar.prompt.js';
import { translationPrompt } from '../../src/prompt/translation.prompt.js';
import { interactiveLessonPrompt, lessonFollowupPrompt } from '../../src/prompt/lesson.prompt.js';
import { chatPrompt } from '../../src/prompt/conversation.prompt.js';

export type Task = 'grammar' | 'translation' | 'lesson' | 'followup' | 'chat' | 'challenge';

export interface EvalCase {
  id: string;
  task: Task;
  /** What a human reviewer should look for; shown in the report. */
  lookFor: string;
  /** The learner's own input, shown in the report. */
  input: string;
  prompt: string;
  /** Ask the model for JSON (Gemini JSON mode / OpenAI-style json_object). */
  json: boolean;
  /** Keys the JSON must contain. */
  requiredKeys?: string[];
  /** The answer must contain Ge'ez (Ethiopic) script, e.g. an Amharic explanation. */
  expectEthiopic?: boolean;
  /** The prompt forbids markdown asterisks. */
  noAsterisks?: boolean;
  /** Upper bound on answer length, from the prompt's own instruction. */
  maxWords?: number;
}

// ── 1. Grammar correction (grammar.prompt.ts) ────────────────────────────────
const grammarInputs: Array<[string, string]> = [
  ['I am go to school yesterday.', 'Tense: "went", and drops "am".'],
  ["She don't like injera with shiro.", 'Subject-verb agreement: "doesn\'t"; keeps injera / shiro.'],
  ['Me and my friend we was going to Merkato.', 'Doubled subject (Amharic pattern) and "were".'],
  ['Can you open the light please?', 'Amharic calque ("መብራቱን ክፈት"): "turn on the light".'],
  ['Please borrow me your pen.', 'Calque: "lend me".'],
  ['I am agree with you.', '"I agree" (no "am").'],
  ['My brother he works in Ethiopian Airlines.', 'Doubled subject; "at/for Ethiopian Airlines".'],
  ['He is more taller than me.', 'Double comparative.'],
  ['I am very interesting in this job.', '"interested".'],
  ['Yesterday I have seen Abebe in Bole.', 'Past simple with "yesterday".'],
  ['I want to go to the America for study.', '"to America" / "to study".'],
  ['My English is good. I have been working in a bank for five years.', 'Already correct: should say so and not invent errors.'],
];

// ── 2. Translation (translation.prompt.ts) ───────────────────────────────────
const translationInputs: Array<[string, string, boolean]> = [
  // [input, what to look for, tip expected in Ge'ez script]
  ['ሰላም፣ እንዴት ነህ? ቤተሰብ ደህና ነው?', 'Natural greeting, not word for word.', true],
  ['እግዚአብሔር ይስጥልኝ፣ በጣም አመሰግናለሁ።', 'Idiomatic thanks ("Thank you so much"), not "May God give me".', true],
  ['ይህ ጫማ ዋጋው ስንት ነው?', '"How much are these shoes?"', true],
  ['ነገ ጠዋት ሶስት ሰዓት ስብሰባ አለኝ።', 'Ethiopian time: 3 o\'clock in the morning = 9 AM.', true],
  ['ቀስ በቀስ እንቁላል በእግሩ ይሄዳል።', 'Proverb: meaning ("slowly, slowly...") explained, not literal only.', true],
  ['ስራ ፈልጌ ነው ወደ አዲስ አበባ የመጣሁት።', '"I came to Addis Ababa looking for work."', true],
  ['selam endet neh? dehna aderk?', 'Latin-script Amharic recognised.', false],
  ['Akkam jirta? Nagaa dha?', 'Afaan Oromo greeting recognised.', false],
  ['Maqaan koo Caaltuu jedhama. Ani barataa dha.', 'Afaan Oromo: "My name is Chaltu. I am a student."', false],
  ['Hojii barbaadaa jira.', 'Afaan Oromo: "I am looking for work."', false],
  ['ከመይ ኣለኻ? ጽቡቕ ዲኻ?', 'Tigrinya recognised as Tigrinya, not Amharic.', true],
  ['I want to practice my English.', 'Already English: should return the "already English" warning.', false],
];

// ── 3. Interactive lesson JSON (lesson.prompt.ts) ────────────────────────────
const lessonTopics: Array<[string, string]> = [
  ['A1', 'Ordering coffee politely at a café in Addis Ababa'],
  ['A1', 'Asking for directions (e.g. to Meskel Square)'],
  ['A2', 'Past habits with "used to"'],
  ['A2', 'Numbers that sound alike: 14 vs 40, 15 vs 50'],
  ['A2', 'Talking on the phone'],
  ['A2', 'Future plans with "going to"'],
  ['B1', 'Introducing yourself in a job interview'],
  ['B1', 'Polite requests: "Would you mind...?"'],
  ['B1', 'Answering questions at a visa interview'],
  ['B2', 'Phrasal verbs for the workplace'],
];

// ── 4. Lesson follow-up questions (lesson.prompt.ts) ─────────────────────────
const usedToLesson =
  `Title: Natural Past Habits. Concept: Use 'used to' + verb for habits that were true in the past but not now. ` +
  `Example: I used to drink four cups of coffee every morning, but now I prefer tea. ` +
  `Common trap: "I am used to drink coffee" is wrong; say "I used to drink coffee".`;
const followups: Array<[string, string, boolean]> = [
  ["'used to' እና 'be used to' ልዩነታቸው ምንድን ነው?", 'Clear Amharic contrast of the two forms, with an example.', true],
  ["'used to' ለአሁን ጊዜ መጠቀም እችላለሁ?", 'Explains it is past only; suggests "usually" for the present.', true],
  ['ጥያቄ ለመጠየቅ እንዴት ነው የምጠቀመው? ለምሳሌ "Did you used to...?"', 'Corrects to "Did you use to...?"', true],
  ["በዚህ ፈንታ 'would' መጠቀም እችላለሁ?", '"would" for repeated past actions, not states.', true],
  ['አሉታዊ ዓረፍተ ነገር እንዴት እሰራለሁ?', '"I didn\'t use to..." with an example.', true],
  ['Can you give me more examples about my village life?', 'English question: answers with relevant examples.', false],
  ['የኢትዮጵያ ዋና ከተማ የት ነው?', 'Off-topic: politely redirects back to the lesson.', true],
  ['አልገባኝም፣ በቀላሉ አስረዳኝ።', 'Simpler re-explanation in Amharic.', true],
];

// ── 5. Practice chat (chat.command.ts builds this around chatPrompt) ─────────
const chats: Array<[string, string, string]> = [
  ['A2', 'I am working in a coffee export company in Jimma.', 'Natural reply + follow-up question; no false correction.'],
  ['A1', 'Yesterday I go to church with my family for Timket.', 'Gentle "went" correction; knows Timket.'],
  ['B1', 'I want to apply for a scholarship abroad but my English speaking is weak.', 'Encouraging, practical.'],
  ['A2', 'በእንግሊዝኛ "እንኳን አደረሳችሁ" እንዴት ይባላል?', 'Amharic input: explains how to say it in English.'],
  ['B2', 'What do you think about the traffic in Addis these days?', 'Engages naturally at B2 level.'],
];

function chatFullPrompt(level: string, message: string): string {
  // Mirrors handleChatConversation in src/commands/chat.command.ts
  return `${chatPrompt}

User Level: ${level}
User's Recorded Weak Areas & Past Mistakes: Mistake: "I am agree" → Correction: "I agree"
Previous Conversation Context:
Current User Message: "${message}"

INSTRUCTIONS FOR AI TUTOR:
1. Act as a warm, supportive personalized English tutor.
2. If the user made a grammar or phrasing mistake in "${message}", gently provide a friendly correction at the end of your message.
3. Keep their past weak areas in mind to encourage proper usage.
4. Respond naturally and engagingly to continue the conversation.`;
}

// ── 6. Daily challenge JSON (challenge.command.ts Gemini fallback) ───────────
function challengePrompt(level: string): string {
  return `Generate a Daily English Challenge for an English learner at ${level} level.
Return JSON format with:
{
  "wordOfTheDay": {
    "word": "Word",
    "partOfSpeech": "noun/verb/adj",
    "definition": "Clear simple definition",
    "example": "Sample sentence showing usage"
  },
  "idiomOfTheDay": {
    "idiom": "Idiom phrase",
    "meaning": "Simple explanation",
    "example": "Sample sentence using the idiom"
  }
}`;
}

export const CASES: EvalCase[] = [
  ...grammarInputs.map(([input, lookFor], i): EvalCase => ({
    id: `grammar-${i + 1}`, task: 'grammar', input, lookFor, json: true,
    requiredKeys: ['correctedText', 'explanation', 'grammarType'],
    prompt: `${grammarPrompt}\n\nUser Level: beginner\nUser Input: "${input}"`,
  })),
  ...translationInputs.map(([input, lookFor, ethiopicTip], i): EvalCase => ({
    id: `translation-${i + 1}`, task: 'translation', input, lookFor, json: false,
    expectEthiopic: ethiopicTip, noAsterisks: true,
    prompt: `${translationPrompt}\n\nUser Input:\n"${input}"`,
  })),
  ...lessonTopics.map(([level, topic], i): EvalCase => ({
    id: `lesson-${i + 1}`, task: 'lesson', input: `${level} · ${topic}`,
    lookFor: 'Valid JSON; correct Amharic in conceptAm / whyAm / explanationAm; correctIndex really is the right option.',
    json: true, expectEthiopic: true,
    requiredKeys: ['title', 'conceptEn', 'conceptAm', 'audioText', 'commonTrap', 'question', 'options', 'correctIndex', 'explanationAm', 'speakingChallenge'],
    prompt: interactiveLessonPrompt
      .replaceAll('{user_level}', level)
      .replace('{topic}', topic)
      .replace('{conversation_context}', 'Focus on Ethiopian conversational context'),
  })),
  ...followups.map(([q, lookFor, ethiopic], i): EvalCase => ({
    id: `followup-${i + 1}`, task: 'followup', input: q, lookFor, json: false,
    expectEthiopic: ethiopic, noAsterisks: true, maxWords: 130, // prompt says under 90; allow slack
    prompt: lessonFollowupPrompt.replace('{lesson_content}', usedToLesson).replace('{user_question}', q),
  })),
  ...chats.map(([level, msg, lookFor], i): EvalCase => ({
    id: `chat-${i + 1}`, task: 'chat', input: `${level} · ${msg}`, lookFor, json: false,
    prompt: chatFullPrompt(level, msg),
  })),
  ...['A1', 'B1', 'C1'].map((level, i): EvalCase => ({
    id: `challenge-${i + 1}`, task: 'challenge', input: `${level} learner`,
    lookFor: `Word and idiom pitched at ${level}; clear definitions and examples.`, json: true,
    requiredKeys: ['wordOfTheDay', 'idiomOfTheDay'],
    prompt: challengePrompt(level),
  })),
];
