"""Maraki pronunciation practice API ("Say it after Maraki").

A client-neutral HTTP API. The Telegram bot, the mobile app and the web mini app all use the
same endpoints and get the same structured feedback; none of the exercise logic lives in a
client. Scoring is done by Pronunciada (Apache-2.0; model Apache-2.0 + CC-BY-SA-4.0,
https://github.com/kimitonatsu/pronunciada).

    GET  /v1/health
    GET  /v1/sentences?level=beginner               the sentence bank (optionally one level)
    GET  /v1/sentences/next?level=B1&exclude=b1,b2  one sentence for the level, not recently used
    GET  /v1/sentences/<id>
    POST /v1/attempts?sentence_id=b2                body: the recording (any common format, see below)
    POST /v1/attempts?text=<url-encoded sentence>   free text instead of a bank sentence

Every endpoint except /v1/health needs the header X-Api-Key. The API is meant to be called
server-to-server: by the bot, and by Maraki's backend on behalf of a logged-in app user. App
builds should not hold a key.

Audio: WAV, FLAC, OGG/Opus (Telegram voice notes) and MP3 are read directly. M4A/AAC
(iOS and Android recorders), WebM (browsers), 3GP and AMR are converted with ffmpeg.

Environment
    PRON_API_KEYS     comma-separated keys, one per client (e.g. bot, backend). PRON_API_KEY also works.
                      Unset = no auth, allowed only on a local address (development).
    PRON_HOST         bind address (default 127.0.0.1)
    PRON_PORT         port (default 8790)
    PRON_THREADS      ONNX Runtime threads per model (default: library default)
    PRON_MAX_SECONDS  longest recording accepted (default 30)

Pronunciada's Scorer is not thread-safe, so attempts are scored one at a time behind a lock
(~0.2-0.7 s each on one CPU core).
"""
from __future__ import annotations

import hmac
import json
import logging
import os
import shutil
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import practice

log = logging.getLogger("pronunciation")

API_VERSION = 1
MAX_BODY_BYTES = 3_000_000          # 30 s of AAC/Opus is well under 1 MB
MAX_TEXT_CHARS = 300
SAMPLE_RATE = 16_000


class ApiError(Exception):
    def __init__(self, status: int, message: str, code: str):
        super().__init__(message)
        self.status, self.message, self.code = status, message, code


def summarize(result, duration_s: float) -> dict:
    """Reduce Pronunciada's SentenceResult to a small, stable summary."""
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
    scores = {k: round(float(v), 3) for k, v in dict(result.scores).items()}
    return {
        "total": scores.get("total"),
        "accuracy": scores.get("accuracy"),
        "fluency": scores.get("fluency"),
        "prosodic": scores.get("prosodic"),
        "completeness": round(float(result.completeness), 3) if result.completeness is not None else None,
        "words": words,
        "audio": {
            "retry_recommended": bool(getattr(audio, "retry_recommended", False)),
            "issues": [str(i) for i in (getattr(audio, "issues", None) or [])],
        },
        "warnings": [str(w) for w in (result.warnings or [])],
        "duration_s": round(duration_s, 2),
    }


def decode_audio(data: bytes):
    """Float32 mono 16 kHz samples from common recording formats."""
    from pronunciada.audio import load_audio
    try:
        return load_audio(data)
    except Exception as direct_err:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            raise ApiError(415, f"unsupported audio format ({direct_err}); send WAV, OGG/Opus, MP3 or FLAC",
                           "unsupported_audio") from direct_err
    # MP4/M4A can keep its index at the end of the file, so ffmpeg needs a seekable file, not a pipe.
    with tempfile.NamedTemporaryFile(suffix=".audio") as src:
        src.write(data)
        src.flush()
        try:
            out = subprocess.run(
                [ffmpeg, "-nostdin", "-loglevel", "error", "-i", src.name, "-t", "120",
                 "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "wav", "pipe:1"],
                capture_output=True, timeout=20, check=True,
            ).stdout
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
            raise ApiError(422, "could not read the audio", "unreadable_audio") from e
    try:
        return load_audio(out)
    except Exception as e:
        raise ApiError(422, "could not read the audio", "unreadable_audio") from e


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
        samples = decode_audio(audio_bytes)
        duration = len(samples) / SAMPLE_RATE
        if duration < 0.3:
            raise ApiError(422, "recording is too short", "too_short")
        if duration > self.max_seconds:
            raise ApiError(413, f"recording is longer than {self.max_seconds:.0f} s", "too_long")
        t = time.perf_counter()
        with self._lock:
            result = self._scorer.score(samples, text)
        out = summarize(result, duration)
        out["scoring_ms"] = round((time.perf_counter() - t) * 1000)
        return out


def make_handler(engine: Engine, api_keys: list[str]):
    keys = [k.encode() for k in api_keys if k]

    class Handler(BaseHTTPRequestHandler):
        server_version = f"maraki-pronunciation/{API_VERSION}"

        def log_message(self, fmt, *args):  # no query strings in logs: they hold learner text
            log.info("%s %s %s", self.command, urlsplit(self.path).path, args[1] if len(args) > 1 else "")

        def _send(self, status: int, payload: dict):
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _error(self, e: ApiError):
            self._send(e.status, {"error": {"code": e.code, "message": e.message}})

        def _authorized(self) -> bool:
            if not keys:
                return True
            given = self.headers.get("X-Api-Key", "").encode()
            return any(hmac.compare_digest(given, k) for k in keys)

        def _route(self):
            url = urlsplit(self.path)
            parts = [p for p in url.path.split("/") if p]
            query = {k: v[0] for k, v in parse_qs(url.query).items()}
            if parts == ["v1", "health"] or parts in (["health"], ["healthz"]):
                return "health", parts, query
            if not self._authorized():
                raise ApiError(401, "missing or wrong X-Api-Key", "unauthorized")
            return None, parts, query

        def do_GET(self):
            try:
                special, parts, q = self._route()
                if special == "health":
                    return self._send(200, {"status": "ok", "api_version": API_VERSION})
                if parts == ["v1", "sentences"]:
                    return self._send(200, {"sentences": practice.list_sentences(q.get("level"))})
                if parts == ["v1", "sentences", "next"]:
                    exclude = [s for s in q.get("exclude", "").split(",") if s]
                    return self._send(200, {"sentence": practice.next_sentence(q.get("level"), exclude)})
                if len(parts) == 3 and parts[:2] == ["v1", "sentences"]:
                    s = practice.get_sentence(parts[2])
                    if not s:
                        raise ApiError(404, "unknown sentence", "not_found")
                    return self._send(200, {"sentence": s})
                raise ApiError(404, "not found", "not_found")
            except ApiError as e:
                return self._error(e)

        def do_POST(self):
            try:
                special, parts, q = self._route()
                if parts != ["v1", "attempts"]:
                    raise ApiError(404, "not found", "not_found")
                sentence = None
                if q.get("sentence_id"):
                    sentence = practice.get_sentence(q["sentence_id"])
                    if not sentence:
                        raise ApiError(404, "unknown sentence", "not_found")
                    text = sentence["text"]
                else:
                    text = q.get("text", "").strip()
                    if not text or len(text) > MAX_TEXT_CHARS:
                        raise ApiError(400, f"give sentence_id, or text of 1-{MAX_TEXT_CHARS} characters", "bad_text")
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    length = 0
                if length <= 0:
                    raise ApiError(411, "the recording must be the request body", "no_audio")
                if length > MAX_BODY_BYTES:
                    raise ApiError(413, "recording is too large", "too_large")
                summary = engine.score(self.rfile.read(length), text)
                return self._send(200, {
                    "sentence": sentence or {"id": None, "text": text},
                    "feedback": practice.build_feedback(summary),
                    "detail": summary,
                })
            except ApiError as e:
                return self._error(e)
            except Exception:
                log.exception("attempt failed")
                return self._error(ApiError(500, "scoring failed", "internal"))

    return Handler


def configured_keys() -> list[str]:
    raw = os.environ.get("PRON_API_KEYS") or os.environ.get("PRON_API_KEY") or ""
    return [k.strip() for k in raw.split(",") if k.strip()]


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    keys = configured_keys()
    host = os.environ.get("PRON_HOST", "127.0.0.1")
    port = int(os.environ.get("PRON_PORT", "8790"))
    threads = int(os.environ["PRON_THREADS"]) if os.environ.get("PRON_THREADS") else None
    max_seconds = float(os.environ.get("PRON_MAX_SECONDS", "30"))
    if not keys:
        if host not in ("127.0.0.1", "localhost", "::1"):
            raise SystemExit("PRON_API_KEYS must be set when binding to a non-local address")
        log.warning("no API keys set: no authentication (local development only)")
    if not shutil.which("ffmpeg"):
        log.warning("ffmpeg not found: M4A/AAC, WebM, 3GP and AMR recordings will be refused")
    engine = Engine(threads=threads, max_seconds=max_seconds)
    srv = ThreadingHTTPServer((host, port), make_handler(engine, keys))
    log.info("listening on %s:%d", host, port)
    srv.serve_forever()


if __name__ == "__main__":
    main()
