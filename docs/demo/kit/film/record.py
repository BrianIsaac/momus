"""Record the screens of the mock cut in a headless browser.

    uv run python -m film.record --work DIR --page DIR --models DIR [interview | pages]

`--page` is a build of the page whose `VITE_CONVEX_URL` is `http://127.0.0.1:4391`. `interview`
walks a whole interview: the real page and the real functions of the backend, with stand-ins for
the outside services (`stand.mjs`), for the microphone (the made voice's answer) and for the
transcriber (the words of the script, when that voice says them). `pages` records the first page,
the consent screen and what the harness prints without a model.

Each recording is a film of the real clock beside a file of marks: when what happened, in seconds
from its start. A pointer is drawn into the page, because a headless browser shows none.
"""

import argparse
import asyncio
import base64
import json
import math
import shutil
import subprocess
import sys
import time
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Final, cast

import numpy as np
from playwright.async_api import (
    Browser,
    CDPSession,
    Page,
    Playwright,
    WebSocketRoute,
    async_playwright,
)

from film.cuts import write_marks
from film.layout import FIRST_PAGE_SCALE, SCALE, STAGE
from film.listen import Listener
from film.script import SCRIPT, Script, read_script
from film.sound import FILM_RATE, Sound, lay, write_sound
from film.takes import Spoken, lay_answer

REPOSITORY: Final = Path(__file__).resolve().parents[4]
STAND: Final = Path(__file__).with_name("stand.mjs")
IN_PAGE: Final = Path(__file__).with_name("in-page.js")
PORTS: Final = {"interview": (4390, 4391), "pages": (4392, 4393)}
"""Where the page and the backend answer. The first page and the consent screen ask no backend, so
both halves can be recorded side by side."""
FILM_FPS: Final = 30
TRANSCRIBER: Final = "assemblyai.com"
WORD_DELAY: Final = 0.3
"""How long after its end a word comes from the transcriber's stand-in, as in the sample."""
ANSWER_FROM: Final = 58.0
"""When the answer is started in the video, and the microphone opens."""
OPENING: Final = 0.25
"""About how long the browser takes to open its microphone."""
DONE_AT: Final = 109.5
CUT_MS: Final = 500
"""How long an edge of the picture may cut a line or a control before it is told of."""
ASIDE: Final = (722, 164)
"""Where the pointer rests beside the page, over none of its words."""


class RecordError(RuntimeError):
    """A screen could not be recorded; the message says which."""


def list_flags(microphone: Path | None, scale: float = SCALE) -> list[str]:
    """List what the browser is started with: no sound, no other host, and a made-up microphone.

    Args:
        microphone: What the microphone hears, if anything.
        scale: How much larger than usual the page is drawn. The window is as much smaller.
    """
    width, height = STAGE
    flags = [
        "--mute-audio",
        f"--force-device-scale-factor={scale}",
        f"--window-size={round(width / scale)},{round(height / scale)}",
        "--hide-scrollbars",
        "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
    ]
    if microphone:
        flags.append(f"--use-file-for-fake-audio-capture={microphone}%noloop")
    return flags


def list_out_of_sight(edges: dict[str, tuple[float, float]], height: float) -> list[str]:
    """Name what is not wholly in the window.

    Args:
        edges: The upper and the lower edge of each thing, counted from the top of the window.
        height: How high the window is.
    """
    return [name for name, (top, bottom) in edges.items() if top < 0 or bottom > height]


class Film:
    """Films one page on the real clock."""

    def __init__(self, page: Page, session: CDPSession, folder: Path) -> None:
        """Bind the film to a page.

        Args:
            page: The page.
            session: A session of the browser's own protocol with it.
            folder: Where the frames go.
        """
        self.page = page
        half = "interview" if folder.name == "interview" else "pages"
        self.address = f"http://127.0.0.1:{PORTS[half][0]}/"
        self.marks: dict[str, float] = {}
        self._session = session
        self._folder = folder
        self._frames: list[tuple[Path, float]] = []
        self._began = time.time()
        self._pointer = (0.0, 0.0)

    async def begin(self) -> None:
        """Start filming. Marks count from here."""
        self._session.on("Page.screencastFrame", self._keep)
        self._began = time.time()
        width, height = STAGE
        size = {"maxWidth": width, "maxHeight": height}
        await self.page.evaluate("window.__cut = {}")
        await self._send("Page.startScreencast", {"format": "jpeg", "quality": 95, **size})

    async def _send(self, method: str, params: dict[str, Any]) -> None:
        """Tell the browser something in its own protocol."""
        await cast("Any", self._session).send(method, params)

    def _keep(self, event: dict[str, Any]) -> None:
        """Keep a frame with its time, and ask for the next."""
        path = self._folder / f"{len(self._frames):06d}.jpg"
        path.write_bytes(base64.b64decode(event["data"]))
        self._frames.append((path, float(event["metadata"]["timestamp"])))
        told = self._send("Page.screencastFrameAck", {"sessionId": event["sessionId"]})
        asyncio.ensure_future(told)  # noqa: RUF006 - nobody waits for it

    @property
    def now(self) -> float:
        """The time since it began, in seconds."""
        return time.time() - self._began

    def mark(self, name: str, at: float | None = None) -> float:
        """Note when something happened.

        Args:
            name: What happened.
            at: When, by `time.time()`; now if not given.
        """
        self.marks[name] = round((at if at is not None else time.time()) - self._began, 3)
        return self.marks[name]

    async def wait_until(self, moment: float) -> None:
        """Let the page go on until a moment of the film."""
        await asyncio.sleep(max(moment - self.now, 0))

    async def point(self, x: float, y: float, seconds: float = 0.6) -> None:
        """Move the pointer, gently."""
        from_x, from_y = self._pointer
        steps = max(round(seconds * 40), 1)
        began = self.now
        for step in range(1, steps + 1):
            share = step / steps
            eased = share * share * (3 - 2 * share)
            await self.page.mouse.move(from_x + (x - from_x) * eased, from_y + (y - from_y) * eased)
            await self.wait_until(began + seconds * share)
        self._pointer = (x, y)

    async def point_at(
        self, text: str, seconds: float = 0.6, *, role: str | None = None, left: bool = False
    ) -> None:
        """Move the pointer to something on the page.

        Args:
            text: Its words, or its name when a role is given.
            seconds: How long the pointer takes.
            role: The role of a control.
            left: Whether to rest just before its words, so that they can be read.
        """
        found = (
            self.page.get_by_role(cast("Any", role), name=text, exact=True)
            if role
            else self.page.get_by_text(text)
        )
        box = await found.first.bounding_box()
        if not box:
            msg = f'"{text}" is not on the page'
            raise RecordError(msg)
        if left:
            await self.point(box["x"] - 26, box["y"] + min(box["height"] * 0.6, 13), seconds)
        else:
            # On the edge of a button, so that its words can be read.
            x, y = box["x"] + box["width"] * 0.9, box["y"] + box["height"] * 0.8
            await self.point(x, y, seconds)

    async def press(self, name: str, seconds: float = 0.6) -> None:
        """Move the pointer to a button and press it."""
        await self.point_at(name, seconds, role="button")
        await self.page.mouse.down()
        await self.page.mouse.up()

    async def scroll(self, top: float, seconds: float) -> None:
        """Scroll the page gently until a place in it is near the top, with no line of it cut."""
        await self.page.evaluate("([top, ms]) => window.__scroll(top, ms)", [top, seconds * 1000])

    async def scroll_to(self, text: str, seconds: float, below: float = 40) -> None:
        """Scroll gently until some words are near the top.

        Args:
            text: The words.
            seconds: How long it takes.
            below: How far below the top they come to rest.
        """
        whole = self.page.get_by_text(text, exact=True)
        found = whole if await whole.count() else self.page.get_by_text(text)
        top = await found.first.evaluate(
            "(element) => element.getBoundingClientRect().top + window.scrollY"
        )
        await self.scroll(max(float(top) - below, 0), seconds)

    async def scroll_to_box(self, selector: str, seconds: float, below: float) -> None:
        """Scroll gently until a box of the page is near the top.

        Args:
            selector: What finds it.
            seconds: How long it takes.
            below: How far below the top it comes to rest.
        """
        box = self.page.locator(selector).first
        top = await box.evaluate("(box) => box.getBoundingClientRect().top + window.scrollY")
        await self.scroll(float(top) - below, seconds)

    async def expect_in_sight(self, **selectors: str) -> None:
        """See that some boxes of the page are in the window together, each of them whole.

        Args:
            selectors: What finds each, by the name to call it.

        Raises:
            RecordError: If one is not.
        """
        edges: dict[str, tuple[float, float]] = {}
        for name, selector in selectors.items():
            box = await self.page.locator(selector).first.bounding_box()
            if not box:
                msg = f"the {name} is not on the page"
                raise RecordError(msg)
            edges[name] = (box["y"], box["y"] + box["height"])
        if hidden := list_out_of_sight(edges, await self.page.evaluate("innerHeight")):
            msg = f"out of sight at {self.now:.1f} s: the {', the '.join(hidden)}"
            raise RecordError(msg)

    async def tell_cut(self) -> None:
        """Name what an edge of the picture cut in two while the page stood still."""
        for name, cut in (await self.page.evaluate("window.__cut")).items():
            if cut["ms"] >= CUT_MS:
                last = cut["last"] / 1000 - self._began
                print(f'CUT: "{name}" for {cut["ms"] / 1000:.1f} s, until {last:.1f} s', flush=True)

    async def end(self, out: Path) -> None:
        """Stop filming, and write the film and its marks.

        Args:
            out: The film. The marks go beside it.

        Raises:
            RecordError: If nothing was filmed.
        """
        last = self.now
        await self._send("Page.stopScreencast", {})
        await self.tell_cut()
        if not self._frames:
            msg = f"nothing was filmed for {out.name}"
            raise RecordError(msg)
        lines = ["ffconcat version 1.0"]
        # The first frame stands from the start, though it came a moment later.
        times = [0.0, *(max(at - self._began, 0.0) for _, at in self._frames[1:]), last]
        for (path, _), start, stop in zip(self._frames, times, times[1:], strict=False):
            lines += [f"file '{path}'", f"duration {max(stop - start, 0.001):.6f}"]
        lines.append(f"file '{self._frames[-1][0]}'")
        plan = self._folder / "frames.txt"
        plan.write_text("\n".join(lines) + "\n", encoding="utf-8")
        width, height = STAGE
        fit = f"scale={width}:{height}:force_original_aspect_ratio=decrease:out_range=tv"
        filters = f"fps={FILM_FPS},{fit},pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p"
        await asyncio.to_thread(
            subprocess.run,
            [
                *("ffmpeg", "-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(plan)),
                *("-vf", filters, "-c:v", "libx264", "-preset", "veryfast", "-crf", "12"),
                *("-g", str(FILM_FPS), str(out)),
            ],
            check=True,
        )
        write_marks(out.with_suffix(".marks"), self.marks)
        print(f"{out.name}: {last:.1f} s, {len(self._frames)} frames", flush=True)


@asynccontextmanager
async def open_film(browser: Browser, work: Path, name: str) -> AsyncGenerator[Film]:
    """Open a page of its own to film, and write the film once the walk is over."""
    folder = work / "frames" / name
    shutil.rmtree(folder, ignore_errors=True)
    folder.mkdir(parents=True)
    out = work / "screens" / f"{name}.mp4"
    out.parent.mkdir(exist_ok=True)
    context = await browser.new_context(no_viewport=True, color_scheme="light", locale="en-GB")
    await context.add_init_script(path=IN_PAGE)
    page = await context.new_page()
    page.on("pageerror", lambda error: print(f"{name}: the page failed: {error}", file=sys.stderr))
    film = Film(page, await context.new_cdp_session(page), folder)
    try:
        yield film
        await film.end(out)
    except Exception:
        seen = " | ".join((await page.locator("body").inner_text()).split("\n"))
        print(f"{name} stopped at {film.now:.1f} s, on: {seen}", file=sys.stderr)
        raise
    finally:
        await context.close()
    shutil.rmtree(folder)


class Transcriber:
    """Stands in for AssemblyAI: sends each word of the script once the made voice has said it."""

    def __init__(self, answer: list[Spoken]) -> None:
        """Prepare the words.

        Args:
            answer: The answer as it is said, on the clock of the video.
        """
        self._words = [
            (word, *times)
            for each in answer
            for word, times in zip(each.sentence.text.split(), each.words, strict=True)
        ]
        self._first = answer[0].sentence.start
        self._heard = 0.0
        self._shift: float | None = None
        self._sent = 0
        self._ahead = math.inf
        self.sounds: list[np.ndarray] = []

    @property
    def first_sound_at(self) -> float | None:
        """When the page heard the first word, by `time.time()`, or None before it has.

        A sound comes here a little after the page has heard it, and some come later than others.
        The one that took least tells best how the two clocks stand to each other.
        """
        return None if self._shift is None else self._ahead + self._shift + self._first

    def open(self, socket: WebSocketRoute) -> None:
        """Answer the page's socket."""
        socket.on_message(lambda message: self._take(socket, message))
        socket.send(json.dumps({"type": "Begin", "id": "stand-in", "expires_at": 0}))

    def _take(self, socket: WebSocketRoute, message: str | bytes) -> None:
        """Take a sound of the microphone, or the end of the answer."""
        if isinstance(message, str):
            if json.loads(message)["type"] == "Terminate":
                self._tell(socket, is_over=True)
                socket.send(json.dumps({"type": "Termination"}))
            return
        samples = np.frombuffer(message, "<i2").astype(np.float32) / 32_768
        self.sounds.append(samples)
        if self._shift is None and float(np.sqrt(np.mean(samples**2))) > 0.01:
            loud = int(np.flatnonzero(np.abs(samples) > 0.01)[0]) / 16_000
            # The first word is the script's at this moment, so the two clocks are known.
            self._shift = self._heard + loud - self._first
        self._heard += len(samples) / 16_000
        self._ahead = min(self._ahead, time.time() - self._heard)
        said = self._count_said()
        if said > self._sent:
            self._sent = said
            self._tell(socket, is_over=False)

    def _count_said(self) -> int:
        """Count the words that have come by now."""
        if self._shift is None:
            return 0
        now = self._heard - self._shift - WORD_DELAY
        return sum(end <= now for _, _, end in self._words)

    def _tell(self, socket: WebSocketRoute, *, is_over: bool) -> None:
        """Send the words so far, as one turn."""
        shift = self._shift or 0.0
        words = [
            {
                "text": word,
                "start": round((start + shift) * 1000),
                "end": round((end + shift) * 1000),
                "word_is_final": True,
            }
            for word, start, end in self._words[: self._sent]
        ]
        turn = {"type": "Turn", "turn_order": 0, "turn_is_formatted": is_over}
        socket.send(json.dumps({**turn, "end_of_turn": is_over, "words": words}))


async def film_interview(
    browser: Browser, work: Path, script: Script, answer: list[Spoken]
) -> None:
    """Walk one interview, from the set-up to the review of its first answer."""
    transcriber = Transcriber(answer)
    async with open_film(browser, work, "interview") as film:
        page = film.page
        await page.route_web_socket(lambda url: TRANSCRIBER in url, transcriber.open)
        await page.goto(film.address)
        await page.get_by_role("button", name="Start with my job post").click()
        await page.get_by_role("checkbox", name="Microphone").check()
        await page.get_by_role("button", name="Agree and continue").click()
        await page.get_by_role("heading", name="Set-up").wait_for()
        await asyncio.sleep(0.5)
        await film.scroll(0, 0)
        await film.begin()
        await film.point(*ASIDE, 0.1)
        await asyncio.sleep(0.5)

        await film_set_up(film, read_pasted())
        await film_answer(film, transcriber, answer)

        await page.get_by_text("A better answer").first.wait_for()
        await film.scroll(0, 0)
        await film.point(*ASIDE, 0.2)
        await asyncio.sleep(0.4)
        await show_review(film, script)
        for name, at in (await page.evaluate("window.__noted")).items():
            film.mark(name, at / 1000)
        see_review_is_late(script, film.marks)
    write_sound(work / "sent-by-page.wav", Sound(np.concatenate(transcriber.sounds), 16_000))


def see_review_is_late(script: Script, marks: dict[str, float]) -> None:
    """See that beat 4 shows nothing of the review, which has another label in the head band.

    Args:
        script: The script.
        marks: The marks of the interview, with when the review was written.

    Raises:
        RecordError: If the review was written before beat 4 is over.
    """
    ends = next(beat.end for beat in script.beats if beat.number == 4)
    early = marks["answer"] + ends - ANSWER_FROM - marks["written"]
    if early > 0:
        msg = f"the review was there {early:.2f} s before the end of beat 4"
        raise RecordError(msg)


async def film_set_up(film: Film, pasted: tuple[str, str]) -> None:
    """Paste the job post and the notes, look at the questions and start the interview."""
    page = film.page
    post = film.mark("post")
    await asyncio.sleep(0.4)
    await film.scroll_to("Text of the job post", 0.7, 12)
    await film.point_at("Text of the job post", 0.5, role="textbox")
    await page.get_by_label("Text of the job post").fill(pasted[0])
    await film.wait_until(post + 3.4)
    await film.scroll_to("Notes on your work", 0, 12)
    await film.point(*ASIDE, 0.05)
    film.mark("notes")
    await asyncio.sleep(0.4)
    await film.point_at("Notes on your work", 0.5, role="textbox")
    await page.get_by_label("Notes on your work").fill(pasted[1])
    await film.wait_until(film.marks["notes"] + 2.6)
    await film.press("Write my questions", 0.5)

    await page.get_by_text("Your questions are ready.").wait_for()
    await film.scroll(0, 0)
    await film.point(*ASIDE, 0.2)
    await asyncio.sleep(0.3)
    questions = film.mark("questions")
    await film.wait_until(questions + 3.0)
    await film.scroll(340, 1.4)
    await film.wait_until(questions + 8.2)
    await film.press("Start the interview", 0.6)


async def film_answer(film: Film, transcriber: Transcriber, answer: list[Spoken]) -> None:
    """Hear the question out, answer it and press "Done", with every mark the cut needs."""
    page = film.page
    await page.get_by_role("button", name="Stop the voice").wait_for()
    await film.scroll_to("Tell me about a slow page", 0, 24)
    asked = film.mark("asked")
    await film.point(*ASIDE, 0.3)
    await film.wait_until(asked + 6.9)
    await film.press("Start my answer", 0.6)
    pressed = film.mark("pressed")
    await asyncio.sleep(0.4)
    # From above the place of the nudge to below "Done": all that changes during the answer.
    await film.scroll_to_box(".nudge", 0.8, 38)
    await film.point(*ASIDE, 0.5)
    while transcriber.first_sound_at is None:
        await asyncio.sleep(0.02)
        if film.now > pressed + 10:
            raise RecordError("the page sent no sound of the made microphone")
    await film.wait_until(pressed + 40)
    first = film.mark("first-sound", transcriber.first_sound_at)
    await film.wait_until(first + DONE_AT - answer[0].sentence.start - 0.6)
    await film.press("Done", 0.55)
    film.mark("done")
    # The video lays the first word at its time in the script, and the picture goes with it.
    first = transcriber.first_sound_at - answer[0].sentence.start
    film.mark("answer", first + ANSWER_FROM)


async def show_review(film: Film, script: Script) -> None:
    """Move down the review with the voice-over of beat 5."""
    begun = film.mark("review")
    beat = next(beat for beat in script.beats if beat.number == 5)
    says = [each.start - beat.start for each in script.voice_over if each.beat == beat.number]
    # When, which words come near the top, how far below it, and how long the way there takes.
    stops = (
        (says[1] - 0.3, "What worked and what was missing", 12, 0.8),
        (says[1] + 1.8, "This was missing", 170, 0.8),
        (says[2] - 0.1, "A better answer", 12, 0.8),
        (says[3] - 0.3, "So I changed the list", 90, 1.0),
        (says[4] - 0.4, "Missing, for you to add", 200, 1.0),
        (says[5] - 0.4, "Delivery", 12, 0.9),
        (says[5] + 3.0, "Pauses", 12, 0.9),
    )
    for at, words, below, seconds in stops:
        await film.wait_until(begun + at)
        await film.scroll_to(words, seconds, below)
    await film.wait_until(begun + beat.end - beat.start + 0.5)


def read_pasted(path: Path = SCRIPT) -> tuple[str, str]:
    """Read the job post and the notes that the script says are pasted."""
    pasted = path.read_text(encoding="utf-8").partition("## What is pasted")[2].split("```")
    return pasted[1].strip(), pasted[3].strip()


async def film_first_page(browser: Browser, work: Path) -> None:
    """Open the first page and let its example play, as in beat 2.

    The example's label stays in sight while the nudge shows, and the page does not rest with its
    answer in sight and its label out of it.
    """
    async with open_film(browser, work, "first-page") as film:
        await film.begin()
        await film.page.goto(film.address)
        await film.page.get_by_role("button", name="Watch the sample").wait_for()
        shown = await film.page.evaluate("window.__noted['shown']")
        begun = film.mark("start", shown / 1000 + 0.05)
        await film.scroll(0, 0)
        await film.wait_until(begun + 4.4)
        await film.scroll_to_box(".prepared-label", 1.0, 8)
        await film.page.locator(".nudge-line").wait_for()
        await film.expect_in_sight(label=".prepared-label", nudge=".nudge")
        await film.page.locator(".nudge-line").wait_for(state="detached")
        await film.expect_in_sight(label=".prepared-label", nudge=".nudge")
        await film.wait_until(begun + 17.4)
        # The answer leaves the picture with its label, and so does the empty card below it.
        await film.scroll_to_box(".landing .actions", 0.9, 12)
        await film.point_at("Start with my job post", 0.6, role="button")
        await film.wait_until(begun + 21)
        for name, at in (await film.page.evaluate("window.__noted")).items():
            film.mark(name, at / 1000)


async def film_consent(browser: Browser, work: Path, script: Script) -> None:
    """Show where things go, the pointer at what the voice names, as in beat 7."""
    async with open_film(browser, work, "consent") as film:
        await film.page.goto(film.address)
        await film.page.get_by_role("button", name="Start with my job post").click()
        await film.page.get_by_text("Here is where your voice").wait_for()
        await film.scroll(0, 0)
        await film.begin()
        await film.point(*ASIDE, 0.1)
        await asyncio.sleep(0.4)
        begun = film.mark("start")
        beat = script.beats[-1]
        says = [each.start - beat.start for each in script.voice_over if each.beat == beat.number]
        await film.wait_until(begun + 0.2)
        await film.scroll_to("Your camera picture never", 0.5, 230)
        await film.point_at("Your camera picture never", 0.3, left=True)
        await film.wait_until(begun + says[1] - 0.3)
        await film.scroll_to("Here is where your voice", 0.6, 12)
        await film.point_at("Your voice goes to AssemblyAI", 0.4, left=True)
        await film.wait_until(begun + says[2] - 0.3)
        await film.scroll_to("The text of what you say", 0.6, 16)
        await film.point_at("Your words may be kept", 0.4, left=True)
        await film.wait_until(begun + says[2] + 1.7)
        await film.point_at("The text of what you say", 0.5, left=True)
        await film.wait_until(begun + says[3] - 0.1)
        await film.point_at("Firecrawl reads the page", 0.5, left=True)
        await film.wait_until(begun + 13.5)


async def film_last_page(browser: Browser, work: Path) -> None:
    """Show that there is no sign-up, and rest on the sample, as at the end of beat 7."""
    async with open_film(browser, work, "last-page") as film:
        await film.page.goto(film.address)
        await film.page.get_by_role("button", name="Watch the sample").wait_for()
        await film.scroll_to("There is no sign-up.", 0, 200)
        await film.begin()
        await film.point(40, 260, 0.1)
        await asyncio.sleep(0.4)
        begun = film.mark("start")
        await film.point_at("There is no sign-up.", 0.4, left=True)
        await film.wait_until(begun + 1.7)
        await film.scroll_to("Watch the sample", 0.8, 200)
        await film.point_at("Watch the sample", 0.5, role="button")
        await film.wait_until(begun + 5.2)


async def film_harness(browser: Browser, work: Path) -> None:
    """Show what the harness prints without a model, word for word, as large type."""
    command = ["node", "harness/run.ts"]
    done = subprocess.run(command, cwd=REPOSITORY, check=True, capture_output=True, text=True)
    (work / "harness.txt").write_text(done.stdout, encoding="utf-8")
    async with open_film(browser, work, "harness") as film:
        await film.page.set_content(
            "<style>body{margin:0;background:#171614;color:#f3f0ea}"
            "pre{box-sizing:border-box;height:324px;margin:2px 0;padding:0 16px;overflow:hidden;"
            "font:12.4px/18px 'DejaVu Sans Mono',monospace}</style><pre></pre>"
        )
        lines = [f"$ {' '.join(command)}", *done.stdout.splitlines()]
        # The line after the third pass is not in the shot.
        last = next(at for at, line in enumerate(lines) if line.startswith(("PASSED:", "FAILED:")))
        tops = [at for at, line in enumerate(lines) if line.startswith("Pass ")]
        pre = film.page.locator("pre")
        await pre.evaluate(
            "(pre, text) => { pre.textContent = text; }", "\n".join(lines[: last - 1])
        )
        await film.begin()
        await asyncio.sleep(0.4)
        begun = film.mark("start")
        # It moves by whole lines, as a terminal does, and rests on each pass.
        shown = 0
        for top, at, seconds in zip(tops, (2.6, 6.6, 13.0), (0.4, 1.5, 1.5), strict=True):
            begins = shown
            while shown < top:
                shown += 1
                await film.wait_until(begun + at + seconds * (shown - begins) / (top - begins))
                await pre.evaluate("(pre, line) => { pre.scrollTop = line * 18; }", shown)
        await film.wait_until(begun + 21)


@asynccontextmanager
async def serve(page: Path, ports: tuple[int, int]) -> AsyncGenerator[None]:
    """Serve the page and the backend in memory, and end them with this."""
    process = await asyncio.create_subprocess_exec(
        *("node", str(STAND), str(page), str(ports[0]), str(ports[1])),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        cwd=REPOSITORY,
    )
    if process.stdout is None or process.stdin is None:
        raise RecordError("the stand has no pipes")
    try:
        if (await process.stdout.readline()).strip() != b"ready":
            raise RecordError("the stand did not start")
        yield
    finally:
        process.stdin.close()
        await process.wait()


def write_microphone(work: Path, answer: list[Spoken]) -> Path:
    """Write what the microphone hears: the answer, from when it opens."""
    track = np.zeros(round((DONE_AT + 5) * FILM_RATE), np.float32)
    for each in answer:
        lay(track, each.sound, each.at)
    path = work / "microphone.wav"
    write_sound(path, Sound(track, FILM_RATE).cut(ANSWER_FROM + OPENING, DONE_AT + 5))
    return path


async def record(options: argparse.Namespace) -> None:
    """Record what was asked for."""
    script = read_script(options.script)
    work: Path = options.work
    answer = lay_answer(script, work / "takes", Listener(options.models, work / "heard"))
    microphone = write_microphone(work, answer)

    async def launch(
        playwright: Playwright, walk: Callable[[Browser], Awaitable[None]], scale: float
    ) -> None:
        browser = await playwright.chromium.launch(
            headless=True, executable_path=options.browser, args=list_flags(microphone, scale)
        )
        try:
            await walk(browser)
        finally:
            await browser.close()

    walks: dict[str, tuple[tuple[Callable[[Browser], Awaitable[None]], float], ...]] = {
        "interview": ((lambda browser: film_interview(browser, work, script, answer), SCALE),),
        "pages": (
            (lambda browser: film_first_page(browser, work), FIRST_PAGE_SCALE),
            (lambda browser: film_consent(browser, work, script), SCALE),
            (lambda browser: film_last_page(browser, work), SCALE),
            (lambda browser: film_harness(browser, work), SCALE),
        ),
    }
    async with serve(options.page, PORTS[options.what]), async_playwright() as playwright:
        for walk, scale in walks[options.what]:
            await launch(playwright, walk, scale)


def main(arguments: list[str] | None = None) -> int:
    """Record the screens.

    Args:
        arguments: The command line; the process's own by default.

    Returns:
        0 when they are recorded, and 1 with a sentence otherwise.
    """
    parser = argparse.ArgumentParser(description="Record the screens of the mock cut.")
    parser.add_argument("--script", type=Path, default=SCRIPT, help="the script")
    parser.add_argument("--work", type=Path, required=True, help="the folder that holds the takes")
    parser.add_argument("--page", type=Path, required=True, help="a build of the page")
    parser.add_argument("--models", type=Path, required=True, help="the recogniser's weights")
    parser.add_argument("--browser", type=Path, help="a Chromium; Playwright's own by default")
    parser.add_argument("what", choices=("interview", "pages"))
    options = parser.parse_args(arguments)
    try:
        asyncio.run(record(options))
    except RecordError as error:
        print(f"record: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
