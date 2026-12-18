"""Benchmark an Addis Scribe streaming model on CPU (sherpa-onnx) with Addis AI's own clips and scorer.

    python eval_lang.py LANG MODEL_DIR DATA_DIR OUT_JSON [THREADS]

LANG      am, om or ti
MODEL_DIR encoder/decoder/joiner ONNX files (the *.int8.onnx names are used when present) and tokens.txt
DATA_DIR  clips.json and transcripts.json from addisai/addis-scribe-benchmark (data/LANG/), plus the
          WAXAL test parquet files for the language (google/WaxalNLP data/ASR/{amh,orm,tir}/*-test-*.parquet)

Audio is fed in 100 ms frames, as a live microphone would deliver it. Prints and saves word/character error
rates for this run and for every system Addis AI published on the same clips, the real-time factor
(compute seconds per audio second) and the median delay between end of speech and final text.
"""
import glob
import io
import json
import statistics
import sys
import time
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import sherpa_onnx
import soundfile as sf

sys.path.insert(0, str(Path(__file__).resolve().parent))
import addis_score  # noqa: E402

lang, model, data, out = sys.argv[1:5]
threads = int(sys.argv[5]) if len(sys.argv) > 5 else 4


def pick(name):
    int8 = Path(model) / f"{name}.int8.onnx"
    return str(int8 if int8.exists() else Path(model) / f"{name}.onnx")


rec = sherpa_onnx.OnlineRecognizer.from_transducer(
    encoder=pick("encoder"), decoder=pick("decoder"), joiner=pick("joiner"),
    tokens=f"{model}/tokens.txt", num_threads=threads, sample_rate=16000, feature_dim=128,
    decoding_method="greedy_search")


def transcribe(audio, sr):
    stream = rec.create_stream()
    step = int(0.1 * sr)
    t0 = time.perf_counter()
    for i in range(0, len(audio), step):
        stream.accept_waveform(sr, audio[i:i + step])
        while rec.is_ready(stream):
            rec.decode_stream(stream)
    t_end = time.perf_counter()
    stream.accept_waveform(sr, np.zeros(int(0.8 * sr), dtype="float32"))
    stream.input_finished()
    while rec.is_ready(stream):
        rec.decode_stream(stream)
    t1 = time.perf_counter()
    return rec.get_result(stream), t1 - t0, t1 - t_end


clips = json.load(open(f"{data}/clips.json", encoding="utf-8"))
wanted = {c["waxal_id"] for c in clips}
audio_bytes = {}
for f in sorted(glob.glob(f"{data}/*-test-*.parquet")):
    for batch in pq.ParquetFile(f).iter_batches(columns=["id", "audio"], batch_size=64):
        for i, a in zip(batch.column("id").to_pylist(), batch.column("audio").to_pylist()):
            if i in wanted:
                audio_bytes[i] = a["bytes"]
missing = wanted - audio_bytes.keys()
if missing:
    sys.exit(f"audio missing for {len(missing)} clips: check the WAXAL parquet files in {data}")

rows = []
for n, c in enumerate(clips, 1):
    a, sr = sf.read(io.BytesIO(audio_bytes[c["waxal_id"]]), dtype="float32")
    a = a.mean(1) if a.ndim > 1 else a
    hyp, compute, lag = transcribe(a, sr)
    rows.append({"id": c["id"], "seconds": len(a) / sr, "ref": c["reference"], "hyp": hyp,
                 "compute": compute, "lag": lag})
    print(f"{lang} {n:3d}/{len(clips)} rtf {compute / (len(a) / sr):.2f}", flush=True)

seconds = sum(r["seconds"] for r in rows)
summary = {"this_run": addis_score.score(lang, clips, {r["id"]: r["hyp"] for r in rows}) | {
    "rtf": round(sum(r["compute"] for r in rows) / seconds, 3),
    "median_lag_ms": round(statistics.median(r["lag"] for r in rows) * 1000),
    "audio_min": round(seconds / 60, 1), "clips": len(rows), "threads": threads}}
for name, system in json.load(open(f"{data}/transcripts.json", encoding="utf-8")).items():
    hyps = system["transcripts"] if "transcripts" in system else system["hyps"]
    summary[name] = addis_score.score(lang, clips, hyps)
json.dump({"summary": summary, "results": rows}, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(summary, indent=1, ensure_ascii=False))
