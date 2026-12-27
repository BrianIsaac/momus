"""Have the made voice read the script, a take for each sentence.

    uv run python -m film.voice --takes DIR --key-file FILE

The voice is Featherless's `POST /v1/audio/speech` with `ResembleAI/chatterbox-turbo`. It is sent
sentences of the script and nothing else. The key is read from the line `FEATHERLESS_API_KEY=` of
the file, held in this process, and neither printed nor written. A take that is there already is
kept, unless it is asked for again by name or with `--fresh`.
"""

import argparse
import sys
import time
from http import HTTPStatus
from pathlib import Path
from typing import Final

import httpx

from film.script import SCRIPT, Script, read_script

SPEECH_URL: Final = "https://api.featherless.ai/v1/audio/speech"
SPEECH_MODEL: Final = "ResembleAI/chatterbox-turbo"
SPEECH_VOICE: Final = "default"
KEY_NAME: Final = "FEATHERLESS_API_KEY"
CAMERA_OFF: Final = "camera-off"
"""The take of what the last sentence of beat 5 becomes without a camera."""
TRIES: Final = 3


class VoiceError(RuntimeError):
    """There is no take; the message says why, and holds no key."""


def list_takes(script: Script) -> dict[str, str]:
    """List what the voice has to say.

    Args:
        script: The script.

    Returns:
        The words, by the name of the take: every sentence once, and the last sentence of beat 5 as
        it stands and as it is without a camera. Beat 1 plays the takes of beat 4.
    """
    takes = {each.name: each.text for each in (*script.voice_over, *script.answer)}
    return takes | {CAMERA_OFF: script.camera_off}


def read_key(path: Path) -> str:
    """Read the key into this process.

    Args:
        path: A file with a line `FEATHERLESS_API_KEY=`.

    Returns:
        The key.

    Raises:
        VoiceError: If it is not there.
    """
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError as error:
        msg = f"the key file cannot be read: {error.strerror}"
        raise VoiceError(msg) from None
    for line in lines:
        name, _, value = line.partition("=")
        if name.strip().removeprefix("export ").strip() == KEY_NAME and value.strip():
            return value.strip().strip("\"'")
    msg = f"the key file has no line {KEY_NAME}="
    raise VoiceError(msg)


def fetch_take(client: httpx.Client, text: str) -> bytes:
    """Ask for one take, and ask again when the service fails.

    Args:
        client: The connection, which holds the key.
        text: The sentence.

    Returns:
        The sound, as a WAV file.

    Raises:
        VoiceError: If no sound came of any try.
    """
    body = {"model": SPEECH_MODEL, "input": text, "voice": SPEECH_VOICE}
    why = ""
    for turn in range(TRIES):
        time.sleep(2 * turn)
        try:
            reply = client.post(SPEECH_URL, json=body)
        except httpx.HTTPError as error:
            why = type(error).__name__
            continue
        if reply.status_code == HTTPStatus.OK and reply.content.startswith(b"RIFF"):
            return reply.content
        why = f"HTTP {reply.status_code}"
        if reply.status_code < HTTPStatus.INTERNAL_SERVER_ERROR:
            break
    msg = f"the voice gave no take: {why}"
    raise VoiceError(msg)


def main(arguments: list[str] | None = None) -> int:
    """Fetch the takes that are not there yet.

    Args:
        arguments: The command line; the process's own by default.

    Returns:
        0 when every take is there, and 1 with a sentence otherwise.
    """
    parser = argparse.ArgumentParser(description="Have the made voice read the script.")
    parser.add_argument("--script", type=Path, default=SCRIPT, help="the script")
    parser.add_argument("--takes", type=Path, required=True, help="the folder for the takes")
    parser.add_argument("--key-file", type=Path, required=True, help=f"has a line {KEY_NAME}=")
    parser.add_argument("--fresh", action="store_true", help="ask for every take again")
    parser.add_argument("names", nargs="*", help="takes to ask for again, such as voice-07")
    options = parser.parse_args(arguments)
    takes = list_takes(read_script(options.script))
    if unknown := set(options.names) - set(takes):
        print(f"voice: there is no take {', '.join(sorted(unknown))}", file=sys.stderr)
        return 1
    options.takes.mkdir(parents=True, exist_ok=True)
    wanted = [
        name
        for name in takes
        if options.fresh or name in options.names or not (options.takes / f"{name}.wav").is_file()
    ]
    try:
        headers = {"Authorization": f"Bearer {read_key(options.key_file)}"}
        with httpx.Client(timeout=180, headers=headers) as client:
            for name in wanted:
                (options.takes / f"{name}.wav").write_bytes(fetch_take(client, takes[name]))
                print(f"{name}: {takes[name]}", flush=True)
    except VoiceError as error:
        print(f"voice: {error}", file=sys.stderr)
        return 1
    print(f"{len(wanted)} takes fetched, {len(takes) - len(wanted)} kept")
    return 0


if __name__ == "__main__":
    sys.exit(main())
