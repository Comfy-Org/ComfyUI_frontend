import json

from comfy_api.latest import io

from .prompt_document import compose_prompts


def _single(value):
    return value[0] if isinstance(value, list) else value


class PromptComposition(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="DevToolsPromptComposition",
            display_name="Prompt Composition (DevTools)",
            category="DevTools",
            description="Experimental prompt variables. Connect text to fill [[text_N]] references; a list input or a batch variable produces one prompt per item.",
            is_output_node=True,
            is_input_list=True,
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
                io.Int.Input(
                    "seed",
                    default=0,
                    min=0,
                    max=0xFFFFFFFFFFFFFFFF,
                    optional=True,
                    control_after_generate=io.ControlAfterGenerate.fixed,
                    tooltip="Drives random batch picks; the same seed makes the same picks.",
                ),
            ],
            outputs=[io.String.Output("prompt", display_name="prompt", is_output_list=True)],
        )

    @classmethod
    def execute(cls, document, wired=None, seed=0):
        prompts = compose_prompts(_single(document), wired, _single(seed))
        return io.NodeOutput(prompts, ui={"text": prompts})


NODE_CLASS_MAPPINGS = {"DevToolsPromptComposition": PromptComposition}
NODE_DISPLAY_NAME_MAPPINGS = {"DevToolsPromptComposition": "Prompt Composition (DevTools)"}
