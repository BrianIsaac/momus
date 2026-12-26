"""Read the cut list, and the marks of a recording."""

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Final

from film.script import Script, write_time

CUTS: Final = Path(__file__).with_name("cuts.tsv")
_TIME: Final = re.compile(r"^(?:(\d+):)?(\d+(?:\.\d+)?)$")
_PLACE: Final = re.compile(r"^([a-z-]*[a-z])(?:([+-])(\d+(?:\.\d+)?))?$")


class CutError(ValueError):
    """The cut list or the marks cannot be used; the message says why."""


@dataclass(frozen=True)
class Cut:
    """A stretch of the picture.

    Attributes:
        start: When it begins in the video, in seconds.
        end: When it ends.
        source: The name of the recording.
        mark: The mark in the recording that it counts from.
        shift: How long after the mark it begins.
        stands_for: What the picture stands in for, or nothing.
    """

    start: float
    end: float
    source: str
    mark: str
    shift: float
    stands_for: str


def parse_time(text: str) -> float:
    """Read a time written as seconds or as minutes and seconds.

    Raises:
        CutError: If it is neither.
    """
    found = _TIME.match(text.strip())
    if not found:
        msg = f'"{text}" is not a time such as 1:41.1'
        raise CutError(msg)
    return int(found[1] or 0) * 60 + float(found[2])


def read_cuts(script: Script, path: Path = CUTS) -> list[Cut]:
    """Read the cut list.

    Args:
        script: The script, whose length the list has to fill.
        path: The list.

    Returns:
        The stretches, in order and without a hole between them.

    Raises:
        CutError: If a row cannot be read, or the rows do not run from the start to the end.
    """
    cuts: list[Cut] = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        fields = [field.strip() for field in line.split("\t")]
        place = _PLACE.match(fields[3]) if len(fields) >= 4 else None
        if not place:
            msg = f'a row is "from, to, recording, mark, stand-in", parted by tabs: {line!r}'
            raise CutError(msg)
        shift = float(place[3] or 0) * (-1 if place[2] == "-" else 1)
        start, end = parse_time(fields[0]), parse_time(fields[1])
        stands_for = fields[4] if len(fields) > 4 else ""
        cuts.append(Cut(start, end, fields[2], place[1], shift, stands_for))
    at = 0.0
    for cut in cuts:
        if cut.start != at or cut.end <= cut.start:
            msg = f"the row from {write_time(cut.start)} does not follow the one before it"
            raise CutError(msg)
        at = cut.end
    if at != script.length:
        msg = f"the cut list ends at {write_time(at)}, the script at {write_time(script.length)}"
        raise CutError(msg)
    return cuts


def write_marks(path: Path, marks: dict[str, float]) -> None:
    """Write when what happened in a recording, a line for each."""
    lines = [f"{name} {at:.3f}" for name, at in sorted(marks.items(), key=lambda mark: mark[1])]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def read_marks(path: Path) -> dict[str, float]:
    """Read the marks of a recording: lines such as `answer 3:12.4`.

    Args:
        path: The file.

    Returns:
        When each thing happened, in seconds from the start of the recording.

    Raises:
        CutError: If the file is not there or a line is not a mark.
    """
    if not path.is_file():
        msg = f"there is no file of marks {path.name}"
        raise CutError(msg)
    marks: dict[str, float] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        words = line.partition("#")[0].split()
        if not words:
            continue
        if len(words) != 2:
            msg = f'{path.name}: "{line}" is not a mark such as "answer 3:12.4"'
            raise CutError(msg)
        name, text = words
        # The recorder's own marks can lie before the film began.
        marks[name] = -parse_time(text[1:]) if text.startswith("-") else parse_time(text)
    return marks
