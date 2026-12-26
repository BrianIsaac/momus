"""Cut the video.

    uv run python -m film.cut --work DIR --out DIR --models DIR
        [--voice-over DIR] [--interview FILE --marks FILE] [--final]

Without the last options it is the mock cut: one made voice reads everything, and the screens are
those of `film.record`. `--voice-over` puts the presenter's own reading in the place of the made
one, a file for each sentence. `--interview` puts the presenter's own recording of the mock
interview into beats 1, 3, 4 and 5, with its sound.

Whatever stands in for something else is named in the head band for as long as it shows, and a band
across the foot says DRAFT. `--final` leaves that band out, and is refused while anything stands
in.
"""

import argparse
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Final

import numpy as np

from film.captions import Cue, time_cues, write_srt
from film.cuts import CUTS, Cut, CutError, read_cuts, read_marks
from film.frames import grab_frames, make_sheet
from film.interview import ANSWER_FROM, Interview, measure_length, read_interview
from film.layout import (
    CAPTION,
    CAPTION_SIZE,
    DRAFT,
    FPS,
    FRAME,
    GROUND,
    HEAD,
    HEAD_SIZE,
    STAGE,
    STAGE_FOOT,
    WORDS,
    Line,
    fits,
    write_subtitles,
)
from film.listen import Listener, compare
from film.script import (
    MOST_SECONDS,
    SCRIPT,
    Script,
    ScriptError,
    find_problems,
    read_script,
    write_time,
)
from film.sound import FILM_RATE, Sound, SoundError, lay, measure_levels, read_sound, write_sound
from film.takes import NAMES, Spoken, TakeError, lay_answer, lay_own_voice_over, lay_voice_over

SOUND_FROM: Final = 3.5
"""The sound of the interview is off in beat 1 until then, in seconds."""
STOP_IN_BEAT_1: Final = 7.0
"""When the stop begins in beat 1."""
LEVEL: Final = 0.09
"""How loud every voice is made, as a root mean square of what is not silence."""
MADE: Final = "The answer is made up."
DRAFT_TEXT: Final = "DRAFT - a mock cut to watch, not the video - DRAFT"


@dataclass(frozen=True)
class Voices:
    """Everything that is said.

    Attributes:
        voice_over: The voice-over.
        answer: The answer in beat 4.
        again: The end of the answer, as beat 1 plays it.
        track: All of it as one sound, as long as the video.
    """

    voice_over: list[Spoken]
    answer: list[Spoken]
    again: list[Spoken]
    track: Sound

    @property
    def in_order(self) -> list[Spoken]:
        """Every sentence, in the order it is said."""
        return sorted((*self.voice_over, *self.answer, *self.again), key=lambda one: one.words[0])


def level(sound: Sound) -> Sound:
    """Bring a voice to the loudness of the others."""
    levels = measure_levels(sound)
    loud = levels[levels > max(0.01, 0.1 * float(levels.max(initial=0)))]
    if len(loud) == 0:
        return sound
    gain = LEVEL / float(np.sqrt(np.mean(loud**2)))
    most = float(np.abs(sound.samples).max())
    return Sound(sound.samples * min(gain, 0.95 / most), sound.rate)


def repeat_end(script: Script, answer: list[Spoken]) -> tuple[list[Spoken], float]:
    """Play the end of the answer again as beat 1, whose stop begins at a fixed time.

    Args:
        script: The script.
        answer: The answer in beat 4.

    Returns:
        The sentences of beat 1, and how much later the same words come in beat 4.
    """
    later = answer[-2].words[-1][1] - STOP_IN_BEAT_1
    again: list[Spoken] = []
    for sentence, source in zip(
        (each for each in script.sentences if each.name.startswith("again-")),
        answer[-2:],
        strict=True,
    ):
        words = tuple((one - later, two - later) for one, two in source.words[-sentence.words :])
        again.append(replace(source, sentence=sentence, at=source.at - later, words=words))
    return again, later


def mix(
    script: Script, voice_over: list[Spoken], answer: list[Spoken], own: Interview | None
) -> Voices:
    """Lay every voice on one track.

    Args:
        script: The script.
        voice_over: The voice-over.
        answer: The answer.
        own: The presenter's recording, whose sound is taken in place of the takes of the answer.

    Returns:
        The voices.
    """
    size = round(script.length * FILM_RATE)
    interview = np.zeros(size, np.float32)
    if own:
        lay(interview, level(own.sound), own.sound_from)
    else:
        for each in answer:
            lay(interview, level(each.sound), each.at)
    again, later = repeat_end(script, answer)
    ends = script.beats[0].end
    track = interview.copy()
    # It comes on between two words, so that nothing is heard of the one before the script's first.
    before = answer[-2].words[-again[0].sentence.words - 1][1] - later
    comes_on = max(SOUND_FROM, (before + again[0].words[0][0]) / 2)
    lay(track, Sound(interview, FILM_RATE).cut(later + comes_on, later + ends), comes_on)
    for each in voice_over:
        lay(track, level(each.sound), each.at)
    return Voices(voice_over, answer, again, Sound(track, FILM_RATE))


def list_stand_ins(
    script: Script, cuts: list[Cut], *, own_voice: bool, own_interview: bool
) -> list[Line]:
    """List what the head band says, and when. The sound has its first line, the picture its second.

    Args:
        script: The script.
        cuts: The cut list.
        own_voice: Whether the presenter reads the voice-over.
        own_interview: Whether the interview is the presenter's.

    Returns:
        The lines of the band.
    """
    beats = {beat.number: beat for beat in script.beats}
    asked = max(each.end for each in script.voice_over if each.beat == 3)
    voice = "a made voice, for the presenter's own"
    silence = "a silence, for the app's own voice, which reads this question aloud"
    sounds: list[tuple[float, float, str]] = []
    if not own_voice and not own_interview:
        sounds = [
            (0, asked, voice),
            (asked, ANSWER_FROM, silence),
            (ANSWER_FROM, script.length, voice),
        ]
    elif not own_voice:
        sounds = [(0, SOUND_FROM, voice), (beats[2].start, asked, voice)]
        sounds.append((beats[5].start, script.length, voice))
    elif not own_interview:
        sounds = [(SOUND_FROM, beats[1].end, voice), (asked, ANSWER_FROM, silence)]
        sounds.append((ANSWER_FROM, beats[4].end, voice))
        camera = script.camera_sentence
        no_figure = "an interview without a camera, so its review has no figure for the camera"
        sounds.append((camera.start, camera.end, no_figure))
    pictures = [
        (cut.start, cut.end, cut.stands_for)
        for cut in cuts
        if cut.stands_for and not (own_interview and cut.source == "interview")
    ]
    row = HEAD // 4
    lines = [("Head", start, end, row, f"STAND-IN: {text}") for start, end, text in sounds]
    return lines + [
        ("Head", start, end, 3 * row, f"STAND-IN for {text}") for start, end, text in pictures
    ]


def list_captions(script: Script, *, own_interview: bool) -> list[Line]:
    """List the script's fixed lines, and when each shows.

    With a made voice, beats 1 and 4 say so, as the script has it. The line of beat 5 says that
    momus wrote the review, which is not so of a mock cut, so there it is quoted as the video's.
    """
    lines: list[Line] = []
    for caption in script.captions:
        text = caption.text
        if not own_interview and caption.beat in {1, 4}:
            text = text.replace(MADE, script.made_voice)
        elif not own_interview and caption.beat == 5:
            text = f"In the video this line says: “{text}”"
        lines.append(
            ("Caption", caption.start, caption.end, STAGE_FOOT + WORDS + CAPTION // 2, text)
        )
    return lines


def find_sources(
    cuts: list[Cut], screens: Path, own: Interview | None, stop: float
) -> dict[str, tuple[Path, dict[str, float]]]:
    """Find every recording of the cut list with its marks, and see that it is long enough.

    Args:
        cuts: The cut list.
        screens: The folder `film.record` filled.
        own: The presenter's recording, which takes the place of the one of the interview.
        stop: When the stop begins in the video. It gives the interview its mark `stop`.

    Returns:
        Each recording and its marks, by its name.

    Raises:
        CutError: If one is missing, or ends before its row does.
    """
    sources: dict[str, tuple[Path, dict[str, float]]] = {}
    for name in {cut.source for cut in cuts}:
        if own and name == "interview":
            sources[name] = (own.path, own.marks)
        else:
            path = screens / f"{name}.mp4"
            sources[name] = (path, read_marks(path.with_suffix(".marks")))
        marks = sources[name][1]
        if "answer" in marks:
            marks["stop"] = marks["answer"] + stop - ANSWER_FROM
    for cut in cuts:
        path, marks = sources[cut.source]
        if cut.mark not in marks:
            msg = f"{path.name} has no mark {cut.mark}"
            raise CutError(msg)
        begins = marks[cut.mark] + cut.shift
        if begins < 0 or measure_length(path) < begins + cut.end - cut.start - 0.05:
            msg = f"{path.name} does not reach from {begins:.1f} s for {cut.end - cut.start:g} s"
            raise CutError(msg)
    return sources


def cut_picture(
    cuts: list[Cut], sources: dict[str, tuple[Path, dict[str, float]]], work: Path
) -> Path:
    """Cut the picture, each stretch to its frame, and give it the ground of the bands.

    Returns:
        A list of the pieces, for ffmpeg.
    """
    work.mkdir(parents=True, exist_ok=True)
    width, height = STAGE
    filters = (
        f"fps={FPS},scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x{GROUND},"
        f"pad={FRAME[0]}:{FRAME[1]}:0:{HEAD}:color=0x{GROUND},setsar=1,"
        "tpad=stop_mode=clone:stop_duration=0.2,format=yuv420p"
    )

    def cut_piece(numbered: tuple[int, Cut]) -> Path:
        """Cut one stretch."""
        number, cut = numbered
        path, marks = sources[cut.source]
        piece = work / f"piece-{number:02d}.mp4"
        frames = round(cut.end * FPS) - round(cut.start * FPS)
        command = ["ffmpeg", "-v", "error", "-y", "-ss", f"{marks[cut.mark] + cut.shift:.3f}"]
        command += ["-i", str(path), "-vf", filters, "-frames:v", str(frames), "-an"]
        command += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "10", str(piece)]
        subprocess.run(command, check=True)
        return piece

    with ThreadPoolExecutor(2) as pool:
        pieces = list(pool.map(cut_piece, enumerate(cuts, start=1)))
    plan = work / "pieces.txt"
    plan.write_text("".join(f"file '{piece}'\n" for piece in pieces), encoding="utf-8")
    return plan


def assemble(plan: Path, voices: Voices, subtitles: str, work: Path, out: Path) -> float:
    """Put picture, sound and bands together, and refuse a video that is too long.

    Returns:
        The measured length, in seconds.

    Raises:
        CutError: If it is past the limit. Nothing is kept then.
    """
    (work / "bands.ass").write_text(subtitles, encoding="utf-8")
    write_sound(work / "voices.wav", voices.track)
    partial = out.with_name(f".{out.name}")
    command = ["ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(plan)]
    command += ["-i", "voices.wav", "-vf", "ass=bands.ass"]
    command += ["-af", "loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000"]
    command += ["-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p"]
    command += [
        "-r",
        str(FPS),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ac",
        "2",
        "-movflags",
        "+faststart",
    ]
    command += ["-t", f"{voices.track.length:g}", "-f", "mp4", str(partial)]
    subprocess.run(command, check=True, cwd=work)
    length = measure_length(partial)
    if length > MOST_SECONDS + 0.001:
        partial.unlink()
        msg = f"the video runs {length:.3f} s, past {MOST_SECONDS:g} s; it was not kept"
        raise CutError(msg)
    partial.replace(out)
    return length


def read_back(voices: Voices, video: Path, listener: Listener, *, own: bool) -> str:
    """Hear each sentence and the finished video, and say where the words are not the script's."""
    said = voices.in_order
    lines = ["Each sentence, heard by itself:", ""]
    parts = [(each.sentence.name, each.sentence.text, each.heard) for each in voices.voice_over]
    if own:
        # The presenter's answer is one sound, so it is heard as one.
        text = " ".join(each.sentence.text for each in voices.answer)
        parts.append(("the answer", text, voices.answer[0].heard))
    else:
        parts += [(each.sentence.name, each.sentence.text, each.heard) for each in voices.answer]
    for name, text, heard in parts:
        lines.append(f"{name}: {'; '.join(compare(text, list(heard))) or 'the same'}")
    heard = listener.hear(read_sound(video), NAMES)
    whole = compare(" ".join(each.sentence.text for each in said), heard)
    lines += ["", "The whole video, heard from its first second to its last:", ""]
    lines += whole or ["the same"]
    lines += ["", " ".join(word.text for word in heard)]
    return "\n".join(lines) + "\n"


def make_video(options: argparse.Namespace) -> None:
    """Make the video from what the command line names."""
    script = read_script(options.script)
    if problems := find_problems(script):
        raise ScriptError("\n".join(problems))
    listener = Listener(options.models, options.work / "heard")
    cuts = read_cuts(script, options.cuts)
    takes = options.work / "takes"
    own = (
        read_interview(script, options.interview, options.marks, listener)
        if options.interview
        else None
    )
    own_voice = options.voice_over is not None
    voice_over = (
        lay_own_voice_over(script, options.voice_over, listener)
        if own_voice
        else lay_voice_over(script, takes, listener, camera=own is not None)
    )
    answer = list(own.answer) if own else lay_answer(script, takes, listener)
    stand_ins = list_stand_ins(script, cuts, own_voice=own_voice, own_interview=own is not None)
    if options.final and stand_ins:
        what = "\n".join(sorted({text for *_, text in stand_ins}))
        msg = f"it cannot be final while something stands in:\n{what}"
        raise CutError(msg)
    captions = list_captions(script, own_interview=own is not None)
    for kind, _, _, _, text in (*stand_ins, *captions):
        if not fits(text, HEAD_SIZE if kind == "Head" else CAPTION_SIZE):
            msg = f'this line is too long for its band: "{text}"'
            raise CutError(msg)

    name = "momus-demo" if options.final else "momus-mock-cut"
    options.out.mkdir(parents=True, exist_ok=True)
    pieces = options.work / f"pieces-{options.out.name}"
    plan = cut_picture(
        cuts, find_sources(cuts, options.work / "screens", own, answer[-2].words[-1][1]), pieces
    )
    voices = mix(script, voice_over, answer, own)
    cues = time_cues(voices.in_order, script.length)
    words = [("Words", cue.start, cue.end, STAGE_FOOT + WORDS // 2, cue.text) for cue in cues]
    draft = ("Draft", 0.0, script.length, FRAME[1] - DRAFT // 2, DRAFT_TEXT)
    lines = [*stand_ins, *captions, *words, *([] if options.final else [draft])]
    subtitles = write_subtitles(lines, script.length, draft=not options.final)
    video = options.out / f"{name}.mp4"
    length = assemble(plan, voices, subtitles, pieces, video)
    shutil.rmtree(pieces)
    video.with_suffix(".srt").write_text(write_srt(cues), encoding="utf-8")
    report(voices, video, length)
    (options.out / "readback.txt").write_text(
        read_back(voices, video, listener, own=own is not None), encoding="utf-8"
    )
    if not options.no_frames:
        show_frames(video, cues, captions, cuts, options.out)


def report(voices: Voices, video: Path, length: float) -> None:
    """Say what was made, and every take that is longer than its slot."""
    print(f"{video.name}: {FRAME[0]} by {FRAME[1]}, {length:.3f} s ({write_time(length)})")
    for each in voices.voice_over:
        if each.over > 0:
            slot = each.sentence.slot
            print(f"{each.sentence.name} is {each.length:.2f} s long, and its slot is {slot:.1f} s")
    stop = voices.answer[-2].words[-1][1]
    print(f"the stop: from {write_time(stop)} to {write_time(voices.answer[-1].words[0][0])}")


def show_frames(
    video: Path, cues: list[Cue], captions: list[Line], cuts: list[Cut], out: Path
) -> None:
    """Save a frame for every line of words, caption and cut, and the tenths around the nudge."""
    moments = [((cue.start + cue.end) / 2, cue.text) for cue in cues]
    moments += [(start + 0.3, f"[caption] {text}") for _, start, _, _, text in captions]
    moments += [((cut.start + cut.end) / 2, f"[picture] {cut.source}") for cut in cuts]
    frames = grab_frames(video, sorted(moments), out / "frames")
    make_sheet(frames, out / "frames-sheet.png", columns=5, width=640)
    tenths = [(tenth / 10, "") for tenth in range(30, 111)]
    nudge = grab_frames(video, tenths, out / "nudge-frames")
    make_sheet(nudge, out / "nudge-frames.png", columns=9, width=480)
    print(f"{len(frames)} frames, for every line, caption and cut, and {len(nudge)} for the nudge")


def main(arguments: list[str] | None = None) -> int:
    """Cut the video.

    Args:
        arguments: The command line; the process's own by default.

    Returns:
        0 when it is made, and 1 with a sentence for each fault otherwise.
    """
    parser = argparse.ArgumentParser(description="Cut the video from the script.")
    parser.add_argument("--script", type=Path, default=SCRIPT, help="the script")
    parser.add_argument("--cuts", type=Path, default=CUTS, help="the cut list")
    parser.add_argument("--work", type=Path, required=True, help="holds takes/ and screens/")
    parser.add_argument("--out", type=Path, required=True, help="where the video goes")
    parser.add_argument("--models", type=Path, required=True, help="the recogniser's weights")
    parser.add_argument("--voice-over", type=Path, help="the presenter's own voice-over, 24 files")
    parser.add_argument("--interview", type=Path, help="the presenter's own recording")
    parser.add_argument("--marks", type=Path, help="when what happens in that recording")
    parser.add_argument("--final", action="store_true", help="no DRAFT band; refuses any stand-in")
    parser.add_argument("--no-frames", action="store_true", help="save no frames to look at")
    options = parser.parse_args(arguments)
    if (options.interview is None) != (options.marks is None):
        parser.error("--interview and --marks go together")
    # ffmpeg is run from another folder.
    for name in ("work", "out"):
        setattr(options, name, getattr(options, name).resolve())
    try:
        make_video(options)
    except (OSError, ScriptError, CutError, TakeError, SoundError) as error:
        for line in str(error).splitlines():
            print(f"cut: {line}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
