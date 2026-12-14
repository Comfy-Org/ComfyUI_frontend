import json
import unittest

from prompt_document import compose_prompt


class PromptCompositionTest(unittest.TestCase):
    def test_preserves_literals_and_resolves_once(self):
        result = compose_prompt(json.dumps({
            "text": "  [[subject]]\n[[subject]] {red|blue} <Picture 1> [[empty]]!",
            "variables": [
                {"id": "subject", "label": "Renamed", "value": "[[other]]"},
                {"id": "empty", "label": "Empty", "value": ""},
            ],
        }))
        expected = "  [[other]]\n[[other]] {red|blue} <Picture 1> !"
        self.assertEqual(result, expected)

    def test_model_reference_format_is_editor_guidance_only(self):
        result = compose_prompt(json.dumps({
            "text": "Edit <Picture 4> with @image1 and <d>[English] hi",
            "referenceFormat": "minimax-h3",
            "variables": [],
        }))
        self.assertEqual(result, "Edit <Picture 4> with @image1 and <d>[English] hi")

    def test_reports_missing_references(self):
        with self.assertRaisesRegex(ValueError, "Missing local variables: absent"):
            compose_prompt(json.dumps({"text": "[[absent]] [[absent]]", "variables": []}))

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
                compose_prompt(document)

    def test_fills_references_from_connected_inputs(self):
        document = json.dumps({"text": "[[text_1]] beside [[cup]]", "variables": [{"id": "cup", "label": "Cup", "value": "a mug"}]})
        self.assertEqual(compose_prompt(document, {"text_0": None, "text_1": "A knight"}), "A knight beside a mug")

    def test_reports_disconnected_inputs_as_missing(self):
        with self.assertRaisesRegex(ValueError, "Missing local variables: text_0"):
            compose_prompt(json.dumps({"text": "[[text_0]]", "variables": []}), {"text_0": None})

    def test_rejects_local_variables_that_shadow_connected_inputs(self):
        document = json.dumps({"text": "[[text_0]]", "variables": [{"id": "text_0", "label": "T", "value": "local"}]})
        with self.assertRaisesRegex(ValueError, "shadow connected inputs: text_0"):
            compose_prompt(document, {"text_0": "wired"})
