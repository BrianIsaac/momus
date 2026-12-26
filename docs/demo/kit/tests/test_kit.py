"""The rules of the kit, each held by a small made-up case."""

import itertools
from collections.abc import Callable
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from film.captions import split_line, time_cues, write_srt
from film.cut import Voices, assemble, list_captions, list_stand_ins, main, mix, repeat_end
from film.cuts import CutError, parse_time, read_cuts, read_marks
from film.interview import Interview, read_interview
from film.layout import (
    CAPTION_SIZE,
    EM,
    FIRST_PAGE_SCALE,
    FRAME,
    HEAD_SIZE,
    LEAST_FIRST_PAGE_TYPE,
    LEAST_PAGE_TYPE,
    LEAST_TYPE,
    OWN_REVIEW_ZOOM,
    OWN_SCREEN,
    OWN_ZOOM,
    PAGE_TYPE,
    SCALE,
    STAGE,
    WORDS_SIZE,
    find_fit,
    fits,
)
from film.listen import Listener, Word, compare, time_words
from film.record import RecordError, list_flags, list_out_of_sight, see_review_is_late
from film.script import SCRIPT, find_problems, read_script, read_time, write_time
from film.sound import FILM_RATE, Sound, find_voice, lay, settle_words, write_sound
from film.takes import Spoken, TakeError, lay_own_voice_over, open_answer, read_phrases
from film.voice import VoiceError, list_takes, read_key

SCRIPT_READ = read_script()
RECORD = " ".join((SCRIPT.parent / "kit/record.md").read_text(encoding="utf-8").split())
"""What the presenter is told, on one line."""


def make_voice(length: float, before: float = 0.5, after: float = 0.5) -> Sound:
    """Make a sound that is loud for some time, in a room that is never silent."""
    noise = np.random.default_rng(1).normal(0, 0.001, round((before + length + after) * FILM_RATE))
    times = np.arange(round(length * FILM_RATE)) / FILM_RATE
    lay(noise, Sound(0.3 * np.sin(2 * np.pi * 200 * times), FILM_RATE), before)
    return Sound(noise.astype(np.float32), FILM_RATE)


class SureListener(Listener):
    """Hears the sentence it is told to, spread over the voice in the sound."""

    def __init__(self, texts: list[str]) -> None:
        """Prepare what is heard, in order."""
        self._texts = iter(texts)

    def hear(self, sound: Sound, hint: str | None = None) -> list[Word]:
        """Hear the next sentence."""
        del hint
        words = next(self._texts).split()
        start, end = find_voice(sound)
        step = (end - start) / len(words)
        return [
            Word(word, start + index * step, start + (index + 1) * step)
            for index, word in enumerate(words)
        ]


def give[Given](given: Given) -> Callable[..., Given]:
    """Make a function that gives one thing, whatever it is called with."""

    def giver(*_: object, **__: object) -> Given:
        """Give it."""
        return given

    return giver


def write_voice_over(folder: Path, lengths: dict[int, float] | None = None) -> None:
    """Write a file for every sentence, each half as long as its slot unless said otherwise."""
    for number, sentence in enumerate(SCRIPT_READ.voice_over, start=1):
        length = (lengths or {}).get(number, sentence.slot / 2)
        write_sound(folder / f"{number:02d} take.wav", make_voice(length))


def test_the_script_adds_up() -> None:
    """The kit reads 24 sentences, 7 of the answer and 350 words out of the script."""
    assert find_problems(SCRIPT_READ) == []
    assert (len(SCRIPT_READ.voice_over), len(SCRIPT_READ.answer)) == (24, 7)
    assert SCRIPT_READ.length == 177
    assert len(list_takes(SCRIPT_READ)) == 32


def test_a_script_that_does_not_add_up_is_told_of(tmp_path: Path) -> None:
    """A word more, or a time that runs into the next, is a fault."""
    text = SCRIPT.read_text(encoding="utf-8")
    changed = tmp_path / "script.md"
    changed.write_text(
        text.replace("This is the review. |", "This is the whole review. |"), "utf-8"
    )
    assert any("beat 5 has 63 words" in problem for problem in find_problems(read_script(changed)))
    changed.write_text(text.replace("| 0:39.0 | 0:42.0 |", "| 0:39.0 | 0:42.6 |"), "utf-8")
    assert any("begins before" in problem for problem in find_problems(read_script(changed)))


def test_times_are_read_and_written() -> None:
    """A time goes there and back."""
    assert write_time(read_time("1:41.1")) == "1:41.1"
    assert parse_time("77.5") == 77.5
    with pytest.raises(CutError, match="is not a time"):
        parse_time("soon")


def test_the_cut_list_fills_the_video(tmp_path: Path) -> None:
    """A hole in the list is refused."""
    assert read_cuts(SCRIPT_READ)[-1].end == SCRIPT_READ.length
    holed = tmp_path / "cuts.tsv"
    holed.write_text("0:00\t0:15\tone\tstart\n0:16\t2:57\tone\tstart\n", encoding="utf-8")
    with pytest.raises(CutError, match="does not follow"):
        read_cuts(SCRIPT_READ, holed)


@pytest.mark.parametrize("own_voice", [False, True])
@pytest.mark.parametrize("own_interview", [False, True])
def test_whatever_stands_in_is_named(own_voice: bool, own_interview: bool) -> None:
    """At every moment the head band names what stands in, and nothing that does not."""
    cuts = read_cuts(SCRIPT_READ)
    lines = list_stand_ins(SCRIPT_READ, cuts, own_voice=own_voice, own_interview=own_interview)
    for tenth in range(1770):
        at = tenth / 10 + 0.05
        now = [text for _, start, end, _, text in lines if start <= at < end]
        is_interview = any(c.source == "interview" and c.start <= at < c.end for c in cuts)
        assert any(text.startswith("STAND-IN for") for text in now) != (
            is_interview and own_interview
        )
    said = [each for each in SCRIPT_READ.sentences if each.name.startswith("voice-")]
    for each in said:
        made = [
            t for _, start, end, _, t in lines if start <= each.start < end and "made voice" in t
        ]
        assert bool(made) == (not own_voice)
    for each in SCRIPT_READ.answer:
        made = [
            t for _, start, end, _, t in lines if start <= each.start < end and "made voice" in t
        ]
        assert bool(made) == (not own_interview)


def test_every_line_fits_its_band() -> None:
    """No band is too narrow for its words, and a recording has the room that is left."""
    cuts = read_cuts(SCRIPT_READ)
    stand_ins = list_stand_ins(SCRIPT_READ, cuts, own_voice=True, own_interview=False)
    assert all(fits(text, HEAD_SIZE) for *_, text in stand_ins)
    captions = list_captions(SCRIPT_READ, own_interview=False)
    assert all(fits(text, CAPTION_SIZE) for *_, text in captions)
    assert all(
        fits(line, WORDS_SIZE) for each in SCRIPT_READ.sentences for line in split_line(each.text)
    )
    assert STAGE[1] % 2 == 0
    assert STAGE[1] < FRAME[1]


def test_all_type_can_be_read_on_a_phone() -> None:
    """No band, and no line of the page, has smaller type than the least."""
    assert min(HEAD_SIZE, WORDS_SIZE, CAPTION_SIZE) * EM >= LEAST_TYPE
    assert LEAST_PAGE_TYPE * SCALE >= LEAST_TYPE
    assert LEAST_FIRST_PAGE_TYPE * FIRST_PAGE_SCALE >= LEAST_TYPE


def test_the_presenters_screen_can_be_read_on_a_phone() -> None:
    """At the zooms `record.md` asks for, a whole screen fitted into the picture is readable."""
    fit = find_fit(OWN_SCREEN)
    assert round(OWN_SCREEN[0] * fit) == 1458
    assert OWN_SCREEN[1] * fit == STAGE[1]
    assert PAGE_TYPE * OWN_ZOOM * fit >= LEAST_TYPE
    assert LEAST_PAGE_TYPE * OWN_REVIEW_ZOOM * fit >= LEAST_TYPE
    assert LEAST_PAGE_TYPE * OWN_ZOOM * fit < LEAST_TYPE
    assert "1458 pixels wide, with a dark bar of 231 at each side" in RECORD
    assert "do not go below 250%" in RECORD
    assert "27 at that zoom and is 32 at 300%" in RECORD


def test_the_presenter_is_told_the_pace() -> None:
    """The figures of `record.md` are those of the script and of the kit's own limit."""
    words = sum(sentence.words for sentence in SCRIPT_READ.answer)
    assert f"The answer is {words} words." in RECORD
    assert f"At 109 the words alone take about {words / 109 * 60:.0f} seconds" in RECORD
    stop = SCRIPT_READ.answer[-1].start - SCRIPT_READ.answer[-2].end
    assert f"At 140 it takes about {words / 140 * 60 + stop:.0f} seconds" in RECORD
    assert all(each.words / each.slot * 60 > 109 for each in SCRIPT_READ.voice_over)


def test_the_label_and_the_nudge_have_one_window() -> None:
    """The first page is filmed in a window of whole points, and what leaves it is named."""
    assert "--window-size=864,369" in list_flags(None, FIRST_PAGE_SCALE)
    assert list_out_of_sight({"label": (8, 55), "nudge": (269, 362)}, 369) == []
    assert list_out_of_sight({"label": (-3, 44), "nudge": (210, 304)}, 328) == ["label"]
    assert list_out_of_sight({"label": (8, 55), "nudge": (269, 362)}, 328) == ["nudge"]


def test_the_review_waits_for_the_end_of_the_answer() -> None:
    """A review that is there before 1:50 would show under the label of the interview."""
    see_review_is_late(SCRIPT_READ, {"answer": 20, "written": 72.1})
    with pytest.raises(RecordError, match=r"0\.10 s before the end of beat 4"):
        see_review_is_late(SCRIPT_READ, {"answer": 20, "written": 71.9})


@pytest.mark.parametrize("name", ["interview", "first-page", "consent", "last-page"])
def test_a_local_build_is_called_one(name: str) -> None:
    """Wherever the page is shown, the head band says that it is a local build."""
    rows = [cut for cut in read_cuts(SCRIPT_READ) if cut.source == name]
    assert rows
    assert all("a local build" in cut.stands_for for cut in rows)


def test_the_counts_of_the_review_are_labelled() -> None:
    """While the review shows, the head band says where the words and times it counts come from."""
    review = next(cut for cut in read_cuts(SCRIPT_READ) if cut.mark == "review")
    assert (review.start, review.end) == (110, 140)
    assert "Delivery counts words and times taken from the script" in review.stands_for


def test_captions_are_the_scripts() -> None:
    """The presenter's own answer has the script's captions. A made one says so."""
    own = [text for *_, text in list_captions(SCRIPT_READ, own_interview=True)]
    assert own == [caption.text for caption in SCRIPT_READ.captions]
    made = [text for *_, text in list_captions(SCRIPT_READ, own_interview=False)]
    assert made[0].endswith(SCRIPT_READ.made_voice)
    assert "In the video this line says" in made[4]


def test_words_are_timed_and_compared() -> None:
    """A word heard otherwise keeps its time, and is told of."""
    heard = [Word("Moomus", 0.0, 0.5), Word("writes", 0.5, 0.9), Word("11", 1.0, 1.4)]
    assert time_words("momus writes eleven", heard) == [(0.0, 0.5), (0.5, 0.9), (1.0, 1.4)]
    assert compare("momus writes eleven", heard) == ['script "momus", heard "moomus"']


def test_the_voice_is_found_in_a_noisy_room() -> None:
    """What is around the voice does not count."""
    start, end = find_voice(make_voice(1.5, before=2.0, after=1.0))
    assert (start, end) == (pytest.approx(2.0, abs=0.02), pytest.approx(3.5, abs=0.02))


def test_a_word_does_not_begin_in_a_silence() -> None:
    """The recogniser's time is moved to where the voice is."""
    sound = make_voice(1.0, before=2.0, after=1.0)
    ((start, end), quiet) = settle_words(sound, [(0.9, 3.3), (0.1, 0.5)])
    assert (start, end) == (pytest.approx(2.0, abs=0.02), pytest.approx(3.0, abs=0.02))
    assert quiet == (0.1, 0.5)


def test_beat_1_is_silent_until_its_first_word() -> None:
    """Nothing is heard there of the words of the answer before the script's."""
    answer = [make_spoken(number, 3.0) for number in range(5)]
    late = make_spoken(5, 7.2)
    # Its first words run on past 0:03.5, where the script has the sound come on.
    words = (
        *late.words[:9],
        *((one + 0.8, two + 0.8) for one, two in late.words[9:-1]),
        late.words[-1],
    )
    answer += [replace(late, words=words), make_spoken(6, 4.0)]
    voices = mix(SCRIPT_READ, [], answer, None)
    first = voices.again[0].words[0][0]
    before = words[8][1] - 94.1
    assert first > before > 3.5
    loud = np.flatnonzero(np.abs(voices.track.samples) > 0.01)
    assert loud[0] / FILM_RATE > before


def test_the_presenters_files_are_laid(tmp_path: Path) -> None:
    """Each file begins at its sentence's time, whatever silence it has before it."""
    write_voice_over(tmp_path)
    texts = [each.text for each in SCRIPT_READ.voice_over]
    laid = lay_own_voice_over(SCRIPT_READ, tmp_path, SureListener(texts))
    assert len(laid) == 24
    for each in laid:
        assert each.words[0][0] == pytest.approx(each.sentence.start, abs=0.03)


def test_a_file_that_cannot_be_used_is_refused_by_name(tmp_path: Path) -> None:
    """One is too long, one is missing, one is there twice and one is another sentence."""
    write_voice_over(tmp_path, {7: 3.4})
    (tmp_path / "09 take.wav").unlink()
    write_sound(tmp_path / "12 again.wav", make_voice(1))
    numbers = [number for number in range(1, 25) if number not in {9, 12}]
    texts = [SCRIPT_READ.voice_over[number - 1].text for number in numbers]
    texts[numbers.index(20)] = "Something else was read here instead"
    with pytest.raises(TakeError) as refusal:
        lay_own_voice_over(SCRIPT_READ, tmp_path, SureListener(texts))
    faults = str(refusal.value).splitlines()
    assert len(faults) == 4
    assert faults[0].startswith("07 take.wav is 3.4")
    assert "longer than the 3.0 s of sentence 07" in faults[0]
    assert faults[1].startswith("there is no file for sentence 09")
    assert faults[2].startswith("there are two files or more for sentence 12")
    assert faults[3].startswith("20 take.wav is not sentence 20")


def make_spoken(number: int, length: float) -> Spoken:
    """Make a take of a sentence of the answer, with its words spread over it."""
    sentence = SCRIPT_READ.answer[number]
    step = length / sentence.words
    words = tuple(
        (sentence.start + index * step, sentence.start + (index + 1) * step)
        for index in range(sentence.words)
    )
    return Spoken(
        sentence, make_voice(length, 0.03, 0.08), sentence.start - 0.03, words, (), length
    )


def test_the_answer_is_opened_to_the_stop() -> None:
    """The sixth sentence ends where the stop begins, and no sound of it is lost."""
    take = make_spoken(5, 3.4)
    phrases = read_phrases(SCRIPT_READ)[5]
    opened = open_answer(take.sentence, phrases, take, stops=True)
    assert opened.words[-1][1] == pytest.approx(take.sentence.end, abs=0.02)
    before, after = (float(np.sum(sound.samples**2)) for sound in (take.sound, opened.sound))
    assert after == pytest.approx(before, rel=0.03)


def test_beat_1_plays_the_end_of_the_answer() -> None:
    """The stop begins at 0:07 there."""
    again, later = repeat_end(SCRIPT_READ, [make_spoken(5, 7.2), make_spoken(6, 4.0)])
    assert later == pytest.approx(94.1, abs=0.01)
    assert again[0].words[-1][1] == pytest.approx(7.0)
    assert again[1].words[0][0] == pytest.approx(9.9, abs=0.01)
    assert again[0].sentence.text == "with the oldest phone I could borrow."


def test_lines_do_not_stand_over_each_other() -> None:
    """Each line goes before the next comes, and the .srt has them all."""
    spoken = [make_spoken(number, 3.0) for number in range(7)]
    cues = time_cues(spoken, SCRIPT_READ.length)
    assert all(one.end <= two.start for one, two in itertools.pairwise(cues))
    assert write_srt(cues).count("-->") == len(cues)


@pytest.mark.parametrize(
    ("marks", "why"),
    [
        ("post 1\nnotes 5\nquestions 9\nreview 90", "no mark for answer"),
        ("post 1\nnotes 5\nquestions 40\nanswer 20\nreview 90", "not in the order"),
        ("post 1\nnotes 5\nquestions 9\nanswer three\nreview 90", "is not a time"),
    ],
)
def test_marks_that_cannot_be_used_are_refused(tmp_path: Path, marks: str, why: str) -> None:
    """Each fault is named before anything is cut."""
    path = tmp_path / "interview.marks"
    path.write_text(marks, encoding="utf-8")
    with pytest.raises(CutError, match=why):
        read_interview(SCRIPT_READ, tmp_path / "none.mp4", path, SureListener([]))


class TimedListener(Listener):
    """Hears the answer at the times it is given: a second for the last word, the rest before."""

    def __init__(self, begins: float, stop: float, ends: float) -> None:
        """Say when the answer begins, how long its stop is, and when its last word ends."""
        self._begins, self._stop, self._ends = begins, stop, ends

    def hear(self, sound: Sound, hint: str | None = None) -> list[Word]:
        """Hear the seven sentences."""
        del sound, hint
        words = [word for each in SCRIPT_READ.answer for word in each.text.split()]
        after = SCRIPT_READ.answer[-1].words
        step = (self._ends - self._begins - self._stop) / len(words)
        return [
            Word(word, at, at + step)
            for index, word in enumerate(words)
            for at in [
                self._begins + index * step + (self._stop if index >= len(words) - after else 0)
            ]
        ]


def hear_interview(
    folder: Path, patch: pytest.MonkeyPatch, *, stop: float, ends: float
) -> Interview:
    """Read a made-up recording whose answer is started at 0:20.

    Args:
        folder: Where its marks go.
        patch: Puts a sound and a length in the place of a film's.
        stop: How long the silence before the last sentence is.
        ends: When the last word ends, counted from the press of "Start my answer".
    """
    marks = folder / "interview.marks"
    marks.write_text("post 1\nnotes 5\nquestions 9\nanswer 20\nreview 90", encoding="utf-8")
    # The voice never pauses here, so the times that count are the listener's.
    patch.setattr("film.interview.read_sound", give(make_voice(118, 1, 1)))
    patch.setattr("film.interview.measure_length", give(120.0))
    return read_interview(
        SCRIPT_READ, folder / "interview.mp4", marks, TimedListener(2, stop, ends)
    )


def test_an_answer_within_its_beat_is_taken(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The last word comes 50 seconds after the press, as `record.md` asks for."""
    interview = hear_interview(tmp_path, monkeypatch, stop=2.9, ends=50)
    assert interview.answer[-1].words[-1][1] == pytest.approx(108, abs=0.02)


def test_an_answer_that_runs_past_its_beat_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The last word has to end 51.9 seconds after the press at the latest."""
    assert hear_interview(tmp_path, monkeypatch, stop=2.9, ends=51.85)
    with pytest.raises(TakeError, match="runs past the end of beat 4"):
        hear_interview(tmp_path, monkeypatch, stop=2.9, ends=51.95)


def test_a_stop_that_is_too_short_is_refused(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The engine takes no silence below 1.2 seconds for a stall."""
    assert hear_interview(tmp_path, monkeypatch, stop=1.3, ends=50)
    with pytest.raises(TakeError, match=r"is 1\.1 s, too short for a nudge"):
        hear_interview(tmp_path, monkeypatch, stop=1.1, ends=50)


def test_marks_are_read(tmp_path: Path) -> None:
    """A mark is a name and a time, and what follows a # is a note."""
    path = tmp_path / "interview.marks"
    path.write_text("# mine\nanswer 1:02.5  # the press\n", encoding="utf-8")
    assert read_marks(path) == {"answer": 62.5}


def test_the_key_is_never_told(tmp_path: Path) -> None:
    """A file without the line is refused, and the refusal holds nothing of the file."""
    path = tmp_path / "keys"
    path.write_text("OTHER=made-up-value\n", encoding="utf-8")
    with pytest.raises(VoiceError) as refusal:
        read_key(path)
    assert "made-up-value" not in str(refusal.value)
    path.write_text('export FEATHERLESS_API_KEY="made-up-value"\n', encoding="utf-8")
    assert read_key(path) == "made-up-value"


def test_nothing_is_final_while_something_stands_in(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """`--final` is refused, and names what stands in."""

    def lay_nothing(*_: object, **__: object) -> list[Spoken]:
        """Lay no take, because none is needed to refuse."""
        return []

    monkeypatch.setattr("film.cut.lay_voice_over", lay_nothing)
    monkeypatch.setattr("film.cut.lay_answer", lay_nothing)
    folders = ["--work", str(tmp_path), "--out", str(tmp_path / "out"), "--models", str(tmp_path)]
    assert main([*folders, "--final"]) == 1
    told = capsys.readouterr().err
    assert "cannot be final" in told
    assert "a made voice" in told
    assert not (tmp_path / "out").exists()


def write_no_film(command: list[str], **_: object) -> None:
    """Stand in for ffmpeg: write a file where the film would go."""
    Path(command[-1]).write_bytes(b"film")


def test_a_video_that_is_too_long_is_not_kept(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """2 minutes 57 seconds are kept, and a frame more is refused and thrown away."""
    monkeypatch.setattr("film.cut.subprocess.run", write_no_film)
    voices = Voices([], [], [], Sound(np.zeros(FILM_RATE, np.float32), FILM_RATE))
    film = tmp_path / "film.mp4"
    monkeypatch.setattr("film.cut.measure_length", give(177 + 1 / 30))
    with pytest.raises(CutError, match="past 177 s"):
        assemble(tmp_path / "pieces.txt", voices, "", tmp_path, film)
    assert list(tmp_path.glob("*.mp4")) == []
    monkeypatch.setattr("film.cut.measure_length", give(177.0))
    assert assemble(tmp_path / "pieces.txt", voices, "", tmp_path, film) == 177
    assert film.is_file()


@pytest.mark.parametrize("final", [False, True])
def test_only_a_final_video_has_no_draft_band(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, final: bool
) -> None:
    """Without `--final` the band says DRAFT from the first frame to the last."""
    drawn: list[str] = []

    def keep_bands(_: Path, voices: Voices, subtitles: str, *__: object) -> float:
        """Keep what would be drawn, in place of making the video."""
        drawn.append(subtitles)
        return voices.track.length

    answer = [make_spoken(number, each.slot) for number, each in enumerate(SCRIPT_READ.answer)]
    monkeypatch.setattr("film.cut.lay_voice_over", give([]))
    monkeypatch.setattr("film.cut.lay_answer", give(answer))
    monkeypatch.setattr("film.cut.find_sources", give(dict[str, object]()))
    monkeypatch.setattr("film.cut.cut_picture", give(tmp_path / "pieces-out"))
    monkeypatch.setattr("film.cut.read_back", give(""))
    monkeypatch.setattr("film.cut.assemble", keep_bands)
    if final:
        monkeypatch.setattr("film.cut.list_stand_ins", give([]))
    (tmp_path / "pieces-out").mkdir()
    folders = ["--work", str(tmp_path), "--out", str(tmp_path / "out"), "--models", str(tmp_path)]
    assert main([*folders, "--no-frames", *(["--final"] if final else [])]) == 0
    band = [line for line in drawn[0].splitlines() if ",Draft,," in line]
    assert len(band) == (0 if final else 2)
    assert all(
        line.startswith(("Dialogue: 0,0:00:00.00,0:02:57.00", "Dialogue: 1,0:00:00.00,0:02:57.00"))
        for line in band
    )
    assert ("DRAFT" in drawn[0]) != final


def test_a_sound_past_the_end_is_cut() -> None:
    """What is laid over the edge of a track is left out."""
    track = np.zeros(10, np.float32)
    lay(track, Sound(np.ones(8, np.float32), 1), 6)
    lay(track, Sound(np.ones(4, np.float32), 1), -2)
    assert track.tolist() == [1, 1, 0, 0, 0, 0, 1, 1, 1, 1]
    assert replace(Sound(track, 1)).cut(-1, 2).samples.tolist() == [0, 1, 1]
