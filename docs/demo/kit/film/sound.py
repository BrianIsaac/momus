"""Sounds as samples: read them, find the voice in them, and open the breaks between phrases."""

import subprocess
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Final

import numpy as np

FILM_RATE: Final = 48_000
STEP: Final = 0.01
"""How finely loudness is measured, in seconds."""
LEAD: Final = 0.03
"""What is kept before a voice, so that no first letter is cut."""
TAIL: Final = 0.08
FADE: Final = 0.012
QUIETEST: Final = 0.01
"""A sound below this level is no voice, however quiet the room is."""


class SoundError(RuntimeError):
    """A sound cannot be used; the message says which and why."""


@dataclass(frozen=True)
class Sound:
    """A sound with one channel.

    Attributes:
        samples: Its samples, from -1 to 1.
        rate: How many there are to a second.
    """

    samples: np.ndarray
    rate: int

    @property
    def length(self) -> float:
        """How long it is, in seconds."""
        return len(self.samples) / self.rate

    def cut(self, start: float, end: float) -> "Sound":
        """Take a stretch out of it, with silence for what lies outside it."""
        first, last = round(start * self.rate), round(end * self.rate)
        cut = np.zeros(max(last - first, 0), np.float32)
        inside = self.samples[max(first, 0) : max(last, 0)]
        at = max(-first, 0)
        cut[at : at + len(inside)] = inside
        return Sound(cut, self.rate)


def read_sound(path: Path, rate: int = FILM_RATE) -> Sound:
    """Read the sound of a file.

    Args:
        path: Any file ffmpeg can read.
        rate: The rate it is wanted at.

    Returns:
        Its sound, as one channel.

    Raises:
        SoundError: If there is none in it.
    """
    command = ["ffmpeg", "-v", "error", "-i", str(path), "-vn", "-f", "f32le", "-ac", "1"]
    done = subprocess.run([*command, "-ar", str(rate), "-"], check=False, capture_output=True)
    if done.returncode != 0 or not done.stdout:
        msg = f"{path.name} has no sound that can be read"
        raise SoundError(msg)
    return Sound(np.frombuffer(done.stdout, np.float32), rate)


def resample(sound: Sound, rate: int) -> Sound:
    """Give a sound another rate."""
    if sound.rate == rate:
        return sound
    command = ["ffmpeg", "-v", "error", "-f", "f32le", "-ac", "1", "-ar", str(sound.rate)]
    command += ["-i", "-", "-f", "f32le", "-ar", str(rate), "-"]
    given = sound.samples.astype(np.float32).tobytes()
    done = subprocess.run(command, input=given, check=True, capture_output=True)
    return Sound(np.frombuffer(done.stdout, np.float32), rate)


def write_sound(path: Path, sound: Sound) -> None:
    """Write a sound as a WAV file of 16 bits."""
    samples = np.clip(sound.samples, -1, 1) * 32_767
    with wave.open(str(path), "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(sound.rate)
        file.writeframes(samples.astype("<i2").tobytes())


def measure_levels(sound: Sound) -> np.ndarray:
    """Measure how loud each hundredth of a second is, as a root mean square."""
    size = round(sound.rate * STEP)
    whole = len(sound.samples) // size * size
    return np.sqrt(np.mean(sound.samples[:whole].reshape(-1, size) ** 2, axis=1))


def find_loud(sound: Sound) -> np.ndarray:
    """Tell for each hundredth of a second whether it is well above the quiet of the room."""
    levels = measure_levels(sound)
    if len(levels) == 0:
        raise SoundError("there is nothing in it")
    quiet = float(np.percentile(levels, 5))
    return levels > max(QUIETEST, 4 * quiet, 0.04 * float(levels.max()))


def settle_words(sound: Sound, words: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Take the silence out of the times of words.

    The recogniser lets a word that follows a silence begin inside it.

    Args:
        sound: The sound the words are in.
        words: When each begins and ends in it.

    Returns:
        The same, but each from its first loud moment to its last. One without any is left as it is.
    """
    loud = find_loud(sound)
    settled: list[tuple[float, float]] = []
    for start, end in words:
        first = int(start / STEP)
        inside = np.flatnonzero(loud[first : round(end / STEP) + 1])
        if len(inside) == 0:
            settled.append((start, end))
        else:
            one, two = (first + int(inside[0])) * STEP, (first + int(inside[-1]) + 1) * STEP
            settled.append((max(start, one), min(end, two)))
    return settled


def find_voice(sound: Sound, near: tuple[float, float] | None = None) -> tuple[float, float]:
    """Find from when to when there is a voice.

    A room is never silent, so what counts is what is well above the quiet of this one.

    Args:
        sound: The sound.
        near: Where words were heard in it. A noise far from them is no voice.

    Returns:
        When the voice begins and ends, in seconds.

    Raises:
        SoundError: If there is none.
    """
    loud = np.flatnonzero(find_loud(sound))
    if near:
        loud = loud[(loud * STEP >= near[0] - 0.4) & (loud * STEP <= near[1] + 0.4)]
    if len(loud) == 0:
        raise SoundError("there is no voice in it")
    return round(float(loud[0] * STEP), 3), round(float((loud[-1] + 1) * STEP), 3)


def keep_voice(sound: Sound, start: float, end: float, *, lead: float, tail: float) -> Sound:
    """Cut a voice out of a sound, with soft edges."""
    cut = sound.cut(start - lead, end + tail)
    samples = cut.samples.copy()
    size = min(round(FADE * sound.rate), len(samples) // 2)
    ramp = np.linspace(0, 1, size, dtype=np.float32)
    samples[:size] *= ramp
    samples[len(samples) - size :] *= ramp[::-1]
    return Sound(samples, sound.rate)


def find_break(sound: Sound, before: float, after: float) -> float:
    """Find the quietest moment between two words.

    Args:
        sound: The sound.
        before: When the first word ends, as heard.
        after: When the second begins.

    Returns:
        The moment, in seconds.
    """
    levels = measure_levels(sound)
    first = max(int((min(before, after) - 0.09) / STEP), 0)
    last = min(int((max(before, after) + 0.09) / STEP) + 1, len(levels))
    window = np.convolve(np.pad(levels[first:last], 1, "edge"), np.ones(3) / 3, "valid")
    quiet = np.flatnonzero(window <= window.min() * 1.2 + 1e-4)
    return round((first + float(np.median(quiet)) + 0.5) * STEP, 3)


def measure_quiet(sound: Sound, at: float) -> float:
    """Measure how long it is quiet around a moment.

    Args:
        sound: The sound.
        at: The moment, in seconds.

    Returns:
        The length of the quiet, or 0 when a voice goes on there.
    """
    quiet = measure_levels(sound) <= QUIETEST
    first = last = min(int(at / STEP), len(quiet) - 1)
    if not quiet[first]:
        return 0.0
    while first > 0 and quiet[first - 1]:
        first -= 1
    while last < len(quiet) - 1 and quiet[last + 1]:
        last += 1
    return round((last - first + 1) * STEP, 3)


def lay(track: np.ndarray, sound: Sound, at: float) -> None:
    """Add a sound to a track of the same rate.

    Args:
        track: The samples of the track, which are changed.
        sound: The sound.
        at: Where it begins, in seconds.
    """
    first = round(at * sound.rate)
    skip = max(-first, 0)
    samples = sound.samples[skip : skip + max(len(track) - max(first, 0), 0)]
    track[max(first, 0) : max(first, 0) + len(samples)] += samples
