import json

from comfy_api.latest import io

from .prompt_document import compose_prompt


class PromptComposition(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="DevToolsPromptComposition",
            display_name="Prompt Composition (DevTools)",
            category="DevTools",
            description="Experimental prompt variables. Connect text to fill [[text_N]] references; connect prompt to an encoder's text input.",
            is_output_node=True,
            inputs=[
                io.String.Input(
                    "document",
                    socketless=True,
                    default=json.dumps({"text": "A studio photograph of a ceramic cup.", "variables": []}),
                    extra_dict={"widgetType": "PROMPT_COMPOSITION"},
                ),
                io.Autogrow.Input(
                    "wired",
                    optional=True,
                    template=io.Autogrow.TemplatePrefix(io.String.Input("text"), prefix="text_", min=0, max=10),
                ),
            ],
            outputs=[io.String.Output("prompt", display_name="prompt")],
        )

    @classmethod
    def execute(cls, document, wired=None):
        text = compose_prompt(document, wired)
        return io.NodeOutput(text, ui={"text": [text]})


NODE_CLASS_MAPPINGS = {"DevToolsPromptComposition": PromptComposition}
NODE_DISPLAY_NAME_MAPPINGS = {"DevToolsPromptComposition": "Prompt Composition (DevTools)"}
