import json
import unittest

from prompt_composition import PromptComposition


class PromptCompositionTest(unittest.TestCase):
    def test_preserves_literals_and_resolves_once(self):
        result = PromptComposition().compose(json.dumps({
            "text": "  [[subject]]\n[[subject]] {red|blue} <Picture 1> [[empty]]!",
            "variables": [
                {"id": "subject", "label": "Renamed", "value": "[[other]]"},
                {"id": "empty", "label": "Empty", "value": ""},
            ],
        }))
        expected = "  [[other]]\n[[other]] {red|blue} <Picture 1> !"
        self.assertEqual(result, {"ui": {"text": [expected]}, "result": (expected,)})

    def test_model_reference_format_is_editor_guidance_only(self):
        result = PromptComposition().compose(json.dumps({
            "text": "Edit <Picture 4> with @image1 and <d>[English] hi",
            "referenceFormat": "minimax-h3",
            "variables": [],
        }))
        self.assertEqual(result["result"], ("Edit <Picture 4> with @image1 and <d>[English] hi",))

    def test_reports_missing_references(self):
        with self.assertRaisesRegex(ValueError, "Missing local variables: absent"):
            PromptComposition().compose(json.dumps({"text": "[[absent]] [[absent]]", "variables": []}))

    def test_rejects_ambiguous_or_malformed_documents(self):
        for document in (
            "invalid json",
            "null",
            '{"text":7,"variables":[]}',
            '{"text":"","variables":[{"id":"x","label":"X","value":2}]}',
            '{"text":"","variables":[{"id":"x\\n","label":"X","value":""}]}',
            '{"text":"","variables":[{"id":"x","label":"X","value":""},{"id":"x","label":"Y","value":""}]}',
        ):
            with self.subTest(document=document), self.assertRaises(ValueError):
                PromptComposition().compose(document)
