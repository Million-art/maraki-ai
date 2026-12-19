"""Tests for the platform-neutral practice logic: python -m unittest test_practice"""
import random
import unittest

import practice as p

SAMPLE = {  # an Amharic speaker reading "Please call Stella..." (Speech Accent Archive)
    "total": 0.693, "accuracy": 0.735, "fluency": 0.722, "completeness": 1.0,
    "audio": {"retry_recommended": False, "issues": []},
    "words": [
        {"text": "Please", "prob": 0.921, "weakest_phone": "z"},
        {"text": "these", "prob": 0.193, "weakest_phone": "i"},
        {"text": "snake", "prob": 0.31, "weakest_phone": "eɪ"},
        {"text": "a", "prob": 0.2, "weakest_phone": "ə"},
        {"text": "slabs", "prob": 0.45, "weakest_phone": "s"},
        {"text": "scoop", "prob": 0.48, "weakest_phone": "u"},
        {"text": "store", "prob": 0.891, "weakest_phone": "ɹ"},
    ],
}


class SentenceBank(unittest.TestCase):
    def test_levels_and_ids(self):
        for lv in p.LEVELS:
            self.assertGreaterEqual(len(p.list_sentences(lv)), 5)
        ids = [s["id"] for s in p.SENTENCES]
        self.assertEqual(len(ids), len(set(ids)))
        for s in p.SENTENCES:
            self.assertTrue(s["focus"]["am"] and s["focus"]["en"])

    def test_normalize_level(self):
        for raw, want in [("A2", "beginner"), ("B1", "intermediate"), ("intermediate", "intermediate"),
                          ("C1", "advanced"), (None, "beginner"), ("UNTESTED", "beginner")]:
            self.assertEqual(p.normalize_level(raw), want)

    def test_next_avoids_recent(self):
        pool = [s["id"] for s in p.list_sentences("beginner")]
        self.assertEqual(p.next_sentence("A1", pool[:-1], random.Random(1))["id"], pool[-1])
        self.assertIn(p.next_sentence("beginner", pool, random.Random(1))["id"], pool)
        self.assertEqual(p.get_sentence("b2")["text"], "The snake is in the snow.")
        self.assertIsNone(p.get_sentence("nope"))


class Tips(unittest.TestCase):
    def test_phone_tips(self):
        self.assertIn("ስኔይክ", p.tip_for_word("snake", "eɪ")["am"])
        self.assertIn("snayk", p.tip_for_word("snake", "eɪ")["en"])
        self.assertIn("ምላስዎን", p.tip_for_word("three", "θ")["am"])
        self.assertIn("ቭ", p.tip_for_word("very", "v")["am"])

    def test_cluster_and_fallbacks(self):
        self.assertIs(p.tip_for_word("slabs", "s"), p.CLUSTER_TIP)
        self.assertIs(p.tip_for_word("Stella", None), p.CLUSTER_TIP)
        self.assertIs(p.tip_for_word("think", "x"), p.PHONE_TIPS["θ"])
        self.assertIs(p.tip_for_word("bags", None), p.FINAL_CONSONANT_TIP)
        self.assertIs(p.tip_for_word("hello", None), p.GENERIC_TIP)

    def test_every_tip_has_both_languages(self):
        for t in [*p.PHONE_TIPS.values(), p.CLUSTER_TIP, p.FINAL_CONSONANT_TIP, p.GENERIC_TIP]:
            self.assertTrue(t["am"] and t["en"])


class Feedback(unittest.TestCase):
    def test_scored(self):
        f = p.build_feedback(SAMPLE)
        self.assertEqual(f["status"], "scored")
        self.assertEqual((f["score"], f["accuracy"], f["fluency"]), (69, 74, 72))
        self.assertEqual(f["band"]["key"], "getting_there")
        self.assertEqual([w["word"] for w in f["words_to_fix"]], ["these", "snake", "slabs"])
        self.assertEqual(f["words_to_fix"][1]["sound"], "eɪ")
        self.assertEqual(len(f["words"]), 7)

    def test_bands(self):
        self.assertEqual([p.band(s)["key"] for s in (90, 75, 65, 10)],
                         ["excellent", "good", "getting_there", "practise_again"])
        self.assertEqual((p.percent(None), p.percent(1.4)), (0, 100))

    def test_retry_and_incomplete(self):
        self.assertEqual(p.build_feedback({**SAMPLE, "audio": {"retry_recommended": True}})["status"], "retry_audio")
        f = p.build_feedback({**SAMPLE, "completeness": 0.3})
        self.assertEqual(f["status"], "incomplete")
        self.assertTrue(f["message"]["am"] and f["message"]["en"])


if __name__ == "__main__":
    unittest.main()
