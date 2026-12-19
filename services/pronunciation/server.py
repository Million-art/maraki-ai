"""Maraki pronunciation scoring service ("Say it after Maraki").

A small HTTP wrapper around Pronunciada (Apache-2.0; model Apache-2.0 + CC-BY-SA-4.0,
https://github.com/kimitonatsu/pronunciada). The bot sends a learner's Telegram voice note
(OGG/Opus, as Telegram stores it) with the sentence they were asked to read, and gets back
a compact JSON summary: sentence scores, per-word scores and each word's weakest sound.

    POST /score?text=<url-encoded sentence>     body: the audio file bytes (ogg, wav, mp3, flac)
         header X-Api-Key: <PRON_API_KEY>       (required when PRON_API_KEY is set)
    GET  /health

Environment
    PRON_API_KEY      shared secret; the bot sends it in X-Api-Key. Unset = no auth (local dev only).
    PRON_HOST         bind address (default 127.0.0.1)
    PRON_PORT         port (default 8790)
    PRON_THREADS      ONNX Runtime threads per model (default: library default)
    PRON_MAX_SECONDS  longest recording accepted (default 30)

Pronunciada's Scorer is not thread-safe, so requests are scored one at a time behind a lock.
Scoring a 5 s voice note takes about 0.3-0.5 s on one CPU core.
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

log = logging.getLogger("pronunciation")

MAX_BODY_BYTES = 2_000_000          # a 30 s Telegram voice note is ~100-200 KB
MAX_TEXT_CHARS = 300
SAMPLE_RATE = 16_000


class ScoreError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


def summarize(result, duration_s: float) -> dict:
    """Reduce Pronunciada's SentenceResult to what the bot needs (stable, small)."""
    words = []
    for w in result.words:
        phones = [{"ipa": p.ipa, "prob": round(float(p.prob), 3)} for p in w.phones]
        weakest = min(phones, key=lambda p: p["prob"]) if phones else None
        words.append({
            "text": w.text,
            "prob": round(float(w.prob), 3),
            "weakest_phone": weakest["ipa"] if weakest else None,
            "weakest_phone_prob": weakest["prob"] if weakest else None,
            "phones": phones,
        })
    audio = getattr(result, "audio", None)
    audio_info = {
        "retry_recommended": bool(getattr(audio, "retry_recommended", False)) if audio is not None else False,
        "issues": [str(i) for i in (getattr(audio, "issues", None) or [])] if audio is not None else [],
    }
    scores = {k: round(float(v), 3) for k, v in dict(result.scores).items()}
    return {
        "total": scores.get("total"),
        "accuracy": scores.get("accuracy"),
        "fluency": scores.get("fluency"),
        "prosodic": scores.get("prosodic"),
        "completeness": round(float(result.completeness), 3) if result.completeness is not None else None,
        "words": words,
        "audio": audio_info,
        "warnings": [str(w) for w in (result.warnings or [])],
        "duration_s": round(duration_s, 2),
    }


class Engine:
    """One shared Scorer, loaded once, used under a lock."""

    def __init__(self, threads: int | None = None, max_seconds: float = 30.0, scorer=None):
        self.max_seconds = max_seconds
        self._lock = threading.Lock()
        if scorer is None:
            from pronunciada import Scorer
            t = time.perf_counter()
            scorer = Scorer("en", threads=threads) if threads else Scorer("en")
            log.info("model loaded in %.1fs", time.perf_counter() - t)
        self._scorer = scorer

    def score(self, audio_bytes: bytes, text: str) -> dict:
        from pronunciada.audio import load_audio
        try:
            samples = load_audio(audio_bytes)
        except Exception as e:  # unreadable / unsupported container
            raise ScoreError(422, f"could not read audio: {e}") from e
        duration = len(samples) / SAMPLE_RATE
        if duration < 0.3:
            raise ScoreError(422, "recording is too short")
        if duration > self.max_seconds:
            raise ScoreError(413, f"recording is longer than {self.max_seconds:.0f} s")
        t = time.perf_counter()
        with self._lock:
            result = self._scorer.score(samples, text)
        out = summarize(result, duration)
        out["scoring_ms"] = round((time.perf_counter() - t) * 1000)
        return out


def make_handler(engine: Engine, api_key: str | None):
    class Handler(BaseHTTPRequestHandler):
        server_version = "maraki-pronunciation/1"

        def log_message(self, fmt, *args):  # keep access logs short, no query strings (they hold text)
            log.info("%s %s %s", self.command, urlsplit(self.path).path, args[1] if len(args) > 1 else "")

        def _send(self, status: int, payload: dict):
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if urlsplit(self.path).path in ("/health", "/healthz"):
                return self._send(200, {"status": "ok"})
            self._send(404, {"error": "not found"})

        def do_POST(self):
            url = urlsplit(self.path)
            if url.path != "/score":
                return self._send(404, {"error": "not found"})
            if api_key and not hmac.compare_digest(self.headers.get("X-Api-Key", "").encode(), api_key.encode()):
                return self._send(401, {"error": "unauthorized"})
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            if length <= 0:
                return self._send(411, {"error": "audio body required"})
            if length > MAX_BODY_BYTES:
                return self._send(413, {"error": "audio too large"})
            text = (parse_qs(url.query).get("text") or [""])[0].strip()
            if not text or len(text) > MAX_TEXT_CHARS:
                return self._send(400, {"error": f"text must be 1-{MAX_TEXT_CHARS} characters"})
            audio = self.rfile.read(length)
            try:
                return self._send(200, engine.score(audio, text))
            except ScoreError as e:
                return self._send(e.status, {"error": e.message})
            except Exception:
                log.exception("scoring failed")
                return self._send(500, {"error": "scoring failed"})

    return Handler


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    api_key = os.environ.get("PRON_API_KEY") or None
    host = os.environ.get("PRON_HOST", "127.0.0.1")
    port = int(os.environ.get("PRON_PORT", "8790"))
    threads = int(os.environ["PRON_THREADS"]) if os.environ.get("PRON_THREADS") else None
    max_seconds = float(os.environ.get("PRON_MAX_SECONDS", "30"))
    if not api_key:
        if host not in ("127.0.0.1", "localhost", "::1"):
            raise SystemExit("PRON_API_KEY must be set when binding to a non-local address")
        log.warning("PRON_API_KEY is not set: no authentication (local development only)")
    engine = Engine(threads=threads, max_seconds=max_seconds)
    srv = ThreadingHTTPServer((host, port), make_handler(engine, api_key))
    log.info("listening on %s:%d", host, port)
    srv.serve_forever()


if __name__ == "__main__":
    main()
