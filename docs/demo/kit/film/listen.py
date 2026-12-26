# pyright: reportMissingTypeStubs=false
"""Hear sound back: which words are in it, and when each is said.

faster-whisper's `small.en` runs on this machine's processor and calls nobody. The words heard are
laid against the script's with `difflib`: a word of the script that was heard takes the time it was
heard at, one heard otherwise takes the time of what stands in its place, and one not heard at all
is placed between its neighbours.
"""

import difflib
import hashlib
import json
import re
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Final

import numpy as np

from film.sound import Sound, resample

MODEL: Final = "small.en"
RATE: Final = 16_000
"""The recogniser's own rate."""
_TOKEN: Final = re.compile(r"[a-z0-9']+")
_NUMBERS: Final = {
    "2": "two",
    "9": "nine",
    "10": "ten",
    "11": "eleven",
    "12": "twelve",
    "400": "four hundred",
}
"""How the recogniser writes numbers that the script has in words."""


class ListenError(RuntimeError):
    """Nothing of the script was heard; the message says where."""


@dataclass(frozen=True)
class Word:
    """One word as it was heard.

    Attributes:
        text: The word.
        start: When it begins, in seconds.
        end: When it ends.
    """

    text: str
    start: float
    end: float


def split_tokens(text: str) -> list[str]:
    """Reduce words to what is compared: lower case, a hyphen as a space, no marks.

    Args:
        text: One word or several.

    Returns:
        The tokens, in order.
    """
    plain = text.lower().replace("-", " ").replace("\N{RIGHT SINGLE QUOTATION MARK}", "'")
    found: list[str] = _TOKEN.findall(plain)
    return [part for token in found for part in _NUMBERS.get(token, token).split()]


def _spread(start: float, end: float, count: int) -> list[tuple[float, float]]:
    """Share a stretch of time equally between some tokens."""
    step = (end - start) / count
    return [(start + index * step, start + (index + 1) * step) for index in range(count)]


def _fill(times: list[tuple[float, float] | None]) -> list[tuple[float, float]]:
    """Place every token that has no time between the nearest that have one."""
    if all(time is None for time in times):
        raise ListenError("not one word of the script was heard")
    filled = list(times)
    index = 0
    while index < len(filled):
        if filled[index] is not None:
            index += 1
            continue
        stop = index
        while stop < len(filled) and filled[stop] is None:
            stop += 1
        before = filled[index - 1] if index > 0 else None
        after = filled[stop] if stop < len(filled) else None
        start = before[1] if before else (after[0] if after else 0.0)
        filled[index:stop] = _spread(start, after[0] if after else start, stop - index)
        index = stop
    return [time for time in filled if time is not None]


def time_words(text: str, heard: list[Word]) -> list[tuple[float, float]]:
    """Time each word of the script from the words heard.

    Args:
        text: The script's words.
        heard: The words heard, in order.

    Returns:
        When each word of the text, as `str.split` parts it, begins and ends.

    Raises:
        ListenError: If no word of it was heard.
    """
    tokens: list[str] = []
    owners: list[int] = []
    for number, word in enumerate(text.split()):
        for token in split_tokens(word) or [word.lower()]:
            tokens.append(token)
            owners.append(number)
    heard_tokens: list[str] = []
    heard_times: list[tuple[float, float]] = []
    for word in heard:
        pieces = split_tokens(word.text)
        heard_tokens.extend(pieces)
        heard_times.extend(_spread(word.start, word.end, len(pieces)) if pieces else [])
    times: list[tuple[float, float] | None] = [None] * len(tokens)
    matcher = difflib.SequenceMatcher(None, tokens, heard_tokens, autojunk=False)
    for tag, one, two, other, other_end in matcher.get_opcodes():
        if tag == "equal" or (tag == "replace" and two - one == other_end - other):
            times[one:two] = heard_times[other:other_end]
        elif tag == "replace":
            times[one:two] = _spread(
                heard_times[other][0], heard_times[other_end - 1][1], two - one
            )
    words: list[tuple[float, float]] = []
    for (start, end), number in zip(_fill(times), owners, strict=True):
        if number == len(words):
            words.append((start, end))
        else:
            words[number] = (min(words[number][0], start), max(words[number][1], end))
    return words


def compare(text: str, heard: list[Word]) -> list[str]:
    """Say where the words heard are not the script's.

    Args:
        text: The script's words.
        heard: The words heard.

    Returns:
        A line for each stretch that differs, and nothing when every word is the same.
    """
    given = split_tokens(text)
    got = [token for word in heard for token in split_tokens(word.text)]
    matcher = difflib.SequenceMatcher(None, given, got, autojunk=False)
    return [
        f'script "{" ".join(given[one:two])}", heard "{" ".join(got[other:other_end])}"'
        for tag, one, two, other, other_end in matcher.get_opcodes()
        if tag != "equal"
    ]


def measure_likeness(text: str, heard: list[Word]) -> float:
    """Say how much of the script was heard, from 0 to 1."""
    got = [token for word in heard for token in split_tokens(word.text)]
    return difflib.SequenceMatcher(None, split_tokens(text), got, autojunk=False).ratio()


class Listener:
    """Hears sounds, and remembers what it has heard."""

    def __init__(self, model_dir: Path, memory: Path) -> None:
        """Say where things are. The model is loaded when a sound is new.

        Args:
            model_dir: Where the recogniser's weights are, or are fetched to.
            memory: The folder in which what was heard is kept, by a mark of the sound.
        """
        self._model_dir = model_dir
        self._memory = memory
        self._model = None
        memory.mkdir(parents=True, exist_ok=True)

    def hear(self, sound: Sound, hint: str | None = None) -> list[Word]:
        """Hear a sound.

        Args:
            sound: The sound.
            hint: Names it may hold, which the recogniser could not know how to spell.

        Returns:
            The words in it.
        """
        samples = resample(sound, RATE).samples
        mark = hashlib.sha256(samples.tobytes() + (hint or "").encode()).hexdigest()[:20]
        kept = self._memory / f"{mark}.json"
        if kept.is_file():
            return [Word(**word) for word in json.loads(kept.read_text(encoding="utf-8"))]
        words = self._transcribe(samples, hint)
        kept.write_text(json.dumps([asdict(word) for word in words]), encoding="utf-8")
        return words

    def _transcribe(self, samples: np.ndarray, hint: str | None) -> list[Word]:
        """Have the recogniser hear some samples."""
        from faster_whisper import WhisperModel  # noqa: PLC0415 - heavy, and not always needed

        if self._model is None:
            self._model = WhisperModel(
                MODEL, device="cpu", compute_type="int8", download_root=str(self._model_dir)
            )
        segments, _ = self._model.transcribe(  # pyright: ignore[reportUnknownMemberType]
            samples, language="en", word_timestamps=True, hotwords=hint
        )
        return [
            Word(word.word.strip(), round(float(word.start), 3), round(float(word.end), 3))
            for segment in segments
            for word in segment.words or []
        ]
