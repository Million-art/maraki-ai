"""Platform-neutral "Say it after Maraki" practice logic.

Everything a client needs to run the exercise lives here, not in the Telegram bot:
- the sentence bank (sentences.json)
- level mapping
- choosing which words to fix
- score bands
- Amharic and English tips for each weak sound

Clients only render the structured feedback this module returns. Those clients are the
Telegram bot, the planned mobile app and the web mini app.
"""
from __future__ import annotations

import json
import random
import re
from pathlib import Path

LEVELS = ("beginner", "intermediate", "advanced")

_DATA = json.loads((Path(__file__).with_name("sentences.json")).read_text(encoding="utf-8"))
SENTENCES: list[dict] = _DATA["sentences"]
_BY_ID = {s["id"]: s for s in SENTENCES}


def normalize_level(level: str | None) -> str:
    l = (level or "").strip().lower()
    if l.startswith("adv") or l in ("c1", "c2"):
        return "advanced"
    if l.startswith("inter") or l in ("b1", "b2"):
        return "intermediate"
    return "beginner"


def get_sentence(sentence_id: str | None) -> dict | None:
    return _BY_ID.get(sentence_id or "")


def list_sentences(level: str | None = None) -> list[dict]:
    if not level:
        return list(SENTENCES)
    lv = normalize_level(level)
    return [s for s in SENTENCES if s["level"] == lv]


def next_sentence(level: str | None, exclude: list[str] | None = None, rng: random.Random | None = None) -> dict:
    """A sentence for the level, avoiding the ids in `exclude` while any are left."""
    pool = list_sentences(level or "beginner")
    fresh = [s for s in pool if s["id"] not in set(exclude or [])]
    return (rng or random).choice(fresh or pool)


# ─── Tips ────────────────────────────────────────────────────────────────────

def _tip(am: str, en: str) -> dict:
    return {"am": am, "en": en}


_LONG_I = _tip('"ኢ"ን ረዘም አድርገው ይበሉ፤ ፈገግ እንዳሉ ከንፈርዎን ይዘርጉ።', 'Make the "ee" long and spread your lips as if smiling.')
_LONG_U = _tip('ከንፈርዎን አሹለው ረዥም "ኡ" ይበሉ።', 'Round your lips and make a long "oo".')
_ER = _tip('"ኧር" — አፍዎን ዘና አድርገው ምላስዎን ወደ ኋላ ይጠቅልሉ።', '"er": relax your mouth and curl your tongue back.')

PHONE_TIPS: dict[str, dict] = {
    "θ": _tip('ምላስዎን በጥርሶችዎ መካከል ትንሽ አውጥተው አየር ይንፉ — "ት" ወይም "ስ" አይደለም።',
              'Put the tip of your tongue between your teeth and blow air — not "t" or "s".'),
    "ð": _tip('ምላስዎን በጥርሶችዎ መካከል አድርገው ድምፅ ያውጡ — "ዝ" ወይም "ድ" አይደለም።',
              'Tongue between your teeth, with voice — not "z" or "d".'),
    "eɪ": _tip('"ኤ" ብለው በ"ይ" ይጨርሱ — "ስኔይክ" እንጂ "ስኔክ" አይደለም።',
               'Say "e" and glide to "y": "snayk", not "snek".'),
    "oʊ": _tip('"ኦ" ብለው በ"ው" ይጨርሱ — "ስኖው"።', 'Say "o" and glide to "w": "snow".'),
    "aɪ": _tip('"አ" ብለው በ"ይ" ይጨርሱ — "ማይ"።', 'Say "a" and glide to "y": "my".'),
    "aʊ": _tip('"አ" ብለው በ"ው" ይጨርሱ — "ሃው"።', 'Say "a" and glide to "w": "how".'),
    "æ": _tip('አፍዎን ሰፋ አድርገው ይክፈቱ፤ በ"ኣ" እና "ኤ" መካከል ያለ ድምፅ ነው።',
              'Open your mouth wide: a sound between "a" and "e".'),
    "i": _LONG_I, "iː": _LONG_I,
    "ɪ": _tip('አጭርና ዘና ያለ "ኢ" ነው — ረዥም አያድርጉት።', 'A short, relaxed "i" — don\'t make it long.'),
    "u": _LONG_U, "uː": _LONG_U,
    "ʊ": _tip('አጭርና ዘና ያለ "ኡ" ነው — ከንፈርዎን ብዙ አያሹሉ።', 'A short, relaxed "u" — don\'t round your lips much.'),
    "ɛ": _tip('አጭር "ኤ" ነው — "ስቴላ"።', 'A short "e", as in "Stella".'),
    "ə": _tip('ዘና ያለ አጭር "አ" (ə) ነው — አያጥብቁት።', 'A short, relaxed "uh" (ə) — don\'t stress it.'),
    "ʌ": _tip('አጭር "አ" ነው — አፍዎን ብዙ ሳይከፍቱ።', 'A short "uh" without opening your mouth much.'),
    "ɑ": _tip('አፍዎን ከፍተው ረዘም ያለ "ኣ" ይበሉ።', 'Open your mouth and make a longer "ah".'),
    "ɔ": _tip('ከንፈርዎን ክብ አድርገው "ኦ" ይበሉ።', 'Round your lips and say "aw".'),
    "ɜ˞": _ER, "ɝ": _ER, "ɚ": _ER,
    "ɹ": _tip('ምላስዎን አያንቀጥቅጡ፤ ወደ ኋላ ጠቅለል አድርገው ለስላሳ "ር" ይበሉ።',
              'Don\'t roll the r: curl your tongue back for a soft "r".'),
    "z": _tip('መጨረሻው "ዝ" ይመስላል — እንደ ንብ "ዝዝዝ" ይበሉ።', 'The ending sounds like "z" — buzz like a bee.'),
    "v": _tip('የላይኛ ጥርሶችዎን በታችኛው ከንፈርዎ ላይ አድርገው "ቭ" ይበሉ — "ብ" አይደለም።',
              'Top teeth on your bottom lip: "v", not "b".'),
    "w": _tip('ከንፈርዎን ክብ አድርገው "ው" ብለው ይጀምሩ — "ቭ" አይደለም።', 'Round your lips and start with "w" — not "v".'),
    "ŋ": _tip('"ንግ" ብለው በአፍንጫ ይጨርሱ፤ "ግ"ን አይጥሩት።', 'End through your nose; don\'t pronounce a hard "g".'),
    "s": _tip('ቀጭን "ስ" ነው — ከ"ስ" በፊት አናባቢ አይጨምሩ።', 'A thin "s" — don\'t add a vowel before it.'),
    "k": _tip('ቃሉን በ"ክ" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።', 'End on "k" — no vowel after it.'),
    "t": _tip('ቃሉን በ"ት" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።', 'End on "t" — no vowel after it.'),
    "d": _tip('ቃሉን በ"ድ" ይጨርሱ — ከኋላው አናባቢ አይጨምሩ።', 'End on "d" — no vowel after it.'),
}
CLUSTER_TIP = _tip('ከ"s" በፊት ወይም በተነባቢዎቹ መካከል አናባቢ አይጨምሩ — "እስኔክ" ወይም "ሲኔክ" ሳይሆን "ስኔይክ"።',
                   'Don\'t add a vowel before "s" or between the consonants: "snake", not "isnake" or "sinake".')
FINAL_CONSONANT_TIP = _tip('ቃሉን በአናባቢ አይጨርሱ — "ባግስ" እንጂ "ባግሲ" አይደለም።',
                           'Don\'t end the word with a vowel: "bags", not "bagsi".')
GENERIC_TIP = _tip('ቃሉን ቀስ ብለው በክፍል በክፍል ይበሉት፤ ከዚያ ሙሉውን ዓረፍተ ነገር ይድገሙ።',
                   'Say the word slowly, part by part, then say the whole sentence again.')

_INITIAL_S_CLUSTER = re.compile(r"^s[ptkcmnlwq]")
_INITIAL_CLUSTER = re.compile(r"^(s[ptkcmnlwq]|[bcdfgkpt][lr]|thr|str|spr|scr|spl)")
_FINAL_CLUSTER = re.compile(r"([bcdfgkpstvxz]{2,}s?|[bdgkpt]s)$")


def tip_for_word(word: str, weakest_phone: str | None) -> dict:
    """An {am, en} tip for a weak word: from its weakest sound first, then its spelling."""
    w = re.sub(r"[^a-z']", "", word.lower())
    phone = (weakest_phone or "").strip()
    # A weak /s/ (or unknown sound) at the start of an s-cluster is almost always an inserted
    # vowel ("isnake", "sinake").
    if _INITIAL_S_CLUSTER.match(w) and (phone == "s" or phone not in PHONE_TIPS):
        return CLUSTER_TIP
    if phone in PHONE_TIPS:
        return PHONE_TIPS[phone]
    if w.startswith("th"):
        return PHONE_TIPS["θ"]
    if _INITIAL_CLUSTER.match(w):
        return CLUSTER_TIP
    if _FINAL_CLUSTER.search(w):
        return FINAL_CONSONANT_TIP
    if "v" in w:
        return PHONE_TIPS["v"]
    return GENERIC_TIP


# ─── Feedback ────────────────────────────────────────────────────────────────

# Below this word score a word is worth fixing. Calibrated on Speech Accent Archive readings:
# native speakers almost never fall under 0.5 on a word; Ethiopian speakers often do on
# "snake", "these", "slabs", "scoop" and "three".
WEAK_WORD_THRESHOLD = 0.5
MAX_WORDS_TO_FIX = 3
MIN_COMPLETENESS = 0.6
_SKIP_WORDS = {"a", "an"}

# Native US speakers' median total is ~82 on this scale, Ethiopian speakers' ~70.
BANDS = [
    (85, "excellent", "🌟", "በጣም ጥሩ!", "Excellent!"),
    (72, "good", "✅", "ጥሩ ነው — በግልጽ ይሰማል።", "Good — clear and easy to understand."),
    (60, "getting_there", "💪", "እየተሻሻለ ነው።", "Getting there."),
    (0, "practise_again", "🔁", "እንደገና እንለማመደው።", "Let's practise this one again."),
]


def percent(x) -> int:
    try:
        return max(0, min(100, round(float(x) * 100)))
    except (TypeError, ValueError):
        return 0


def band(score: int) -> dict:
    for floor, key, emoji, am, en in BANDS:
        if score >= floor:
            return {"key": key, "emoji": emoji, "am": am, "en": en}
    raise AssertionError("unreachable")


def build_feedback(summary: dict) -> dict:
    """Turn a scorer summary (server.summarize) into client-ready feedback.

    status: "scored"; "retry_audio" (too noisy or quiet, record again); or "incomplete"
    (not the whole sentence). Clients render the score and words_to_fix only when status
    is "scored".
    """
    if summary.get("audio", {}).get("retry_recommended"):
        status = "retry_audio"
        message = _tip("ድምፁ በግልጽ አልተሰማም። ጸጥ ያለ ቦታ ሆነው ስልኩን ወደ አፍዎ አቅርበው እንደገና ይቅዱ።",
                       "The recording was too noisy or quiet. Find a quiet spot, hold the phone closer and try again.")
    elif (summary.get("completeness") if summary.get("completeness") is not None else 1) < MIN_COMPLETENESS:
        status = "incomplete"
        message = _tip("ሙሉውን ዓረፍተ ነገር አልሰማሁም። እባክዎ ዓረፍተ ነገሩን በሙሉ ያንብቡ።",
                       "I couldn't hear the whole sentence — please read all of it.")
    else:
        status, message = "scored", None

    score = percent(summary.get("total"))
    weak = sorted(
        (w for w in summary.get("words", [])
         if w["prob"] < WEAK_WORD_THRESHOLD and re.sub(r"[^a-z]", "", w["text"].lower()) not in _SKIP_WORDS),
        key=lambda w: w["prob"],
    )[:MAX_WORDS_TO_FIX]

    return {
        "status": status,
        "message": message,
        "score": score,
        "band": band(score),
        "accuracy": percent(summary.get("accuracy")),
        "fluency": percent(summary.get("fluency")),
        "words_to_fix": [
            {"word": w["text"], "score": percent(w["prob"]), "sound": w.get("weakest_phone"),
             "tip": tip_for_word(w["text"], w.get("weakest_phone"))}
            for w in weak
        ],
        # Every word with its score, so a client can colour the sentence.
        "words": [{"word": w["text"], "score": percent(w["prob"])} for w in summary.get("words", [])],
    }
