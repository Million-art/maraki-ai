# Pronunciation practice API — "Say it after Maraki"

Maraki gives the learner a sentence and the learner records it. The service then returns:
- a score out of 100
- the 1–3 words to fix
- the weak sound in each of those words
- an Amharic and English tip for each word

**This service is not tied to any one client.** The whole exercise lives here: the sentence bank
(`sentences.json`), the scoring rules and the tips (`practice.py`). Any client calls the same
API and only draws the result:

- the Telegram bot (`/speak`, `src/commands/pronounce.command.ts`)
- the planned mobile app
- the web mini app

Telegram is one front end, not a requirement. The full contract is in [`openapi.yaml`](openapi.yaml).

Scoring is done by [Pronunciada](https://github.com/kimitonatsu/pronunciada). It runs on CPU with
no torch and no GPU, and the model is about 52 MB.

## Clients

```
Telegram bot ──X-Api-Key: bot key──────────────┐
                                                ├──> pronunciation API (this service)
Mobile app ──user login──> Maraki backend ──────┘    X-Api-Key: backend key
Mini app   ──user login──> Maraki backend
```

- Keys are for servers. Give each server its own key in `PRON_API_KEYS`, so you can rotate one
  without touching the other.
- Never put a key in the app build. The app sends the recording to the backend, which checks
  the user and forwards the recording here.
- The mobile app can upload the recorder's output as-is: M4A/AAC from iOS `AVAudioRecorder`
  or Android `MediaRecorder` works, as do WebM, 3GP, AMR, OGG/Opus, WAV, MP3 and FLAC.
- For a model voice of the sentence, the app can use the phone's built-in text-to-speech.
  The bot uses Google's TTS voice for the same purpose.

## How it was checked

| Test | Result |
|---|---|
| speechocean762 test set (2,500 clips), Pearson r with human raters | accuracy 0.80, total 0.82, fluency 0.84 |
| Speech Accent Archive "Please call Stella": 37 Ethiopian/Eritrean speakers vs 30 native US speakers | median total 0.70 vs 0.82; AUC 0.94 |
| Speed | 0.2–0.7 s per voice note on one CPU core; model load ~6 s |
| Recording formats | Telegram OGG/Opus decoded directly. Phone and browser M4A/AAC, WebM and 3GP go through ffmpeg (in the image). The same clip scored 57 as OGG and 56 as M4A. |

The words Ethiopian speakers were flagged on most, compared with native speakers, were:
*snake* (/eɪ/ said as "snek"), *these* (long /i/, /ð/), *slabs*, *scoop*, *three*, *spoons* and *bags*.
The sentence bank and the tips target these sounds. Speech
Accent Archive is CC-BY-NC, so it was used for testing only and none of it ships.

## API (v1)

| Endpoint | Purpose |
|---|---|
| `GET /v1/health` | Liveness check. No key needed. |
| `GET /v1/sentences?level=B1` | The sentence bank, optionally for one level. `level` takes CEFR (A1–C2) or beginner/intermediate/advanced. |
| `GET /v1/sentences/next?level=B1&exclude=i1,i2` | One sentence for the level, avoiding the ids the learner did recently. |
| `GET /v1/sentences/{id}` | One sentence by id. |
| `POST /v1/attempts?sentence_id=b2` | Score a recording of a bank sentence. The body is the audio file, up to 30 s. Use `?text=` instead for free text. |

```json
{"sentence": {"id": "b2", "text": "The snake is in the snow."},
 "feedback": {
   "status": "scored",
   "message": null,
   "score": 69,
   "band": {"key": "getting_there", "emoji": "💪", "am": "እየተሻሻለ ነው።", "en": "Getting there."},
   "accuracy": 74,
   "fluency": 72,
   "words_to_fix": [{"word": "snake", "score": 31, "sound": "eɪ",
                     "tip": {"am": "\"ኤ\" ብለው በ\"ይ\" ይጨርሱ — \"ስኔይክ\" እንጂ \"ስኔክ\" አይደለም።",
                             "en": "Say \"e\" and glide to \"y\": \"snayk\", not \"snek\"."}}],
   "words": [{"word": "The", "score": 95}, {"word": "snake", "score": 31}]},
 "detail": {"...raw per-sound scores, for analytics..."}}
```

`status` is one of:
- `scored`: show the score and the words to fix.
- `retry_audio`: too noisy or too quiet. Show `message` and ask the learner to record again.
- `incomplete`: the learner didn't read the whole sentence. Show `message` and ask the learner
  to record again.

Errors come back as `{"error": {"code", "message"}}`. The codes are: `unauthorized`,
`not_found`, `bad_text`, `no_audio`, `too_large`, `too_long`, `too_short`,
`unsupported_audio`, `unreadable_audio`, `internal`.

To change sentences or tips, edit `sentences.json` / `practice.py`. Every client picks up the
change with no app release.

## Run

```bash
# local
pip install -r requirements.txt     # plus ffmpeg for M4A/WebM/3GP
python server.py                                   # 127.0.0.1:8790, no auth (dev only)

# docker (model baked into the image)
docker build -t maraki-pronunciation .
docker run -d --name maraki-pronunciation --restart unless-stopped \
  -e PRON_API_KEYS=<bot key>,<backend key> -p 127.0.0.1:8790:8790 maraki-pronunciation
```

| Variable | Default | Meaning |
|---|---|---|
| `PRON_API_KEYS` | unset | Comma-separated keys, one per client server (`PRON_API_KEY` also works). Required when binding to a non-local address. |
| `PRON_HOST` / `PRON_PORT` | `127.0.0.1` / `8790` | Address to listen on. |
| `PRON_THREADS` | library default | ONNX Runtime threads per model. |
| `PRON_MAX_SECONDS` | `30` | Longest recording accepted. |

Bot side: set these two variables, then restart the bot.

```
PRONUNCIATION_SERVICE_URL=http://<host>:8790
PRONUNCIATION_API_KEY=<the bot's key>
```

The `/speak` command, the "🗣️ Say it after Maraki" button on the start menu, and the
command-menu entry only appear when `PRONUNCIATION_SERVICE_URL` is set. Without it, `/speak`
replies "coming soon".

Scoring is serialized: one request at a time per process, because the Scorer is not
thread-safe. At ~0.3 s per note, one process handles a few voice notes per second. Run more
containers behind a load balancer if needed.

## Tests

```bash
python -m unittest test_practice test_server   # fake scorer; real OGG, M4A, WebM, 3GP decoding
```

## Licenses

- Pronunciada code: Apache-2.0.
- Model: Apache-2.0 + CC-BY-SA-4.0. If you redistribute the model files, keep the attribution
  and the share-alike terms.
- The model is downloaded from Hugging Face (`kimitonatsu/pronunciada`) when the image is built.
