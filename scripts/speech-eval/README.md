# Speech recognition for Ethiopian languages (Addis Scribe on CPU)

Tools to run and benchmark [Addis AI](https://huggingface.co/addisai)'s open Addis Scribe streaming
speech-recognition models for **Amharic, Afaan Oromo and Tigrinya** on an ordinary CPU server, with
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). They are the candidate for the Ethiopian-language side
of the Voice App: a learner asks in their own language, Maraki answers in English.

## Results (December 2026, 4 CPU cores, int8, 0.32 s chunks, audio fed live in 100 ms frames)

Same WAXAL test clips and the same scorer as Addis AI's published benchmark
([addisai/addis-scribe-benchmark](https://huggingface.co/datasets/addisai/addis-scribe-benchmark)).
WER = word error rate, CER = character error rate; lower is better.

| Language | Clips | This run: WER / CER | Addis AI published (live 0.32 s) | Best other system on the same clips |
|---|---|---|---|---|
| Amharic | 100 | 27.7% / 12.8% | 28.4% / 13.1% | Gemini 4 Argon 25.6% (whole file); Google Chirp 3 live 32.5% |
| Afaan Oromo | 150 | 21.8% / 7.0% | 21.5% / 6.9% | Ethio-ASR Oromo 24.8%; Gemini 29.9%; Google Chirp 2 live 42.4% |
| Tigrinya | 150 | 41.0% / 20.0% | 40.9% / 19.5% | Ethio-ASR multilingual 39.9%; Gemini 46.8% (Google has no live Tigrinya) |

- Speed: about 0.37–0.43 seconds of compute per second of audio with 4 threads (0.55 with 1 thread), so one
  4-core server can serve roughly 6–7 live speakers. Final text arrives about 0.3 s after speech ends.
- Size: about 650 MB per language (int8 encoder).
- Many counted errors are spelling variants (ው/ዉ, ሀ/ሃ in Amharic; ጸ/ፀ in Tigrinya; vowel length and doubled
  consonants in Oromo) or mistakes in the reference transcripts.
- No punctuation in the output. English speech from learners needs a separate model (for example Whisper).

## Models

| Language | Source | CPU (ONNX) files |
|---|---|---|
| Amharic | [addisai/addis-scribe-streaming](https://huggingface.co/addisai/addis-scribe-streaming) | published by Addis AI: `xbec3714bf3b2/asr/onnx/320ms/int8/` |
| Afaan Oromo | [addisai/addis-scribe-oromo-streaming](https://huggingface.co/addisai/addis-scribe-oromo-streaming) | `.nemo` only: export with `export_onnx.py --prompt-id 59` |
| Tigrinya | [addisai/addis-scribe-tigrinya-streaming](https://huggingface.co/addisai/addis-scribe-tigrinya-streaming) | `.nemo` only: export with `export_onnx.py --prompt-id 49` |

All three are licensed [OpenMDW 1.1](https://openmdw.ai/license/1-1/), which permits commercial use. Check the
license text before shipping.

### Pitfall: the language prompt

These models are built on NVIDIA Nemotron 3.5 ASR Streaming, which takes a language prompt. Addis AI trained
Afaan Oromo on prompt 59 (`om-ET`) and Tigrinya on prompt 49 (the `am-ET` slot). The `.nemo` files still carry the
base model's prompt dictionary, including `"auto": 101`, and when that key exists sherpa-onnx uses it whenever no
language is given. With prompt 101 the Oromo model silently drops words (44% WER instead of 22%). `export_onnx.py`
points `auto` at the language you export; for files exported some other way, run `fix_prompt.py` on the encoder.

## Usage

Python 3.10 or newer. Two separate virtual environments are simplest: exporting needs NeMo and PyTorch (large);
running and benchmarking need only sherpa-onnx.

### Export a `.nemo` model to ONNX (once per language)

```bash
python -m venv .venv-export && . .venv-export/bin/activate
pip install Cython packaging "torch==2.12.1"     # torch 2.16 removed torch.jit.script, which NeMo still calls
pip install "nemo_toolkit[asr] @ git+https://github.com/NVIDIA/NeMo.git@main" onnx onnxruntime sentencepiece

curl -L -o addis-scribe-oromo-streaming.nemo \
  https://huggingface.co/addisai/addis-scribe-oromo-streaming/resolve/main/addis-scribe-oromo-streaming.nemo
mkdir export-om && cd export-om
python ../scripts/speech-eval/export_onnx.py --chunk-size-ms 320 --nemo ../addis-scribe-oromo-streaming.nemo --prompt-id 59
# -> 320/{encoder,decoder,joiner}.int8.onnx and 320/tokens.txt (plus fp32 files, which are not needed on CPU)
```

Export takes about a minute on CPU and needs about 8 GB of free RAM.

### Benchmark

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r scripts/speech-eval/requirements.txt

L=om; W=orm          # am/amh, om/orm or ti/tir
mkdir -p data-$L
B=https://huggingface.co/datasets/addisai/addis-scribe-benchmark/resolve/main/data/$L
curl -L -o data-$L/clips.json $B/clips.json
curl -L -o data-$L/transcripts.json $B/transcripts.json
# WAXAL test audio: 2–3 parquet files, about 1 GB per language
for f in $(python -c "from huggingface_hub import list_repo_files as l; print(' '.join(x for x in l('google/WaxalNLP', repo_type='dataset') if x.startswith('data/ASR/$W/$W-test-')))"); do
  curl -L -o data-$L/$(basename $f) https://huggingface.co/datasets/google/WaxalNLP/resolve/main/$f
done

python scripts/speech-eval/eval_lang.py $L export-om/320 data-$L results-$L.json 4
```

The last command prints WER/CER for this run next to every system Addis AI published on the same clips, plus
speed and end-of-speech delay, and saves every transcript to `results-$L.json`. A full run takes about 15–20
minutes per language on 4 cores.

### Transcribe live audio (sketch)

```python
import sherpa_onnx
rec = sherpa_onnx.OnlineRecognizer.from_transducer(
    encoder="export-om/320/encoder.int8.onnx", decoder="export-om/320/decoder.int8.onnx",
    joiner="export-om/320/joiner.int8.onnx", tokens="export-om/320/tokens.txt",
    num_threads=1, sample_rate=16000, feature_dim=128, decoding_method="greedy_search")
stream = rec.create_stream()
for pcm, sr in microphone_frames():          # float32 mono
    stream.accept_waveform(sr, pcm)
    while rec.is_ready(stream):
        rec.decode_stream(stream)
    print(rec.get_result(stream))            # text so far
```

At the end of speech, feed about 0.8 s of silence and call `stream.input_finished()` before reading the final text.

## Files

| File | What it is |
|---|---|
| `export_onnx.py` | `.nemo` → sherpa-onnx ONNX export; derived from sherpa-onnx (Apache 2.0) |
| `fix_prompt.py` | Points an exported encoder's `auto` prompt at one language |
| `eval_lang.py` | Benchmark on Addis AI's clips with Addis AI's scorer |
| `addis_score.py` | Addis AI's benchmark scorer, unchanged (MIT, © 2026 Addis AI) |
| `requirements.txt` | Packages for `eval_lang.py` |
