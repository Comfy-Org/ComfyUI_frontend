#!/usr/bin/env python3
"""Verify the built PyPI wheel artifact before publishing.

Checks that the target dist directory contains:
- Exactly 1 .whl artifact and no sdist or other non-wheel entries.
- A valid, non-empty zip archive with zero *.map entries.
- Wheel file size at or below the configured byte limit (default: 20 MiB).
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
import zipfile

DEFAULT_MAX_BYTES = 20 * 1024 * 1024
MAX_REPORTED_MAPS = 10


def _format_mib(num_bytes: int) -> str:
    return f"{num_bytes / (1024 * 1024):.2f} MiB"


def _positive_int(value: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            f"must be a positive integer, got {value!r}"
        ) from exc
    if parsed <= 0:
        raise argparse.ArgumentTypeError(f"must be a positive integer, got {value!r}")
    return parsed


def _fail(errors: list[str]) -> int:
    for error in errors:
        print(f"Error: {error}", file=sys.stderr)
    return 1


def _inspect_wheel(wheel: Path, max_bytes: int) -> tuple[list[str], int]:
    errors: list[str] = []
    size_bytes = wheel.stat().st_size
    if size_bytes > max_bytes:
        errors.append(
            f"Wheel {wheel.name} is {_format_mib(size_bytes)} ({size_bytes} bytes), "
            f"exceeding {_format_mib(max_bytes)} ({max_bytes} bytes) limit"
        )

    try:
        with zipfile.ZipFile(wheel) as archive:
            infos = archive.infolist()
    except (zipfile.BadZipFile, OSError) as exc:
        errors.append(f"Invalid wheel archive {wheel.name}: {exc}")
        return errors, 0

    if not infos:
        errors.append(f"Wheel archive {wheel.name} contains 0 entries")

    map_entries = [
        info.filename
        for info in infos
        if not info.is_dir() and info.filename.lower().endswith(".map")
    ]
    if map_entries:
        preview = ", ".join(map_entries[:MAX_REPORTED_MAPS])
        remaining = len(map_entries) - MAX_REPORTED_MAPS
        extra = f" (and {remaining} more)" if remaining > 0 else ""
        errors.append(
            f"Wheel {wheel.name} contains {len(map_entries)} *.map file(s): "
            f"{preview}{extra}"
        )

    return errors, len(infos)


def verify_dist_dir(dist_dir: Path, max_bytes: int = DEFAULT_MAX_BYTES) -> int:
    if not dist_dir.is_dir():
        return _fail([f"Dist directory does not exist: {dist_dir}"])

    wheels: list[Path] = []
    non_wheels: list[Path] = []
    for entry in sorted(dist_dir.iterdir(), key=lambda entry: entry.name):
        if entry.is_file() and entry.name.endswith(".whl"):
            wheels.append(entry)
        else:
            non_wheels.append(entry)

    errors: list[str] = []
    if non_wheels:
        names = ", ".join(entry.name for entry in non_wheels)
        errors.append(f"Unexpected non-wheel artifact(s) in {dist_dir}: {names}")

    if len(wheels) != 1:
        names = ", ".join(entry.name for entry in wheels) or "(none)"
        errors.append(
            f"Expected exactly 1 .whl artifact in {dist_dir}, "
            f"found {len(wheels)}: {names}"
        )
        return _fail(errors)

    wheel = wheels[0]
    wheel_errors, entry_count = _inspect_wheel(wheel, max_bytes)
    errors.extend(wheel_errors)
    if errors:
        return _fail(errors)

    size_bytes = wheel.stat().st_size
    print(
        f"Verified PyPI wheel {wheel.name}: {_format_mib(size_bytes)} "
        f"({size_bytes} bytes), {entry_count} zip entries, 0 *.map files"
    )
    return 0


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
        type=_positive_int,
        default=DEFAULT_MAX_BYTES,
        help=f"Maximum allowed wheel size in bytes (default: {DEFAULT_MAX_BYTES}).",
    )
    args = parser.parse_args(argv)
    return verify_dist_dir(args.dist_dir, max_bytes=args.max_bytes)


if __name__ == "__main__":
    raise SystemExit(main())
