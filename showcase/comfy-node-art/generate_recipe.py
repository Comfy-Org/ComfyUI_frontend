#!/usr/bin/env python3
import json
from itertools import pairwise
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STEP_X = 190
STEP_Y = 230
LETTER_STRIDE = 1100

GLYPHS = {
    "C": {
        "points": [
            (4, 0),
            (3, 0),
            (2, 0),
            (1, 0),
            (0, 1),
            (0, 2),
            (0, 3),
            (0, 4),
            (0, 5),
            (1, 6),
            (2, 6),
            (3, 6),
            (4, 6),
        ],
        "edges": [
            [
                (4, 0),
                (3, 0),
                (2, 0),
                (1, 0),
                (0, 1),
                (0, 2),
                (0, 3),
                (0, 4),
                (0, 5),
                (1, 6),
                (2, 6),
                (3, 6),
                (4, 6),
            ]
        ],
    },
    "O": {
        "points": [
            (1, 0),
            (2, 0),
            (3, 0),
            (4, 1),
            (4, 2),
            (4, 3),
            (4, 4),
            (4, 5),
            (3, 6),
            (2, 6),
            (1, 6),
            (0, 5),
            (0, 4),
            (0, 3),
            (0, 2),
            (0, 1),
        ],
        "edges": [
            [
                (1, 0),
                (2, 0),
                (3, 0),
                (4, 1),
                (4, 2),
                (4, 3),
                (4, 4),
                (4, 5),
                (3, 6),
                (2, 6),
                (1, 6),
                (0, 5),
                (0, 4),
                (0, 3),
                (0, 2),
                (0, 1),
            ]
        ],
    },
    "M": {
        "points": [
            (0, 6),
            (0, 5),
            (0, 4),
            (0, 3),
            (0, 2),
            (0, 1),
            (0, 0),
            (1, 2),
            (2, 4),
            (3, 2),
            (4, 0),
            (4, 1),
            (4, 2),
            (4, 3),
            (4, 4),
            (4, 5),
            (4, 6),
        ],
        "edges": [
            [
                (0, 6),
                (0, 5),
                (0, 4),
                (0, 3),
                (0, 2),
                (0, 1),
                (0, 0),
                (1, 2),
                (2, 4),
                (3, 2),
                (4, 0),
                (4, 1),
                (4, 2),
                (4, 3),
                (4, 4),
                (4, 5),
                (4, 6),
            ]
        ],
    },
    "F": {
        "points": [
            (0, 6),
            (0, 5),
            (0, 4),
            (0, 3),
            (0, 2),
            (0, 1),
            (0, 0),
            (1, 0),
            (2, 0),
            (3, 0),
            (1, 3),
            (2, 3),
            (3, 3),
        ],
        "edges": [
            [
                (0, 6),
                (0, 5),
                (0, 4),
                (0, 3),
                (0, 2),
                (0, 1),
                (0, 0),
                (1, 0),
                (2, 0),
                (3, 0),
            ],
            [(0, 3), (1, 3), (2, 3), (3, 3)],
        ],
    },
    "Y": {
        "points": [
            (0, 0),
            (1, 1),
            (2, 2),
            (3, 1),
            (4, 0),
            (2, 3),
            (2, 4),
            (2, 5),
            (2, 6),
        ],
        "edges": [
            [(0, 0), (1, 1), (2, 2), (3, 1), (4, 0)],
            [(2, 2), (2, 3), (2, 4), (2, 5), (2, 6)],
        ],
    },
}


def alias(letter_index, point):
    x, y = point
    return f"{letter_index}_{x}_{y}"


def build_recipe():
    ops = []
    for letter_index, (letter, glyph) in enumerate(GLYPHS.items()):
        for tile_index, point in enumerate(glyph["points"], start=1):
            x, y = point
            ops.append(
                {
                    "op": "add_node",
                    "class_type": "NoodleSegment",
                    "as": alias(letter_index, point),
                    "at": [letter_index * LETTER_STRIDE + x * STEP_X, y * STEP_Y],
                    "title": f"{letter} · {tile_index:02d}",
                }
            )
        for chain in glyph["edges"]:
            for source, target in pairwise(chain):
                ops.append(
                    {
                        "op": "connect",
                        "from": f"{alias(letter_index, source)}.noodle",
                        "to": f"{alias(letter_index, target)}.noodle",
                    }
                )
    return ops


def main():
    object_info = {
        "NoodleSegment": {
            "name": "NoodleSegment",
            "display_name": "Noodle Segment",
            "description": "A non-executable offline node-art tile.",
            "category": "showcase/node-art",
            "python_module": "showcase.mock_only",
            "output_node": False,
            "output": ["NOODLE"],
            "output_is_list": [False],
            "output_name": ["noodle"],
            "input": {"required": {"noodle": ["NOODLE", {"forceInput": True}]}},
            "input_order": {"required": ["noodle"]},
        }
    }
    workflow = {
        "id": "c0f0c0f0-2026-4c0f-80f0-c0f0c0f02026",
        "revision": 0,
        "last_node_id": 0,
        "last_link_id": 0,
        "nodes": [],
        "links": [],
        "groups": [],
        "config": {},
        "extra": {"ds": {"scale": 0.35, "offset": [120.0, 300.0]}},
        "version": 0.4,
    }
    (ROOT / "object_info.json").write_text(
        json.dumps(object_info, indent=2) + "\n", encoding="utf-8"
    )
    (ROOT / "comfy-noodle-comfy.json").write_text(
        json.dumps(workflow, indent=2) + "\n", encoding="utf-8"
    )
    (ROOT / "workflow-ops.json").write_text(
        json.dumps(build_recipe(), indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
