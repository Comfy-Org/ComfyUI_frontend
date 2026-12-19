import json
import random
import re

REFERENCE = r"\[\[([^\[\]\n]+)\]\]"
MAX_PROMPTS = 64
BATCH_POLICIES = ("hold", "cycle", "random")


def _variable_items(variable):
    batch = variable.get("batch")
    if batch is None:
        return [variable["value"]], "hold"
    if batch not in BATCH_POLICIES:
        raise ValueError("Unknown batch policy: " + str(batch))
    return [line for line in variable["value"].split("\n") if line] or [""], batch


def _local_values(variables):
    values = {}
    for variable in variables:
        if not isinstance(variable, dict) or not all(isinstance(variable.get(key), str) for key in ("id", "label", "value")):
            raise ValueError("Each local variable must have a string id, label and value")
        identifier = variable["id"]
        if not re.fullmatch(r"[^\[\]\n]+", identifier) or identifier in values:
            raise ValueError("Local variable IDs must be unique and contain no brackets or newlines")
        values[identifier] = _variable_items(variable)
    return values


def _connected_values(wired):
    connected = {}
    for name, value in (wired or {}).items():
        items = [str(item) for item in (value if isinstance(value, list) else [value]) if item is not None]
        if items:
            connected[name] = (items, "hold")
    return connected


def _read_document(document):
    data = json.loads(document)
    if not isinstance(data, dict) or not isinstance(data.get("text"), str) or not isinstance(data.get("variables"), list):
        raise ValueError("Expected a prompt document with text and variables")
    return data


def _pick(items, policy, index, rng):
    if policy == "random":
        return rng.choice(items)
    if policy == "cycle":
        return items[index % len(items)]
    return items[min(index, len(items) - 1)]


def compose_prompts(document, wired=None, seed=0):
    """Resolve a saved prompt document into one prompt per batch item, filling references from local variables and connected inputs."""
    data = _read_document(document)
    values = _local_values(data["variables"])
    connected = _connected_values(wired)
    shadowed = sorted(values.keys() & connected.keys())
    if shadowed:
        raise ValueError("Local variables shadow connected inputs: " + ", ".join(shadowed))
    values |= connected
    referenced = list(dict.fromkeys(re.findall(REFERENCE, data["text"])))
    missing = [identifier for identifier in referenced if identifier not in values]
    if missing:
        raise ValueError("Missing local variables: " + ", ".join(missing))
    count = max((len(values[identifier][0]) for identifier in referenced if values[identifier][1] != "random"), default=1)
    if count > MAX_PROMPTS:
        raise ValueError(f"{count} prompts exceed the limit of {MAX_PROMPTS}")
    rng = random.Random(seed)
    prompts = []
    for index in range(count):
        picks = {identifier: _pick(*values[identifier], index, rng) for identifier in referenced}
        prompts.append(re.sub(REFERENCE, lambda match: picks[match[1]], data["text"]))
    return prompts
