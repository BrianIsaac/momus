"""Take the presenter's own recording of the mock interview, and find the answer in it."""

import json
import subprocess
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Final

from film.cuts import CutError, read_marks
from film.listen import Listener, measure_likeness, time_words
from film.script import Script
from film.sound import FILM_RATE, Sound, read_sound, settle_words
from film.takes import LEAST_LIKENESS, NAMES, Spoken, TakeError

MARKS: Final = ("post", "notes", "questions", "answer", "review")
"""What has to be marked, in the order it happens."""
ANSWER_FROM: Final = 58.0
"""When the answer is started in the video."""
SHORTEST_STOP: Final = 1.2
"""A silence has to be as long for the engine to take it for a stall, in seconds."""


@dataclass(frozen=True)
class Interview:
    """A recording of the mock interview.

    Attributes:
        path: The film.
        marks: When what happened in it.
        sound: Its sound from seven seconds before the answer to the end of beat 4, laid on the
            clock of the video.
        sound_from: Where in the video that sound begins, in seconds.
        answer: The sentences of the answer, as they are said.
    """

    path: Path
    marks: dict[str, float]
    sound: Sound
    sound_from: float
    answer: tuple[Spoken, ...]


def measure_length(path: Path) -> float:
    """Measure how long a film is, in seconds.

    Raises:
        CutError: If it is no film.
    """
    command = ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json"]
    done = subprocess.run([*command, str(path)], check=False, capture_output=True, text=True)
    try:
        return float(json.loads(done.stdout)["format"]["duration"])
    except (KeyError, ValueError):
        msg = f"{path.name} is not a film that can be read"
        raise CutError(msg) from None


def read_interview(script: Script, path: Path, marks_path: Path, listener: Listener) -> Interview:
    """Read the recording, and time its answer from what is heard in it.

    Args:
        script: The script.
        path: The recording, with its sound.
        marks_path: Its marks: `post`, `notes`, `questions`, `answer` and `review`.
        listener: Hears it.

    Returns:
        The interview.

    Raises:
        CutError: If a mark is missing or out of order, or the recording ends too soon.
        TakeError: If the answer is not heard, runs past its beat or has no stop in it.
    """
    marks = read_marks(marks_path)
    if missing := [name for name in MARKS if name not in marks]:
        msg = f"{marks_path.name} has no mark for {', '.join(missing)}"
        raise CutError(msg)
    if sorted(MARKS, key=lambda name: marks[name]) != list(MARKS):
        msg = f"the marks of {marks_path.name} are not in the order {', '.join(MARKS)}"
        raise CutError(msg)
    beats = {beat.number: beat for beat in script.beats}
    ends = beats[4].end
    review = beats[5].end - beats[5].start
    if measure_length(path) < marks["review"] + review:
        msg = f"{path.name} ends less than {review:g} s after the mark review"
        raise CutError(msg)
    if marks["review"] - marks["answer"] < ends - ANSWER_FROM:
        msg = f"the review comes less than {ends - ANSWER_FROM:g} s after the mark answer"
        raise CutError(msg)

    whole = read_sound(path)
    begins = marks["answer"] - ANSWER_FROM
    answer = _hear_answer(script, whole.cut(marks["answer"], begins + ends), listener)
    stop, goes_on = answer[-2].words[-1][1], answer[-1].words[0][0]
    if goes_on - stop < SHORTEST_STOP:
        msg = f"the stop before the last sentence is {goes_on - stop:.1f} s, too short for a nudge"
        raise TakeError(msg)
    sound_from = ANSWER_FROM - 7
    return Interview(
        path=path,
        marks=marks,
        sound=whole.cut(begins + sound_from, begins + ends),
        sound_from=sound_from,
        answer=tuple(answer),
    )


def _hear_answer(script: Script, sound: Sound, listener: Listener) -> list[Spoken]:
    """Hear the answer in a sound that begins as the answer is started."""
    text = " ".join(each.text for each in script.answer)
    heard = listener.hear(sound, NAMES)
    if not heard or measure_likeness(text, heard) < LEAST_LIKENESS:
        raise TakeError("the answer of the script is not heard after the mark answer")
    settled = settle_words(sound, time_words(text, heard))
    times = [(one + ANSWER_FROM, two + ANSWER_FROM) for one, two in settled]
    if times[-1][1] > sound.length + ANSWER_FROM - 0.1 or times[-1][0] >= times[-1][1]:
        raise TakeError("the answer runs past the end of beat 4")
    silent = Sound(sound.samples[:0], FILM_RATE)
    answer: list[Spoken] = []
    first = 0
    for sentence in script.answer:
        last = first + sentence.words
        words = tuple(times[first:last])
        said = replace(sentence, start=words[0][0], end=words[-1][1])
        length = round(words[-1][1] - words[0][0], 3)
        # Its sound is in the recording, so it has none of its own.
        answer.append(Spoken(said, silent, words[0][0], words, tuple(heard), length))
        first = last
    return answer
