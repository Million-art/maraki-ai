"""Tests for the pronunciation service: python -m unittest test_server (needs requirements.txt).

Uses a fake scorer, so no model download; real audio decoding is exercised with a generated WAV."""
import io
import json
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
        phones = lambda *ps: [NS(ipa=i, prob=p) for i, p in ps]
        return NS(
            scores={"accuracy": 0.7, "fluency": 0.8, "prosodic": 0.75, "total": 0.72},
            completeness=1.0,
            words=[NS(text="The", prob=0.95, phones=phones(("ð", 0.9), ("ə", 0.99))),
                   NS(text="snake", prob=0.31, phones=phones(("s", 0.9), ("n", 0.95), ("eɪ", 0.2), ("k", 0.9)))],
            audio=NS(retry_recommended=False, issues=[]),
            warnings=[],
        )


def wav_bytes(seconds=1.0, sr=48000):
    t = np.arange(int(seconds * sr)) / sr
    buf = io.BytesIO()
    sf.write(buf, (0.1 * np.sin(2 * np.pi * 220 * t)).astype(np.float32), sr, format="OGG", subtype="OPUS")
    return buf.getvalue()


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fake = FakeScorer()
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(Engine(scorer=cls.fake, max_seconds=5), "k3y"))
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def post(self, body, text="The snake is in the snow.", key="k3y"):
        req = urllib.request.Request(f"{self.base}/score?text={quote(text)}", data=body, method="POST",
                                     headers={"X-Api-Key": key} if key else {})
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_health(self):
        with urllib.request.urlopen(f"{self.base}/health") as r:
            self.assertEqual(json.load(r), {"status": "ok"})

    def test_scores_opus_voice_note(self):
        status, body = self.post(wav_bytes(1.5))
        self.assertEqual(status, 200)
        self.assertEqual(body["total"], 0.72)
        self.assertEqual(body["words"][1]["weakest_phone"], "eɪ")
        self.assertAlmostEqual(body["duration_s"], 1.5, places=1)
        self.assertEqual(self.fake.calls[-1], (24000, "The snake is in the snow."))  # resampled to 16 kHz

    def test_rejects_bad_key(self):
        self.assertEqual(self.post(wav_bytes(), key="nope")[0], 401)
        self.assertEqual(self.post(wav_bytes(), key=None)[0], 401)

    def test_rejects_bad_input(self):
        self.assertEqual(self.post(b"not audio")[0], 422)
        self.assertEqual(self.post(wav_bytes(0.1))[0], 422)
        self.assertEqual(self.post(wav_bytes(6))[0], 413)
        self.assertEqual(self.post(wav_bytes(), text="")[0], 400)
        self.assertEqual(self.post(wav_bytes(), text="x" * 301)[0], 400)


if __name__ == "__main__":
    unittest.main()
