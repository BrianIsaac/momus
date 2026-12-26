"""Lay every spoken sentence where the script has it, whoever says it.

A take is laid from the start of its sentence and never stretched. The made voice's answer is
opened at the breaks of `answer-phrases.txt`, which moves its phrases apart and leaves them as they
were said.
"""

import re
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Final

import numpy as np

from film.listen import Listener, Word, measure_likeness, time_words
from film.script import Script, Sentence
from film.sound import (
    FILM_RATE,
    LEAD,
    TAIL,
    Sound,
    SoundError,
    find_break,
    find_voice,
    keep_voice,
    lay,
    measure_quiet,
    read_sound,
    settle_words,
)
from film.voice import CAMERA_OFF

PHRASES: Final = Path(__file__).with_name("answer-phrases.txt")
LONGEST_BREAK: Final = 1.0
"""The longest silence inside a sentence of the answer, in seconds. The engine takes 1.2 for a
stall."""
NAMES: Final = "momus, AssemblyAI, Convex, Hedra, Firecrawl, Sentry"
"""What the recogniser is told that it may hear."""
LEAST_LIKENESS: Final = 0.6
"""A file in which less of its sentence is heard than this is taken for another sentence's."""
_NUMBERED: Final = re.compile(r"^(\d{1,2})(?!\d)")


class TakeError(ValueError):
    """Some takes cannot be used. The message names each on a line of its own."""


@dataclass(frozen=True)
class Spoken:
    """A sentence as it is said in the video.

    Attributes:
        sentence: The sentence, with its slot.
        sound: The voice, with a little of what is around it.
        at: Where the sound is laid in the video, in seconds.
        words: When each word is said, on the clock of the video.
        heard: The words as the recogniser wrote them.
        length: How long the voice lasts, from its first sound to its last.
    """

    sentence: Sentence
    sound: Sound
    at: float
    words: tuple[tuple[float, float], ...]
    heard: tuple[Word, ...]
    length: float

    @property
    def over(self) -> float:
        """By how much it is longer than its slot, or 0."""
        return max(round(self.length - self.sentence.slot, 3), 0.0)


def lay_take(sentence: Sentence, sound: Sound, listener: Listener) -> Spoken:
    """Lay one take at the start of its sentence.

    Args:
        sentence: The sentence.
        sound: The take, with whatever silence is around the voice.
        listener: Hears it.

    Returns:
        The sentence as it is said.
    """
    heard = listener.hear(sound, NAMES)
    if not heard:
        raise SoundError("no word was heard in it")
    start, end = find_voice(sound, (heard[0].start, heard[-1].end))
    shift = sentence.start - start
    return Spoken(
        sentence=sentence,
        sound=keep_voice(sound, start, end, lead=LEAD, tail=TAIL),
        at=sentence.start - LEAD,
        words=tuple(
            (max(one, start) + shift, min(two, end) + shift)
            for one, two in settle_words(sound, time_words(sentence.text, heard))
        ),
        heard=tuple(heard),
        length=round(end - start, 3),
    )


def lay_voice_over(
    script: Script, takes: Path, listener: Listener, *, camera: bool
) -> list[Spoken]:
    """Lay the made voice's takes of the voice-over.

    Args:
        script: The script.
        takes: The folder `film.voice` filled.
        listener: Hears them.
        camera: Whether the camera is on. If not, the last sentence of beat 5 leaves it out.

    Returns:
        The voice-over.
    """
    laid: list[Spoken] = []
    for sentence in script.voice_over:
        is_changed = sentence.name == script.camera_sentence.name and not camera
        said = replace(sentence, text=script.camera_off) if is_changed else sentence
        name = CAMERA_OFF if is_changed else sentence.name
        laid.append(lay_take(said, read_sound(takes / f"{name}.wav"), listener))
    return laid


def lay_own_voice_over(script: Script, folder: Path, listener: Listener) -> list[Spoken]:
    """Lay the presenter's own voice-over: a file for each sentence, named by its number.

    Args:
        script: The script.
        folder: Holds `01`, `02` and so on to `24`, with anything after the number.
        listener: Hears them.

    Returns:
        The voice-over.

    Raises:
        TakeError: If a file is missing, there twice, longer than its slot or of another sentence.
            It names every one.
    """
    files: dict[int, list[Path]] = {}
    for path in sorted(folder.iterdir()) if folder.is_dir() else []:
        if (number := _NUMBERED.match(path.name)) and path.is_file():
            files.setdefault(int(number[1]), []).append(path)
    laid: list[Spoken] = []
    faults: list[str] = []
    for number, sentence in enumerate(script.voice_over, start=1):
        found = files.get(number, [])
        about = f'sentence {number:02d}, "{sentence.text}"'
        if len(found) != 1:
            what = "there is no file" if not found else "there are two files or more"
            faults.append(f"{what} for {about}")
            continue
        try:
            spoken = lay_take(sentence, read_sound(found[0]), listener)
        except (SoundError, ValueError, RuntimeError) as error:
            faults.append(f"{found[0].name}: {error}, for {about}")
            continue
        if measure_likeness(sentence.text, list(spoken.heard)) < LEAST_LIKENESS:
            said = " ".join(word.text for word in spoken.heard)
            faults.append(f'{found[0].name} is not {about}: "{said}" was heard')
        elif spoken.over > 0:
            faults.append(
                f"{found[0].name} is {spoken.length:.2f} s long, {spoken.over:.2f} s longer than "
                f"the {sentence.slot:.1f} s of {about}. Read it again, a little faster"
            )
        laid.append(spoken)
    if faults:
        raise TakeError("\n".join(faults))
    return laid


def read_phrases(script: Script, path: Path = PHRASES) -> list[list[str]]:
    """Read where the answer may be opened.

    Raises:
        TakeError: If its sentences are not the script's.
    """
    lines = path.read_text(encoding="utf-8").splitlines()
    phrases = [
        [part.strip() for part in line.split("|")]
        for line in lines
        if line.strip() and not line.startswith("#")
    ]
    if [" ".join(parts) for parts in phrases] != [each.text for each in script.answer]:
        msg = f"{path.name} does not hold the answer of the script"
        raise TakeError(msg)
    return phrases


def open_answer(sentence: Sentence, phrases: list[str], take: Spoken, *, stops: bool) -> Spoken:
    """Move the phrases of a sentence apart, so that it takes the time the script gives it.

    Args:
        sentence: The sentence.
        phrases: Its phrases.
        take: The take, laid at the start of the sentence.
        stops: Whether the last word has to end with the slot, because the stop begins there. If
            not, the silence after the sentence is as long as those inside it.

    Returns:
        The sentence, opened.
    """
    begin = sentence.start - take.at
    times = [(one - take.at, two - take.at) for one, two in take.words]
    edges = [begin]
    count = 0
    for phrase in phrases[:-1]:
        count += len(phrase.split())
        edges.append(find_break(take.sound, times[count - 1][1], times[count][0]))
    edges.append(begin + take.length)
    # Where the voice pauses by itself, that much less is put in, so that every break is as long.
    pauses = [measure_quiet(take.sound, edge) for edge in edges[1:-1]]
    places = len(phrases) - 1 if stops else len(phrases)
    whole = min((sentence.slot - take.length + sum(pauses)) / places, LONGEST_BREAK)
    shifts = [0.0]
    for pause in pauses:
        shifts.append(shifts[-1] + max(whole - pause, 0.0))
    track = np.zeros(round((sentence.slot + LEAD + TAIL) * FILM_RATE), np.float32)
    words: list[tuple[float, float]] = []
    first = 0
    for index, phrase in enumerate(phrases):
        start, end = edges[index], edges[index + 1]
        lead = LEAD if index == 0 else 0.0
        tail = TAIL if index == len(phrases) - 1 else 0.0
        piece = keep_voice(take.sound, start, end, lead=lead, tail=tail)
        lay(track, piece, start - lead + shifts[index])
        last = first + len(phrase.split())
        words += [
            (max(one, start) + take.at + shifts[index], min(two, end) + take.at + shifts[index])
            for one, two in times[first:last]
        ]
        first = last
    return replace(
        take,
        sound=Sound(track, FILM_RATE),
        words=tuple(words),
        length=round(take.length + shifts[-1], 3),
    )


def lay_answer(script: Script, takes: Path, listener: Listener) -> list[Spoken]:
    """Lay the made voice's answer, opened to the times of the script.

    Args:
        script: The script.
        takes: The folder `film.voice` filled.
        listener: Hears them.

    Returns:
        The seven sentences. The last word of the sixth ends where the stop begins.
    """
    laid: list[Spoken] = []
    for number, (sentence, phrases) in enumerate(
        zip(script.answer, read_phrases(script), strict=True), start=1
    ):
        take = lay_take(sentence, read_sound(takes / f"{sentence.name}.wav"), listener)
        laid.append(open_answer(sentence, phrases, take, stops=number == len(script.answer) - 1))
    return laid
