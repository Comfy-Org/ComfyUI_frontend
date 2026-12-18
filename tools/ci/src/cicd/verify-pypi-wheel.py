#!/usr/bin/env python3
"""Verify the built PyPI wheel artifact before publishing.

Checks that the target dist directory contains:
- Exactly 1 .whl artifact and 0 sdist (.tar.gz/.zip/.tar.bz2/.tgz) or other entries.
- Zero *.map files inside the wheel zip archive.
- Wheel file size at or below the configured byte limit (default: 20 MiB).
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
import zipfile

DEFAULT_MAX_BYTES = 20 * 1024 * 1024
SDIST_SUFFIXES = (".tar.gz", ".zip", ".tar.bz2", ".tgz")


def _format_mib(num_bytes: int) -> str:
    return f"{num_bytes / (1024 * 1024):.2f} MiB"


def verify_dist_dir(
    dist_dir: Path, max_bytes: int = DEFAULT_MAX_BYTES
) -> tuple[list[str], str]:
    if max_bytes < 0:
        raise ValueError(f"max_bytes must be non-negative, got {max_bytes}")

    if not dist_dir.is_dir():
        return [f"Dist directory does not exist: {dist_dir}"], ""

    entries = sorted(dist_dir.iterdir(), key=lambda entry: entry.name)
    wheels = [
        entry for entry in entries if entry.is_file() and entry.name.endswith(".whl")
    ]
    sdists = [
        entry
        for entry in entries
        if entry.is_file() and entry.name.endswith(SDIST_SUFFIXES)
    ]
    unexpected = [
        entry for entry in entries if entry not in wheels and entry not in sdists
    ]

    errors: list[str] = []
    if sdists:
        names = ", ".join(entry.name for entry in sdists)
        errors.append(f"Unexpected sdist artifact(s) in {dist_dir}: {names}")
    if unexpected:
        names = ", ".join(entry.name for entry in unexpected)
        errors.append(f"Unexpected non-wheel entry/entries in {dist_dir}: {names}")
    if len(wheels) != 1:
        names = ", ".join(entry.name for entry in wheels) or "(none)"
        errors.append(
            f"Expected exactly 1 .whl artifact in {dist_dir}, "
            f"found {len(wheels)}: {names}"
        )
        return errors, ""

    wheel = wheels[0]
    size_bytes = wheel.stat().st_size
    if size_bytes == 0:
        errors.append(f"Wheel {wheel.name} is empty (0 bytes)")
    elif size_bytes > max_bytes:
        errors.append(
            f"Wheel {wheel.name} is {_format_mib(size_bytes)} ({size_bytes} bytes), "
            f"exceeding {_format_mib(max_bytes)} ({max_bytes} bytes) limit"
        )

    entry_count = 0
    try:
        with zipfile.ZipFile(wheel) as archive:
            infos = archive.infolist()
            entry_count = len(infos)
            map_entries = [
                info.filename
                for info in infos
                if not info.is_dir() and info.filename.lower().endswith(".map")
            ]
    except (zipfile.BadZipFile, OSError) as exc:
        errors.append(f"Invalid wheel archive {wheel.name}: {exc}")
        return errors, ""

    if map_entries:
        preview = ", ".join(map_entries[:10])
        extra = f" (and {len(map_entries) - 10} more)" if len(map_entries) > 10 else ""
        errors.append(
            f"Wheel {wheel.name} contains {len(map_entries)} *.map file(s): "
            f"{preview}{extra}"
        )

    if errors:
        return errors, ""

    summary = (
        f"Verified PyPI wheel {wheel.name}: {_format_mib(size_bytes)} "
        f"({size_bytes} bytes), {entry_count} zip entries, 0 *.map files"
    )
    return [], summary


def _non_negative_int(value: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            f"must be a non-negative integer, got {value!r}"
        ) from exc
    if parsed < 0:
        raise argparse.ArgumentTypeError(
            f"must be a non-negative integer, got {value!r}"
        )
    return parsed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Verify a built PyPI wheel artifact before publishing."
    )
    parser.add_argument(
        "dist_dir",
        type=Path,
        help="Path to the directory containing the built wheel artifact.",
    )
    parser.add_argument(
        "--max-bytes",
        type=_non_negative_int,
        default=DEFAULT_MAX_BYTES,
        help=f"Maximum allowed wheel size in bytes (default: {DEFAULT_MAX_BYTES}).",
    )
    args = parser.parse_args(argv)

    errors, summary = verify_dist_dir(args.dist_dir, max_bytes=args.max_bytes)
    if errors:
        for error in errors:
            print(f"Error: {error}", file=sys.stderr)
        return 1

    print(summary)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
