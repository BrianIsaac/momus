"""Write the table that the presenter reads the voice-over from.

    uv run python -m film.slots --work DIR --models DIR

It writes `voice-over.md` beside the kit: every sentence with its start, the length of its slot, how
long the made voice takes over it, and the pace that the slot asks of a person.
"""

import argparse
import sys
from pathlib import Path
from typing import Final

from film.listen import Listener
from film.script import SCRIPT, Script, read_script, write_time
from film.takes import Spoken, lay_voice_over

TABLE: Final = Path(__file__).resolve().parents[1] / "voice-over.md"
COUNTED: Final = 140
"""The words a minute that the script is counted at."""

_HEAD: Final = """\
# The voice-over, sentence by sentence

The 24 sentences that the presenter reads, from `docs/demo/script.md`. `record.md` says how to
record them. `uv run python -m film.slots` writes this page, so change the script and not this page.

- **Slot:** how long there is for the sentence. A take may be shorter. A longer one is refused.
- **Made voice:** how long the made voice of the mock cut takes, from its first sound to its last.
- **Pace asked:** the words a minute at which a person fills the slot. The script is counted at 140,
  and **more** marks a slot that asks for a faster reading than that.

| File | Starts | Slot | Made voice | Pace asked | Words |
|---|---|---|---|---|---|
"""


def write_table(script: Script, takes: list[Spoken]) -> str:
    """Write the page.

    Args:
        script: The script.
        takes: The made voice's takes of its voice-over.

    Returns:
        The page.
    """
    rows: list[str] = []
    faster: list[str] = []
    for number, (sentence, take) in enumerate(zip(script.voice_over, takes, strict=True), start=1):
        mark = ""
        if sentence.pace > COUNTED:
            mark = ", **more**"
            faster.append(f"{number:02d}")
        longer = ", longer than the slot" if take.over else ""
        rows.append(
            f"| `{number:02d}` | {write_time(sentence.start)} | {sentence.slot:.1f} s "
            f"| {take.length:.2f} s{longer} | {sentence.pace:.0f}{mark} | {sentence.text} |"
        )
    words = sum(each.words for each in script.voice_over)
    slots = sum(each.slot for each in script.voice_over)
    pace = words / slots * 60
    foot = (
        f"\n\nTogether: {words} words in {slots:.1f} s of slots, {pace:.0f} words a minute."
        f"\n\nSlots that ask for more than {COUNTED}: {', '.join(faster)}.\n"
    )
    return _HEAD + "\n".join(rows) + foot


def main(arguments: list[str] | None = None) -> int:
    """Write the page beside the kit.

    Args:
        arguments: The command line; the process's own by default.

    Returns:
        0 when it is written.
    """
    parser = argparse.ArgumentParser(description="Write the table for the voice-over.")
    parser.add_argument("--script", type=Path, default=SCRIPT, help="the script")
    parser.add_argument("--work", type=Path, required=True, help="the folder that holds takes/")
    parser.add_argument("--models", type=Path, required=True, help="the recogniser's weights")
    options = parser.parse_args(arguments)
    script = read_script(options.script)
    listener = Listener(options.models, options.work / "heard")
    takes = lay_voice_over(script, options.work / "takes", listener, camera=True)
    TABLE.write_text(write_table(script, takes), encoding="utf-8")
    print(f"{TABLE.name}: {len(takes)} sentences")
    return 0


if __name__ == "__main__":
    sys.exit(main())
