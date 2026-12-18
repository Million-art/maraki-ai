# Addis Scribe benchmark scorer, copied unchanged from
# https://huggingface.co/datasets/addisai/addis-scribe-benchmark (score.py).
# MIT License, Copyright (c) 2026 Addis AI. Full license text: LICENSE-CODE in that repository.
"""Score the Addis Scribe benchmark: WER and CER for every system, overall and by speaker gender.

    python score.py                 # the recorded transcripts in data/<lang>/transcripts.json
    python score.py --runs runs     # also your own runs (runs/<lang>/<system>.jsonl, written by run.py or app.py)

Normalisation (one per language, the same for every system):
  am  Unicode NFC, [bracketed] tags removed, punctuation, symbols and control characters removed, spaces collapsed.
  ti  the same as am.
  om  Unicode NFKC, lowercase, every apostrophe-like mark as ' (it spells the glottal stop), other punctuation and
      symbols removed, a leading [LANG] tag dropped, spaces collapsed.
  sid, wal  Unicode NFC, [bracketed] tags removed, lowercase, punctuation (apostrophes too), symbols and control
      characters removed, spaces collapsed.
  ha  Unicode NFC, apostrophe-like marks as ' (a letter in Hausa: 'y), lowercase, other punctuation, symbols and control
      characters removed, apostrophes at word edges dropped, spaces collapsed. Hooked letters (ɓ ɗ ƙ ƴ) are kept.
  sw  Unicode NFKC, lowercase, ’ as ', punctuation except ', symbols and control characters removed, spaces collapsed.
  ha and sw count CER with spaces, skip clips whose reference is empty after normalisation, and leave out a clip a system
  returned an error on (the published Hausa and Swahili tables were scored this way; elsewhere a missing transcript
  counts as fully wrong). Hausa, Swahili and Wolaytta report each test set separately.
WER = word edits / reference words; CER = character edits without spaces / reference characters; summed over clips.
A "spelling variant" is a substituted word that matches the reference once spelling is folded (om: vowel length,
doubled consonants, the glottal mark; am: the homophone letters ሀ/ሐ/ኀ, ሰ/ሠ, አ/ዐ, ጸ/ፀ; ti: ሰ/ሠ and ጸ/ፀ only, since ሀ/ሐ and
አ/ዐ are different sounds in Tigrinya). They count as errors."""
import argparse, json, re, unicodedata
from pathlib import Path

HERE = Path(__file__).resolve().parent
APOS = dict.fromkeys(map(ord, "’‘`´ʼ"), "'")
FAMILIES = {}
for src, dst in ((0x1210, 0x1200), (0x1280, 0x1200), (0x1220, 0x1230), (0x12D0, 0x12A0), (0x1340, 0x1338)):
    for k in range(8): FAMILIES[src + k] = dst + k
TI_FAMILIES = {k: v for k, v in FAMILIES.items() if 0x1220 <= k < 0x1228 or 0x1340 <= k < 0x1348}
HA_APOS = str.maketrans({"’": "'", "‘": "'", "ʼ": "'", "`": "'", "´": "'", "ʻ": "'"})
HA_HOOKS = str.maketrans({"ɓ": "b", "ɗ": "d", "ƙ": "k", "ƴ": "y", "'": ""})

def normalise(lang, text):
    if lang == "ha":
        text = unicodedata.normalize("NFC", text or "").translate(HA_APOS).lower()
        text = "".join(c if c == "'" else (" " if unicodedata.category(c)[0] in "PSC" else c) for c in text)
        return " ".join(re.sub(r"(^|\s)'+|'+(\s|$)", r"\1\2", text).split())
    if lang == "sw":
        text = unicodedata.normalize("NFKC", text or "").lower().replace("\u2019", "'")
        return " ".join("".join(" " if unicodedata.category(c)[0] in "PSC" and c != "'" else c for c in text).split())
    if lang in ("sid", "wal"):
        text = re.sub(r"\[[^\]]*\]", " ", unicodedata.normalize("NFC", text or "")).lower()
        return " ".join("".join(" " if unicodedata.category(c)[0] in "PSC" else c for c in text).split())
    if lang in ("am", "ti"):
        text = re.sub(r"\[[^\]]*\]", " ", unicodedata.normalize("NFC", text or ""))
        return " ".join("".join(" " if unicodedata.category(c)[0] in "PSC" else c for c in text).split())
    text = re.sub(r"^\s*\[[A-Za-z_-]{2,8}\]\s*", "", text or "")
    text = unicodedata.normalize("NFKC", text).translate(APOS).lower()
    return " ".join("".join(c if c == "'" or not unicodedata.category(c).startswith(("P", "S")) else " " for c in text).split())

def fold(lang, word):
    if lang == "ha": return word.translate(HA_HOOKS)   # FLEURS and others often write b d k y without hooks
    if lang == "sw": return word
    if lang == "ti": return word.translate(TI_FAMILIES)
    return word.translate(FAMILIES) if lang == "am" else re.sub(r"(.)\1+", r"\1", word.replace("'", ""))

def edits(a, b):
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1): cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]

def substitutions(a, b):
    """Substituted (reference, hypothesis) word pairs on one minimal alignment."""
    n, m = len(a), len(b); d = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1): d[i][0] = i
    for j in range(m + 1): d[0][j] = j
    for i in range(1, n + 1):
        for j in range(1, m + 1): d[i][j] = min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] != b[j - 1]))
    i, j, out = n, m, []
    while i or j:
        if i and j and d[i][j] == d[i - 1][j - 1] + (a[i - 1] != b[j - 1]):
            if a[i - 1] != b[j - 1]: out.append((a[i - 1], b[j - 1]))
            i, j = i - 1, j - 1
        elif i and d[i][j] == d[i - 1][j] + 1: i -= 1
        else: j -= 1
    return out

def clip_counts(lang, ref, hyp):
    r, h = normalise(lang, ref), normalise(lang, hyp)
    if lang in ("ha", "sw") and not r: return 0, 0, 0, 0, 0   # empty reference: not scored
    rw, hw = r.split(), h.split()
    rc, hc = (r, h) if lang in ("ha", "sw") else (r.replace(" ", ""), h.replace(" ", ""))
    floor = 1 if lang == "am" else 0   # the Amharic benchmark counts at least one word/character per clip
    sv = sum(1 for x, y in substitutions(rw, hw) if fold(lang, x) == fold(lang, y))
    return edits(rw, hw), max(floor, len(rw)), edits(rc, hc), max(floor, len(rc)), sv

def score(lang, clips, hyps, gender=None):
    t = [0, 0, 0, 0, 0]
    for c in clips:
        if gender and c.get("gender") != gender: continue
        if lang in ("ha", "sw") and c["id"] not in hyps: continue   # a clip the system returned an error on: left out
        for k, v in enumerate(clip_counts(lang, c["reference"], hyps.get(c["id"], ""))): t[k] += v
    return {"wer": round(100 * t[0] / max(1, t[1]), 1), "cer": round(100 * t[2] / max(1, t[3]), 1), "spelling_variants": t[4]}

def load_runs(folder, lang):
    out = {}
    for f in sorted((Path(folder) / lang).glob("*.jsonl")):
        rows = [json.loads(l) for l in f.read_text(encoding="utf-8").splitlines() if l.strip()]
        out[f"your run: {f.stem}"] = {"name": f.stem, "mode": "your run", "transcripts": {r["id"]: r.get("text", "") for r in rows if "id" in r}}
    return out

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--runs", default=None); ap.add_argument("--lang", choices=["am", "om", "ti", "sid", "wal", "ha", "sw"], default=None)
    args = ap.parse_args()
    for lang in [args.lang] if args.lang else ["om", "am", "ti", "sid", "wal", "ha", "sw"]:
        all_clips = json.loads((HERE / "data" / lang / "clips.json").read_text(encoding="utf-8"))
        rec = HERE / "data" / lang / "transcripts.json"
        systems = json.loads(rec.read_text(encoding="utf-8")) if rec.exists() else {}
        if args.runs: systems |= load_runs(args.runs, lang)
        for test_set in dict.fromkeys(c.get("set", "WAXAL test") for c in all_clips):
            clips = [c for c in all_clips if c.get("set", "WAXAL test") == test_set]
            ids = {c["id"] for c in clips}
            ran = {k: s for k, s in systems.items() if ids & set(s["transcripts"])}
            print(f"\n{lang}: {len(clips)} {test_set} clips")
            print(f"{'system':<64} {'WER':>6} {'CER':>6} {'male':>6} {'female':>6} {'spelling':>8}")
            for key, s in sorted(ran.items(), key=lambda kv: score(lang, clips, kv[1]["transcripts"])["wer"]):
                a, m, f = (score(lang, clips, s["transcripts"], g) for g in (None, "male", "female"))
                print(f"{(s['name'] + ' · ' + s['mode'])[:64]:<64} {a['wer']:6.1f} {a['cer']:6.1f} {m['wer']:6.1f} {f['wer']:6.1f} {a['spelling_variants']:8d}")
