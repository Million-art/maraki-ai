# Pronunciation service — "Say it after Maraki"

Scores a learner's Telegram voice note against the sentence Maraki asked them to read, and
returns which words to fix. The bot (`/speak`, `src/commands/pronounce.command.ts`) turns the
result into a score out of 100, the 1–3 weakest words, and a short Amharic tip for each word.

Scoring is done by [Pronunciada](https://github.com/kimitonatsu/pronunciada). It runs on CPU with
no torch and no GPU, and the model is about 52 MB.

## How it was checked

| Test | Result |
|---|---|
| speechocean762 test set (2,500 clips), Pearson r with human raters | accuracy 0.80, total 0.82, fluency 0.84 |
| Speech Accent Archive "Please call Stella": 37 Ethiopian/Eritrean speakers vs 30 native US speakers | median total 0.70 vs 0.82; AUC 0.94 |
| Speed | 0.2–0.7 s per voice note on one CPU core; model load ~6 s |
| Telegram OGG/Opus voice notes | decoded directly; no ffmpeg needed |

The words Ethiopian speakers were flagged on most, compared with native speakers, were:
*snake* (/eɪ/ said as "snek"), *these* (long /i/, /ð/), *slabs*, *scoop*, *three*, *spoons* and *bags*.
The sentence bank and the tips in `src/utils/pronunciation.util.ts` target these sounds. Speech
Accent Archive is CC-BY-NC, so it was used for testing only and none of it ships.

## API

```
POST /score?text=<url-encoded sentence>     body: audio bytes (ogg/opus, wav, mp3, flac), ≤ 30 s
     X-Api-Key: <PRON_API_KEY>
GET  /health
```

Response (abridged):

```json
{"total": 0.69, "accuracy": 0.74, "fluency": 0.72, "prosodic": 0.70, "completeness": 1.0,
 "words": [{"text": "these", "prob": 0.19, "weakest_phone": "i", "weakest_phone_prob": 0.12, "phones": [...]}],
 "audio": {"retry_recommended": false, "issues": []}, "duration_s": 3.1, "scoring_ms": 310}
```

Errors are JSON `{"error": ...}` with these status codes:

| Status | Meaning |
|---|---|
| 400 | bad text |
| 401 | wrong key |
| 411 | no body |
| 413 | too long or too large |
| 422 | audio unreadable or too short |
| 500 | scoring failed |

## Run

```bash
# local
pip install -r requirements.txt
python server.py                                   # 127.0.0.1:8790, no auth (dev only)

# docker (model baked into the image)
docker build -t maraki-pronunciation .
docker run -d --name maraki-pronunciation --restart unless-stopped \
  -e PRON_API_KEY=<long random secret> -p 127.0.0.1:8790:8790 maraki-pronunciation
```

| Variable | Default | Meaning |
|---|---|---|
| `PRON_API_KEY` | unset | Shared secret. Required when binding to a non-local address. |
| `PRON_HOST` / `PRON_PORT` | `127.0.0.1` / `8790` | Address to listen on. |
| `PRON_THREADS` | library default | ONNX Runtime threads per model. |
| `PRON_MAX_SECONDS` | `30` | Longest recording accepted. |

Bot side: set these two variables, then restart the bot.

```
PRONUNCIATION_SERVICE_URL=http://<host>:8790
PRONUNCIATION_API_KEY=<same secret>
```

The `/speak` command, the "🗣️ Say it after Maraki" button on the start menu, and the
command-menu entry only appear when `PRONUNCIATION_SERVICE_URL` is set. Without it, `/speak`
replies "coming soon".

Scoring is serialized: one request at a time per process, because the Scorer is not
thread-safe. At ~0.3 s per note, one process handles a few voice notes per second. Run more
containers behind a load balancer if needed.

## Tests

```bash
python -m unittest test_server      # fake scorer; real OGG/Opus decoding
```

## Licenses

- Pronunciada code: Apache-2.0.
- Model: Apache-2.0 + CC-BY-SA-4.0. If you redistribute the model files, keep the attribution
  and the share-alike terms.
- The model is downloaded from Hugging Face (`kimitonatsu/pronunciada`) when the image is built.
