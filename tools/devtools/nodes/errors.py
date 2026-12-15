from __future__ import annotations

import threading

from server import PromptServer


class ErrorRaiseNode:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    RETURN_TYPES = ("IMAGE",)
    FUNCTION = "raise_error"
    CATEGORY = "DevTools"
    DESCRIPTION = "Raise an error for development purposes"

    def raise_error(self):
        raise Exception("Error node was called!")


class ErrorRaiseNodeWithMessage:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"message": ("STRING", {"multiline": True})}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True

    FUNCTION = "raise_error"
    CATEGORY = "DevTools"
    DESCRIPTION = "Raise an error with message for development purposes"

    def raise_error(self, message: str):
        raise Exception(message)


class ExperimentalNode:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "experimental_function"
    CATEGORY = "DevTools"
    DESCRIPTION = "A experimental node"

    EXPERIMENTAL = True

    def experimental_function(self):
        print("Experimental node was called!")


class DeprecatedNode:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {}}

    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "deprecated_function"
    CATEGORY = "DevTools"
    DESCRIPTION = "A deprecated node"

    DEPRECATED = True

    def deprecated_function(self):
        print("Deprecated node was called!")


_execution_warning_releases: dict[str, threading.Event] = {}


def release_execution_warning(prompt_id: str) -> None:
    _execution_warning_releases.setdefault(prompt_id, threading.Event()).set()


class EmitExecutionWarning:
    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "text": ("STRING", {"default": "Falling back to CPU"}),
                "count": ("INT", {"default": 1, "min": 0, "max": 10}),
                "raise_error": ("BOOLEAN", {"default": False}),
                "wait_for_release": ("BOOLEAN", {"default": False}),
            },
            "optional": {"value": ("*",)},
            "hidden": {"unique_id": "UNIQUE_ID"},
        }

    RETURN_TYPES = ("*",)
    OUTPUT_NODE = True
    FUNCTION = "emit"
    CATEGORY = "DevTools"
    DESCRIPTION = "Send count execution_warning events for this node, optionally after POST /devtools/release_execution_warning names its prompt id, and optionally fail afterwards"

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        return float("nan")

    @classmethod
    def VALIDATE_INPUTS(cls, input_types=None, **kwargs):
        return True

    def emit(self, text, count, raise_error, wait_for_release, unique_id, value=None):
        server = PromptServer.instance
        if wait_for_release:
            prompt_id = server.last_prompt_id
            release = _execution_warning_releases.setdefault(prompt_id, threading.Event())
            released = release.wait(timeout=30.0)
            _execution_warning_releases.pop(prompt_id, None)
            if not released:
                raise TimeoutError(f"No release for prompt {prompt_id} within 30 s")
        for _ in range(count):
            server.send_sync(
                "execution_warning",
                {"prompt_id": server.last_prompt_id, "node": unique_id, "text": text},
                server.client_id,
            )
        if raise_error:
            raise Exception(f"{text} then failed")
        return (value,)


NODE_CLASS_MAPPINGS = {
    "DevToolsErrorRaiseNode": ErrorRaiseNode,
    "DevToolsErrorRaiseNodeWithMessage": ErrorRaiseNodeWithMessage,
    "DevToolsExperimentalNode": ExperimentalNode,
    "DevToolsDeprecatedNode": DeprecatedNode,
    "DevToolsEmitExecutionWarning": EmitExecutionWarning,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "DevToolsErrorRaiseNode": "Raise Error",
    "DevToolsErrorRaiseNodeWithMessage": "Raise Error with Message",
    "DevToolsExperimentalNode": "Experimental Node",
    "DevToolsDeprecatedNode": "Deprecated Node",
    "DevToolsEmitExecutionWarning": "Emit Execution Warning",
}

__all__ = [
    "ErrorRaiseNode",
    "ErrorRaiseNodeWithMessage",
    "ExperimentalNode",
    "DeprecatedNode",
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
]
