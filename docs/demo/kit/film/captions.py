"""Time the spoken words on the screen from when they are heard, and write them as an .srt file."""

from dataclasses import dataclass
from typing import Final

from film.layout import WORDS_SIZE, fits
from film.takes import Spoken

LEAD: Final = 0.12
"""How long before its first word a line appears, in seconds."""
TAIL: Final = 0.25
"""How long after its last word it stays."""
JOIN_BELOW: Final = 0.5
"""A gap between two lines that is shorter than this is closed, so that nothing blinks."""


@dataclass(frozen=True)
class Cue:
    """One line of spoken words.

    Attributes:
        start: When it appears, in seconds.
        end: When it goes.
        text: Its words.
    """

    start: float
    end: float
    text: str


def split_line(text: str) -> list[str]:
    """Part a sentence that is too long for one line, after a comma near its middle if it has one.

    Args:
        text: The sentence.

    Returns:
        Its lines.
    """
    if fits(text, WORDS_SIZE):
        return [text]
    words = text.split()
    middle = len(text) / 2

    def rate(count: int) -> float:
        """Rate a break after some words: lower is better."""
        after = len(" ".join(words[:count]))
        return abs(after - middle) - (len(text) / 5 if words[count - 1].endswith(",") else 0)

    best = min(range(1, len(words)), key=rate)
    return [*split_line(" ".join(words[:best])), *split_line(" ".join(words[best:]))]


def time_cues(spoken: list[Spoken], length: float) -> list[Cue]:
    """Time the lines of every sentence.

    Args:
        spoken: The sentences, in order, with when each word is said.
        length: The length of the video, in seconds.

    Returns:
        The lines. None stands over the next.
    """
    cues: list[Cue] = []
    for each in spoken:
        first = 0
        for line in split_line(each.sentence.text):
            last = first + len(line.split())
            start, end = each.words[first][0] - LEAD, each.words[last - 1][1] + TAIL
            cues.append(Cue(max(start, 0.0), min(end, length), line))
            first = last
    timed: list[Cue] = []
    for cue, after in zip(cues, [*cues[1:], None], strict=True):
        end = cue.end
        if after and (end > after.start or after.start - end < JOIN_BELOW):
            end = after.start
        timed.append(Cue(cue.start, end, cue.text))
    return timed


def _stamp(seconds: float) -> str:
    """Write a time as an .srt file does."""
    whole, thousandths = divmod(round(seconds * 1000), 1000)
    return f"{whole // 3600:02d}:{whole // 60 % 60:02d}:{whole % 60:02d},{thousandths:03d}"


def write_srt(cues: list[Cue]) -> str:
    """Write the lines as an .srt file, for the subtitles of the video."""
    return "\n".join(
        f"{number}\n{_stamp(cue.start)} --> {_stamp(cue.end)}\n{cue.text}\n"
        for number, cue in enumerate(cues, start=1)
    )
