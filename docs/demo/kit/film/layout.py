"""Where everything stands in the picture. Nothing is ever laid over the product's own pixels.

From the top: a band for what stands in for something else, the picture, the spoken words, the
script's fixed line, and a band across the foot that says DRAFT.
"""

from typing import Final

from PIL import ImageFont

FRAME: Final = (1920, 1080)
FPS: Final = 30
HEAD: Final = 104
"""Two lines: what stands in for the sound, and what stands in for the picture."""
WORDS: Final = 60
CAPTION: Final = 50
DRAFT: Final = 46
STAGE: Final = (FRAME[0], FRAME[1] - HEAD - WORDS - CAPTION - DRAFT)
"""The room for the picture. A recording is fitted into it whole."""
STAGE_FOOT: Final = HEAD + STAGE[1]
SCALE: Final = 2.5
"""How much larger than usual the page is drawn, as a browser's zoom of 250% does. The window is
then as wide as one of 768 points, and the page has the layout of that width."""
FIRST_PAGE_SCALE: Final = 20 / 9
"""The same for the first page with its example. At `SCALE` its label and its nudge are too far
apart to be in sight together. The window is then as wide as one of 864 points."""
LEAST_TYPE: Final = 30
"""The smallest type that has to be read, by its em, in pixels of the picture. A phone held upright
shows the picture about 390 points wide, so this is a type of 6 points there."""
LEAST_PAGE_TYPE: Final = 14
"""The smallest type of the page itself, in its own points: the source under a sentence of the
better answer."""
LEAST_FIRST_PAGE_TYPE: Final = 17
"""The smallest type of the first page at that width, in the page's own points: its label."""
PAGE_TYPE: Final = 16
"""The type of the app's text on every other screen but the review."""
OWN_SCREEN: Final = (1920, 1080)
"""The size of the presenter's own recording of a screen."""
OWN_ZOOM: Final = 2.5
"""The browser's zoom for it."""
OWN_REVIEW_ZOOM: Final = 3.0
"""The browser's zoom for its review, whose smallest type is smaller."""
EM: Final = 0.859
"""The em of the font in what libass takes for its size, which is the whole height of the font."""

FONT: Final = "DejaVu Sans"
HEAD_SIZE: Final = 38
WORDS_SIZE: Final = 42
CAPTION_SIZE: Final = 36
DRAFT_SIZE: Final = 32
MARGIN: Final = 24

GROUND: Final = "15181C"
"""The colour behind every band but the last, red, green and blue."""
AMBER: Final = "FFB52E"
WHITE: Final = "FFFFFF"
GREY: Final = "C9CED6"


def find_fit(size: tuple[int, int]) -> float:
    """Find how many times its own size a recording has in the picture, where it is fitted whole."""
    return min(STAGE[0] / size[0], STAGE[1] / size[1])


type Line = tuple[str, float, float, int, str]
"""A line of a band: its kind, from when to when, how far down its middle is, and its words."""


def measure_text(text: str, size: int, *, bold: bool = False) -> float:
    """Measure how wide a line is in the picture, in pixels."""
    font = ImageFont.truetype(f"DejaVuSans{'-Bold' if bold else ''}.ttf", 200)
    return font.getlength(text) / 200 * size * EM


def fits(text: str, size: int, *, bold: bool = False) -> bool:
    """Tell whether a line fits between the margins."""
    return measure_text(text, size, bold=bold) <= FRAME[0] - 2 * MARGIN


def _colour(rgb: str) -> str:
    """Write a colour as libass wants it."""
    return f"&H00{rgb[4:6]}{rgb[2:4]}{rgb[0:2]}"


def _stamp(seconds: float) -> str:
    """Write a time as libass wants it."""
    hundredths = round(max(seconds, 0) * 100)
    minutes, rest = divmod(hundredths, 6000)
    return f"{minutes // 60}:{minutes % 60:02d}:{rest // 100:02d}.{rest % 100:02d}"


STYLES: Final = {
    "Head": (HEAD_SIZE, AMBER, 0, 4, HEAD // 4),
    "Words": (WORDS_SIZE, WHITE, 0, 5, 0),
    "Caption": (CAPTION_SIZE, GREY, 0, 5, 0),
    "Draft": (DRAFT_SIZE, GROUND, -1, 5, 0),
}
"""Each kind of line: its size, its colour, whether it is bold, and where it is held."""


def write_subtitles(lines: list[Line], length: float, *, draft: bool) -> str:
    """Write every band of the picture as subtitles for libass.

    Args:
        lines: The lines of every band.
        length: The length of the video, in seconds.
        draft: Whether the band across the foot is drawn.

    Returns:
        The file.
    """
    width, height = FRAME
    head = [
        "[Script Info]",
        "ScriptType: v4.00+",
        f"PlayResX: {width}",
        f"PlayResY: {height}",
        "WrapStyle: 2",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ]
    styles = [
        f"Style: {name},{FONT},{size},{_colour(rgb)},{_colour(rgb)},{_colour(GROUND)},"
        f"{_colour(GROUND)},{bold},0,0,0,100,100,0,0,1,0,0,{place},0,0,0,1"
        for name, (size, rgb, bold, place, _) in STYLES.items()
    ]
    top = height - DRAFT
    band = (
        f"Dialogue: 0,{_stamp(0)},{_stamp(length)},Draft,,0,0,0,,{{\\an7\\pos(0,0)\\p1"
        f"\\c{_colour(AMBER)}&}}m 0 {top} l {width} {top} {width} {height} 0 {height}{{\\p0}}"
    )
    said = [
        f"Dialogue: 1,{_stamp(start)},{_stamp(end)},{kind},,0,0,0,,"
        f"{{\\pos({MARGIN if kind == 'Head' else width // 2},{middle})}}{text}"
        for kind, start, end, middle, text in lines
    ]
    events = "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"
    return (
        "\n".join([*head, *styles, "", "[Events]", events, *([band] if draft else []), *said])
        + "\n"
    )
