import json
import re

REFERENCE = r"\[\[([^\[\]\n]+)\]\]"


def _local_values(variables):
    values = {}
    for variable in variables:
        if not isinstance(variable, dict) or not all(isinstance(variable.get(key), str) for key in ("id", "label", "value")):
            raise ValueError("Each local variable must have a string id, label and value")
        identifier = variable["id"]
        if not re.fullmatch(r"[^\[\]\n]+", identifier) or identifier in values:
            raise ValueError("Local variable IDs must be unique and contain no brackets or newlines")
        values[identifier] = variable["value"]
    return values


def compose_prompt(document, wired=None):
    """Resolve a saved prompt document once, filling references from local variables and connected inputs."""
    data = json.loads(document)
    if not isinstance(data, dict) or not isinstance(data.get("text"), str) or not isinstance(data.get("variables"), list):
        raise ValueError("Expected a prompt document with text and variables")
    values = _local_values(data["variables"])
    connected = {name: value for name, value in (wired or {}).items() if value is not None}
    shadowed = sorted(values.keys() & connected.keys())
    if shadowed:
        raise ValueError("Local variables shadow connected inputs: " + ", ".join(shadowed))
    values |= {name: str(value) for name, value in connected.items()}
    missing = list(dict.fromkeys(identifier for identifier in re.findall(REFERENCE, data["text"]) if identifier not in values))
    if missing:
        raise ValueError("Missing local variables: " + ", ".join(missing))
    return re.sub(REFERENCE, lambda match: values[match[1]], data["text"])
