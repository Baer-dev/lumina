"""The polite question: "is there a newer me?"

Runs ONLY when the person's update-check toggle is on (ships off). One GET
to a tiny public JSON file, one comparison, and a state the Settings room
can whisper from. Failure of any kind = silence — a broken check on an
optional feature must never generate an error a person sees.

Sends: nothing but the HTTP request itself. No identifiers, no telemetry.
The toggle copy promises "one anonymous question" — this file keeps it.
"""

import json
import threading
import urllib.request

from version import VERSION

# The public truth file — updated as the last step of every release.
VERSION_URL = ("https://raw.githubusercontent.com/"
               "baer-dev/lumina-releases/main/version.json")
TIMEOUT_S = 4

_state_lock = threading.Lock()
_state = {
    "checked": False,        # has a check completed this session?
    "update_available": False,
    "current": VERSION,
    "latest": None,
    "url": None,             # where humans go — the Gumroad page
    "note": None,            # optional one-liner from the release
}


def _parse(v: str) -> tuple:
    """'1.2.3' -> (1, 2, 3). Anything unparseable -> (0,) so a malformed
    remote version can never claim to be newer than a real local one."""
    try:
        return tuple(int(p) for p in str(v).strip().split("."))
    except Exception:
        return (0,)


def get_state() -> dict:
    with _state_lock:
        return dict(_state)


def _check():
    try:
        req = urllib.request.Request(
            VERSION_URL, headers={"User-Agent": "lumina-update-check"})
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        latest = str(data.get("version", "")).strip()
        newer = _parse(latest) > _parse(VERSION)
        with _state_lock:
            _state.update({
                "checked": True,
                "update_available": newer,
                "latest": latest or None,
                "url": data.get("url"),
                "note": data.get("note"),
            })
        if newer:
            print(f"[lumina] a newer Lumina exists (v{latest}) — "
                  "whispering in Settings")
    except Exception:
        # Silence, deliberately: no state change, no error surfaced.
        pass


def check_in_background():
    threading.Thread(target=_check, daemon=True).start()
