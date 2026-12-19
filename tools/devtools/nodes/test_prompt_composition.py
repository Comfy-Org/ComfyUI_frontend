import json
import unittest

from prompt_document import compose_prompts


def document(text, *variables):
    return json.dumps({"text": text, "variables": list(variables)})


class PromptCompositionTest(unittest.TestCase):
    def test_preserves_literals_and_resolves_once(self):
        result = compose_prompts(document(
            "  [[subject]]\n[[subject]] {red|blue} <Picture 1> [[empty]]!",
            {"id": "subject", "label": "Renamed", "value": "[[other]]"},
            {"id": "empty", "label": "Empty", "value": ""},
        ))
        self.assertEqual(result, ["  [[other]]\n[[other]] {red|blue} <Picture 1> !"])

    def test_model_reference_format_is_editor_guidance_only(self):
        result = compose_prompts(json.dumps({
            "text": "Edit <Picture 4> with @image1 and <d>[English] hi",
            "referenceFormat": "minimax-h3",
            "variables": [],
        }))
        self.assertEqual(result, ["Edit <Picture 4> with @image1 and <d>[English] hi"])

    def test_reports_missing_references(self):
        with self.assertRaisesRegex(ValueError, "Missing local variables: absent"):
            compose_prompts(document("[[absent]] [[absent]]"))

    def test_rejects_ambiguous_or_malformed_documents(self):
        for raw in (
            "invalid json",
            "null",
            '{"text":7,"variables":[]}',
            '{"text":"","variables":[{"id":"x","label":"X","value":2}]}',
            '{"text":"","variables":[{"id":"x\\n","label":"X","value":""}]}',
            '{"text":"","variables":[{"id":"x","label":"X","value":""},{"id":"x","label":"Y","value":""}]}',
            '{"text":"","variables":[{"id":"x","label":"X","value":"","batch":"shuffle"}]}',
        ):
            with self.subTest(document=raw), self.assertRaises(ValueError):
                compose_prompts(raw)

    def test_fills_references_from_connected_inputs(self):
        raw = document("[[text_1]] beside [[cup]]", {"id": "cup", "label": "Cup", "value": "a mug"})
        self.assertEqual(compose_prompts(raw, {"text_0": None, "text_1": ["A knight"]}), ["A knight beside a mug"])

    def test_reports_disconnected_inputs_as_missing(self):
        with self.assertRaisesRegex(ValueError, "Missing local variables: text_0"):
            compose_prompts(document("[[text_0]]"), {"text_0": None})

    def test_rejects_local_variables_that_shadow_connected_inputs(self):
        raw = document("[[text_0]]", {"id": "text_0", "label": "T", "value": "local"})
        with self.assertRaisesRegex(ValueError, "shadow connected inputs: text_0"):
            compose_prompts(raw, {"text_0": ["wired"]})

    def test_multiline_value_without_batch_stays_one_literal(self):
        raw = document("[[a]]", {"id": "a", "label": "A", "value": "x\ny"})
        self.assertEqual(compose_prompts(raw), ["x\ny"])

    def test_longest_list_sets_the_count_and_policies_pick_per_index(self):
        raw = document(
            "[[who]]/[[where]]/[[light]]/[[who]]",
            {"id": "who", "label": "Who", "value": "knight\n\nwitch\nbard", "batch": "hold"},
            {"id": "where", "label": "Where", "value": "forest\ncity", "batch": "cycle"},
            {"id": "light", "label": "Light", "value": "dawn\ndusk", "batch": "hold"},
        )
        self.assertEqual(compose_prompts(raw), [
            "knight/forest/dawn/knight",
            "witch/city/dusk/witch",
            "bard/forest/dusk/bard",
        ])

    def test_connected_lists_expand_and_unreferenced_lists_do_not(self):
        raw = document("[[text_0]] [[cup]]", {"id": "cup", "label": "Cup", "value": "mug", "batch": "hold"},
                       {"id": "unused", "label": "U", "value": "1\n2\n3\n4\n5", "batch": "hold"})
        self.assertEqual(compose_prompts(raw, {"text_0": ["red", "blue"]}), ["red mug", "blue mug"])

    def test_random_picks_are_seeded_and_do_not_set_the_count(self):
        raw = document(
            "[[who]] [[mood]]",
            {"id": "who", "label": "Who", "value": "knight\nwitch", "batch": "hold"},
            {"id": "mood", "label": "Mood", "value": "\n".join(f"m{n}" for n in range(20)), "batch": "random"},
        )
        first = compose_prompts(raw, seed=7)
        self.assertEqual(len(first), 2)
        self.assertEqual(first, compose_prompts(raw, seed=7))
        self.assertNotEqual(
            [compose_prompts(raw, seed=seed) for seed in range(5)],
            [first] * 5,
        )

    def test_rejects_batches_past_the_limit(self):
        raw = document("[[n]]", {"id": "n", "label": "N", "value": "\n".join(map(str, range(65))), "batch": "hold"})
        with self.assertRaisesRegex(ValueError, "65 prompts exceed the limit of 64"):
            compose_prompts(raw)


if __name__ == "__main__":
    unittest.main()
