import json
import re


class PromptComposition:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"document": ("STRING", {
            "widgetType": "PROMPT_COMPOSITION",
            "socketless": True,
            "default": json.dumps({"text": "A studio photograph of a ceramic cup.", "variables": []}),
        })}}

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("prompt",)
    FUNCTION = "compose"
    CATEGORY = "DevTools"
    OUTPUT_NODE = True
    DESCRIPTION = "Experimental local prompt variables. Connect prompt to an encoder's text input."

    def compose(self, document):
        data = json.loads(document)
        if not isinstance(data, dict) or not isinstance(data.get("text"), str) or not isinstance(data.get("variables"), list):
            raise ValueError("Expected a prompt document with text and variables")
        values = {}
        for variable in data["variables"]:
            if not isinstance(variable, dict) or not all(isinstance(variable.get(key), str) for key in ("id", "label", "value")):
                raise ValueError("Each local variable must have a string id, label and value")
            identifier = variable["id"]
            if not re.fullmatch(r"[^\[\]\n]+", identifier) or identifier in values:
                raise ValueError("Local variable IDs must be unique and contain no brackets or newlines")
            values[identifier] = variable["value"]
        pattern = r"\[\[([^\[\]\n]+)\]\]"
        missing = list(dict.fromkeys(identifier for identifier in re.findall(pattern, data["text"]) if identifier not in values))
        if missing:
            raise ValueError("Missing local variables: " + ", ".join(missing))
        text = re.sub(pattern, lambda match: values[match[1]], data["text"])
        return {"ui": {"text": [text]}, "result": (text,)}


NODE_CLASS_MAPPINGS = {"DevToolsPromptComposition": PromptComposition}
NODE_DISPLAY_NAME_MAPPINGS = {"DevToolsPromptComposition": "Prompt Composition (DevTools)"}
