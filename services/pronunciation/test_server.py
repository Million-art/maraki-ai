"""Tests for the HTTP API: python -m unittest test_server (needs requirements.txt; ffmpeg for M4A/WebM).

Uses a fake scorer, so no model download. Real audio decoding is exercised with generated files."""
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from types import SimpleNamespace as NS
from urllib.parse import quote

import numpy as np
import soundfile as sf

from server import Engine, make_handler, ThreadingHTTPServer


class FakeScorer:
    def __init__(self):
        self.calls = []

    def score(self, samples, text):
        self.calls.append((len(samples), text))
        phones = lambda *ps: [NS(ipa=i, prob=pr) for i, pr in ps]
        return NS(
            scores={"accuracy": 0.7, "fluency": 0.8, "prosodic": 0.75, "total": 0.72},
            completeness=1.0,
            words=[NS(text="The", prob=0.95, phones=phones(("ð", 0.9), ("ə", 0.99))),
                   NS(text="snake", prob=0.31, phones=phones(("s", 0.9), ("n", 0.95), ("eɪ", 0.2), ("k", 0.9)))],
            audio=NS(retry_recommended=False, issues=[]),
            warnings=[],
        )


def tone(seconds=1.0, sr=48000):
    t = np.arange(int(seconds * sr)) / sr
    return (0.1 * np.sin(2 * np.pi * 220 * t)).astype(np.float32), sr


def opus_bytes(seconds=1.0):
    buf = io.BytesIO()
    sf.write(buf, *tone(seconds), format="OGG", subtype="OPUS")
    return buf.getvalue()


def ffmpeg_bytes(ext, codec, seconds=1.5):
    with tempfile.TemporaryDirectory() as d:
        sf.write(f"{d}/in.wav", *tone(seconds))
        subprocess.run(["ffmpeg", "-loglevel", "error", "-i", f"{d}/in.wav", "-c:a", codec, f"{d}/out.{ext}"], check=True)
        with open(f"{d}/out.{ext}", "rb") as f:
            return f.read()


class ApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeScorer()
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Engine(scorer=cls.fake, max_seconds=5), ["bot-key", "app-key"]))
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def call(self, path, body=None, key="bot-key"):
        req = urllib.request.Request(self.base + path, data=body, method="POST" if body is not None else "GET",
                                     headers={"X-Api-Key": key} if key else {})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_health_needs_no_key(self):
        self.assertEqual(self.call("/v1/health", key=None), (200, {"status": "ok", "api_version": 1}))

    def test_sentences(self):
        status, body = self.call("/v1/sentences?level=B1")
        self.assertEqual(status, 200)
        self.assertTrue(body["sentences"] and all(s["level"] == "intermediate" for s in body["sentences"]))
        status, body = self.call("/v1/sentences/next?level=advanced&exclude=a1,a2")
        self.assertEqual(body["sentence"]["level"], "advanced")
        self.assertNotIn(body["sentence"]["id"], ("a1", "a2"))
        self.assertEqual(self.call("/v1/sentences/b2")[1]["sentence"]["text"], "The snake is in the snow.")
        self.assertEqual(self.call("/v1/sentences/zz")[0], 404)

    def test_attempt_with_bank_sentence(self):
        status, body = self.call("/v1/attempts?sentence_id=b2", opus_bytes(1.5), key="app-key")
        self.assertEqual(status, 200)
        self.assertEqual(body["sentence"]["id"], "b2")
        fb = body["feedback"]
        self.assertEqual((fb["status"], fb["score"]), ("scored", 72))
        self.assertEqual(fb["words_to_fix"][0]["word"], "snake")
        self.assertIn("ስኔይክ", fb["words_to_fix"][0]["tip"]["am"])
        self.assertEqual(self.fake.calls[-1], (24000, "The snake is in the snow."))  # resampled to 16 kHz

    def test_attempt_with_free_text(self):
        status, body = self.call(f"/v1/attempts?text={quote('Selam, how are you?')}", opus_bytes())
        self.assertEqual((status, body["sentence"]["text"]), (200, "Selam, how are you?"))

    @unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg not installed")
    def test_phone_and_browser_formats(self):
        for ext, codec in [("m4a", "aac"), ("webm", "libopus"), ("3gp", "aac")]:
            status, body = self.call("/v1/attempts?sentence_id=b1", ffmpeg_bytes(ext, codec))
            self.assertEqual(status, 200, f"{ext}: {body}")
            self.assertAlmostEqual(body["detail"]["duration_s"], 1.5, delta=0.1)

    def test_auth(self):
        self.assertEqual(self.call("/v1/sentences", key="nope")[0], 401)
        self.assertEqual(self.call("/v1/sentences", key=None)[0], 401)
        self.assertEqual(self.call("/v1/attempts?sentence_id=b1", opus_bytes(), key=None)[1]["error"]["code"], "unauthorized")

    def test_bad_input(self):
        code = lambda path, body: self.call(path, body)[1]["error"]["code"]
        self.assertEqual(code("/v1/attempts?sentence_id=b1", b"not audio at all"), "unreadable_audio")
        self.assertEqual(code("/v1/attempts?sentence_id=b1", opus_bytes(0.1)), "too_short")
        self.assertEqual(code("/v1/attempts?sentence_id=b1", opus_bytes(6)), "too_long")
        self.assertEqual(code("/v1/attempts?sentence_id=zz", opus_bytes()), "not_found")
        self.assertEqual(code("/v1/attempts", opus_bytes()), "bad_text")
        self.assertEqual(code("/v1/attempts?text=" + "x" * 301, opus_bytes()), "bad_text")


if __name__ == "__main__":
    unittest.main()
