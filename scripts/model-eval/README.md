# Model comparison: Gemini vs a local model

Runs 50 real Maraki prompts through two models and writes a report you can open in any browser.
Use it to decide whether a self-hosted model (e.g. Gemma 4) is good enough to replace Gemini for
lessons, corrections and Amharic explanations.

The cases (`cases.ts`) use the bot's own prompt templates from `src/prompt/`, filled with
Ethiopian learner input: Amharic-speaker mistakes ("open the light", "borrow me"), Amharic,
Afaan Oromo and Tigrinya text, Ethiopian time, places and holidays.

| Task | Cases | Prompt |
|---|---|---|
| grammar | 12 | `grammar.prompt.ts` (JSON) |
| translation | 12 | `translation.prompt.ts` |
| lesson | 10 | `lesson.prompt.ts` interactive lesson (JSON) |
| followup | 8 | `lesson.prompt.ts` follow-up, mostly asked in Amharic |
| chat | 5 | `conversation.prompt.ts`, as `chat.command.ts` builds it |
| challenge | 3 | daily challenge fallback (JSON) |

## 1. Start the local model

With [llama.cpp](https://github.com/ggml-org/llama.cpp) (downloads ~5.2 GB once):

```bash
llama-server --hf-repo google/gemma-4-E4B-it-qat-q4_0-gguf \
  --hf-file gemma-4-E4B_q4_0-it.gguf --port 8080
```

Any OpenAI-compatible server works (Ollama, vLLM, LM Studio): point `--b` at its `/v1` URL.

## 2. Run

`GEMINI_API_KEY` must be set (in `.env` or the shell). Then:

```bash
npm run eval:models
# same as:
npm run eval:models -- --a gemini:gemini-3.5-flash-lite \
                       --b 'openai:http://localhost:8080/v1#gemma-4-E4B-it'
```

Options:
- `--task lesson,followup` – only some tasks
- `--limit 5` – first N cases, for a quick try
- `--a none` – test only the model given in `--b` (no Gemini comparison); the report then rates each answer on its own
- `--recheck <results.json>` – re-score saved answers with the current checks and rewrite the report (no model calls)
- `--concurrency 1` – requests in parallel per model (default 2; use 1 on a laptop)
- `LOCAL_LLM_API_KEY` – bearer token if your server needs one
- `EVAL_TIMEOUT_MS` – per-request timeout (default 180000)

Output goes to `scripts/model-eval/out/<timestamp>/` (git-ignored): `results.json` and `report.html`.

## 3. Read the report

- **Automatic checks** catch answers that would break the bot: invalid JSON, missing fields,
  an answer index that points at no option, no Amharic where Amharic was asked for, drift into
  Arabic or other scripts, markdown asterisks, over-long answers.
- **Blind ratings**: each answer pair is shown as "Answer 1 / Answer 2" in random order. Pick the
  better one; a native Amharic speaker should do this part. Ratings are saved in the browser;
  **Export ratings** downloads them as JSON, and **Reveal models** shows who wrote what.

A fair bar for switching: the local model passes the automatic checks about as often as Gemini,
and wins or ties most blind ratings on `lesson` and `followup` (the Amharic-heavy tasks).
