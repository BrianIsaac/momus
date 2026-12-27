"""Take frames out of the video, and lay them on one sheet to be looked at."""

import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from film.script import write_time


def grab_frames(
    video: Path, moments: list[tuple[float, str]], out: Path
) -> list[tuple[Path, float, str]]:
    """Save a frame for each moment.

    Args:
        video: The video.
        moments: When, in seconds, and what to write under the frame.
        out: The folder for the frames. What it held is replaced.

    Returns:
        Each frame with its moment and its words.
    """
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir(parents=True)

    def grab(numbered: tuple[int, tuple[float, str]]) -> tuple[Path, float, str]:
        """Save one frame."""
        number, (at, text) = numbered
        path = out / f"{number:03d}-{write_time(at).replace(':', '.')}.png"
        command = ["ffmpeg", "-v", "error", "-y", "-ss", f"{at:.3f}", "-i", str(video)]
        command += ["-frames:v", "1", "-compression_level", "1", str(path)]
        subprocess.run(command, check=True)
        return path, at, text

    with ThreadPoolExecutor(4) as pool:
        return list(pool.map(grab, enumerate(moments, start=1)))


def make_sheet(
    frames: list[tuple[Path, float, str]], out: Path, *, columns: int, width: int
) -> None:
    """Lay frames on one sheet, each with its time above it.

    Args:
        frames: The frames.
        out: The sheet.
        columns: How many stand beside each other.
        width: How wide each is, in pixels.
    """
    height = width * 9 // 16
    label = 26
    rows = -(-len(frames) // columns)
    sheet = Image.new("RGB", (columns * width, rows * (height + label)), "white")
    pen = ImageDraw.Draw(sheet)
    font = ImageFont.truetype("DejaVuSans.ttf", 15)
    for index, (path, at, text) in enumerate(frames):
        left, top = index % columns * width, index // columns * (height + label)
        line = f"{write_time(at)}  {text}"
        while font.getlength(line) > width - 8:
            line = f"{line[:-4]}..."
        pen.text((left + 4, top + 4), line, fill="black", font=font)
        with Image.open(path) as frame:
            sheet.paste(frame.convert("RGB").resize((width, height)), (left, top + label))
    sheet.save(out)
