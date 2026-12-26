"""Read the script of the video: its beats, its sentences with their times, and its captions.

    uv run python -m film.script --check    see that its counts and times add up

`docs/demo/script.md` is the only place where a word or a time of the video stands. Everything else
of the kit asks this module.
"""

import argparse
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Final

SCRIPT: Final = Path(__file__).resolve().parents[2] / "script.md"
"""The script, beside the kit."""
MOST_SECONDS: Final = 177.0
"""The longest the video may be: 2 minutes 57 seconds."""
VOICE_OVER: Final = "Voice-over"
ANSWER: Final = "The answer"

_TIME: Final = r"\d+:\d\d(?:\.\d)?"
_BEAT_ROW: Final = re.compile(rf"^\| (\d) \| ({_TIME}) \| ({_TIME}) \| [^|]+ \| (\d+) \|")
_BEAT_HEAD: Final = re.compile(rf"^### Beat (\d), ({_TIME}) to ({_TIME}): (.+)$")
_SENTENCE_ROW: Final = re.compile(
    rf"^\| ({_TIME}) \| ({_TIME}) \| ({VOICE_OVER}|{ANSWER}) \| (.+?) \|$"
)
_CAPTION: Final = re.compile(rf"^\*\*Caption(?:, (to|from) ({_TIME}))?:\*\* (.+)$")
_CAMERA_OFF: Final = re.compile(r'The last sentence of beat 5 becomes "([^"]+)"')
_MADE_VOICE: Final = re.compile(r'\*\*The captions of beats 1 and 4\*\* end "([^"]+)"')
_COUNT: Final = re.compile(r"\*\*Spoken:\*\* (\d+) words")


class ScriptError(ValueError):
    """The script cannot be read as one; the message says where."""


@dataclass(frozen=True)
class Sentence:
    """One sentence of the script.

    Attributes:
        name: What its take is called: `voice-01` to `voice-24`, `answer-1` to `answer-7`, and
            `again-1` and `again-2` for the words of the answer that beat 1 plays first.
        beat: The beat it is in.
        start: When it begins in the video, in seconds.
        end: When its slot ends.
        text: Its words.
    """

    name: str
    beat: int
    start: float
    end: float
    text: str

    @property
    def slot(self) -> float:
        """How long there is to say it, in seconds."""
        return round(self.end - self.start, 3)

    @property
    def words(self) -> int:
        """How many words it has."""
        return count_words(self.text)

    @property
    def pace(self) -> float:
        """The words a minute at which it fills its slot."""
        return self.words / self.slot * 60


@dataclass(frozen=True)
class Caption:
    """A fixed line below the picture.

    Attributes:
        beat: The beat it belongs to.
        start: When it appears, in seconds.
        end: When it goes.
        text: Its words.
    """

    beat: int
    start: float
    end: float
    text: str


@dataclass(frozen=True)
class Beat:
    """A beat of the video.

    Attributes:
        number: Its number.
        start: When it begins, in seconds.
        end: When it ends.
        title: What it is about.
        words: How many words the table of beats says it has.
    """

    number: int
    start: float
    end: float
    title: str
    words: int


@dataclass(frozen=True)
class Script:
    """The script.

    Attributes:
        beats: The beats, in order.
        sentences: Every spoken sentence, in order.
        captions: Every fixed line, in order.
        camera_off: What the last sentence of beat 5 becomes when no camera was on.
        made_voice: How the captions of beats 1 and 4 end when a made voice gives the answer.
        spoken: How many words it says that it has.
    """

    beats: tuple[Beat, ...]
    sentences: tuple[Sentence, ...]
    captions: tuple[Caption, ...]
    camera_off: str
    made_voice: str
    spoken: int

    @property
    def length(self) -> float:
        """How long the video is, in seconds."""
        return self.beats[-1].end

    @property
    def voice_over(self) -> tuple[Sentence, ...]:
        """The sentences of the voice-over."""
        return tuple(each for each in self.sentences if each.name.startswith("voice-"))

    @property
    def answer(self) -> tuple[Sentence, ...]:
        """The sentences of the answer in beat 4."""
        return tuple(each for each in self.sentences if each.name.startswith("answer-"))

    @property
    def camera_sentence(self) -> Sentence:
        """The last sentence of beat 5, which speaks of the camera."""
        return [each for each in self.voice_over if each.beat == 5][-1]


def count_words(text: str) -> int:
    """Count words as the script does: what stands between spaces."""
    return len(text.split())


def read_time(text: str) -> float:
    """Read a time such as `1:41.1`.

    Args:
        text: Minutes and seconds.

    Returns:
        The seconds.
    """
    minutes, seconds = text.split(":")
    return round(int(minutes) * 60 + float(seconds), 3)


def write_time(seconds: float) -> str:
    """Write a time as the script does, such as `1:41.1`."""
    tenths = round(seconds * 10)
    return f"{tenths // 600}:{tenths % 600 // 10:02d}.{tenths % 10}"


def _find(pattern: re.Pattern[str], text: str, what: str) -> str:
    """Find something the script has to say once.

    Raises:
        ScriptError: If it does not.
    """
    found = pattern.findall(text)
    if len(found) != 1:
        msg = f"the script says {what} {len(found)} times, not once"
        raise ScriptError(msg)
    return found[0]


def _join_captions(lines: list[str]) -> list[str]:
    """Join a caption that runs over more than one line of the file."""
    joined: list[str] = []
    for line in lines:
        if joined and joined[-1].startswith("**Caption") and line and not line.startswith("*"):
            joined[-1] = f"{joined[-1]} {line}"
        else:
            joined.append(line)
    return joined


def _read_caption(line: str, beat: tuple[int, float, float]) -> Caption | None:
    """Read a caption of a beat, or give None for any other line."""
    found = _CAPTION.match(line)
    if not found:
        return None
    number, start, end = beat
    side, time, text = found.groups()
    if side == "to":
        end = read_time(time)
    elif side == "from":
        start = read_time(time)
    return Caption(number, start, end, text)


def read_script(path: Path = SCRIPT) -> Script:
    """Read the script.

    Args:
        path: The file.

    Returns:
        The script.

    Raises:
        ScriptError: If a part that the kit needs is not there.
    """
    text = path.read_text(encoding="utf-8")
    flat = " ".join(text.split())
    words: dict[int, int] = {}
    beats: list[Beat] = []
    sentences: list[Sentence] = []
    captions: list[Caption] = []
    counts = {"voice": 0, "answer": 0, "again": 0}
    for line in _join_captions(text.splitlines()):
        if row := _BEAT_ROW.match(line):
            words[int(row[1])] = int(row[4])
        elif head := _BEAT_HEAD.match(line):
            number = int(head[1])
            if number not in words:
                msg = f"beat {number} is not in the table of beats"
                raise ScriptError(msg)
            beats.append(
                Beat(number, read_time(head[2]), read_time(head[3]), head[4], words[number])
            )
        elif beats and (said := _SENTENCE_ROW.match(line)):
            beat = beats[-1].number
            kind = "voice" if said[3] == VOICE_OVER else ("again" if beat == 1 else "answer")
            counts[kind] += 1
            name = f"voice-{counts[kind]:02d}" if kind == "voice" else f"{kind}-{counts[kind]}"
            sentences.append(
                Sentence(name, beat, read_time(said[1]), read_time(said[2]), said[4].strip())
            )
        elif beats:
            beat = beats[-1]
            if caption := _read_caption(line, (beat.number, beat.start, beat.end)):
                captions.append(caption)
    if not beats:
        raise ScriptError("the script has no beats")
    return Script(
        beats=tuple(beats),
        sentences=tuple(sentences),
        captions=tuple(captions),
        camera_off=_find(_CAMERA_OFF, flat, "what the last sentence of beat 5 becomes"),
        made_voice=_find(_MADE_VOICE, flat, "how the captions of beats 1 and 4 end"),
        spoken=int(_find(_COUNT, flat, "how many words are spoken")),
    )


def find_problems(script: Script) -> list[str]:
    """Find what does not add up.

    Args:
        script: The script.

    Returns:
        A sentence for each fault, and nothing when there is none.
    """
    problems: list[str] = []
    at = 0.0
    for beat in script.beats:
        if beat.start != at:
            problems.append(f"beat {beat.number} does not begin where the one before it ends")
        at = beat.end
        inside = [each for each in script.sentences if each.beat == beat.number]
        said = sum(each.words for each in inside)
        if said != beat.words:
            problems.append(f"beat {beat.number} has {said} words, and its row says {beat.words}")
        problems += [
            f"{each.name} leaves beat {beat.number}"
            for each in inside
            if each.start < beat.start or each.end > beat.end
        ]
        if not any(caption.beat == beat.number for caption in script.captions):
            problems.append(f"beat {beat.number} has no caption")
    for before, after in zip(script.sentences, script.sentences[1:], strict=False):
        if after.start < before.end:
            problems.append(f"{after.name} begins before {before.name} ends")
    total = sum(each.words for each in script.sentences)
    if total != script.spoken:
        problems.append(f"{total} words are spoken, and the script says {script.spoken}")
    if script.length > MOST_SECONDS:
        problems.append(f"the script runs to {script.length:g} s, past {MOST_SECONDS:g} s")
    whole = " ".join(each.text for each in script.answer)
    problems += [
        f'{each.name} is not in the answer: "{each.text}"'
        for each in script.sentences
        if each.name.startswith("again-") and each.text not in whole
    ]
    return problems


def main(arguments: list[str] | None = None) -> int:
    """Check the script, and say what it holds.

    Args:
        arguments: The command line; the process's own by default.

    Returns:
        0 when it adds up, and 1 with a sentence for each fault.
    """
    parser = argparse.ArgumentParser(description="Check the counts and times of the script.")
    parser.add_argument("--script", type=Path, default=SCRIPT, help="the script")
    parser.add_argument("--check", action="store_true", help="check it, which is all this does")
    options = parser.parse_args(arguments)
    try:
        script = read_script(options.script)
    except (OSError, ScriptError) as error:
        print(f"script: {error}", file=sys.stderr)
        return 1
    problems = find_problems(script)
    for problem in problems:
        print(f"script: {problem}", file=sys.stderr)
    print(
        f"{len(script.beats)} beats, {len(script.voice_over)} sentences of voice-over, "
        f"{len(script.answer)} of the answer, {len(script.captions)} captions, "
        f"{script.spoken} words, {write_time(script.length)}"
    )
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
