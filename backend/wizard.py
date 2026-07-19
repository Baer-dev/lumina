"""Wizard — the plumbing behind the first handshake.

The wizard's job is to get a stranger from "installed" to "alive, named,
charming" — and the install IS the first lesson. Nothing here hides the
machinery; it makes the machinery unintimidating. This module is the
detection-and-download half (the plumbing). The birth (name, vibe, purpose,
the Meet moment) lives in the frontend and writes settings.

Three principles, inherited from the scope doc's north star:
- DETECT, don't interrogate. If Ollama is already there, say so and skip
  ahead. If models are already downloaded, offer them.
- SHOW the whole shelf, gray out what doesn't fit, and say why. A hidden
  option teaches nothing; a grayed card with an honest reason teaches the
  hardware-model relationship in one glance.
- NARRATE the download. The wait is real; spend it on teaching and bonding,
  not a bare progress bar.
"""

import json
import os
import shutil
import threading
import urllib.request
from pathlib import Path

OLLAMA_URL = "http://127.0.0.1:11434"

# --- The brain shelf ----------------------------------------------------------
# Curated like the voices: a shelf, not a catalog. Sizes are approximate and
# stated honestly. min_ram runs it; comfy_ram runs it WELL — between the two
# is "fits, but it's a tight squeeze" (the developer's phrase, kept verbatim in the UI).
# NOTE: the third slot is PROVISIONAL pending audition — swapping the tag is
# a one-line change, the mechanics don't care.
BRAINS = [
    {
        "id": "llama3.2:3b",
        "label": "The Starter",
        "blurb": "Quick and capable — great first brain.",
        "download_gb": 2.0,
        "vram_needed_gb": 2.5,   # fits fully on-card at this size
        "min_ram_gb": 4,
        "comfy_ram_gb": 8,
    },
    {
        "id": "llama3.1:8b",
        "label": "The All-Rounder",
        "blurb": "Noticeably smarter; thinks a little longer.",
        "download_gb": 4.9,
        "vram_needed_gb": 5.5,
        "min_ram_gb": 8,
        "comfy_ram_gb": 16,
    },
    {
        "id": "qwen2.5:14b",  # PROVISIONAL — audition before ship
        "label": "The Big Brain",
        "blurb": "The deep thinker — for stronger computers.",
        "download_gb": 9.0,
        "vram_needed_gb": 10.0,
        "min_ram_gb": 16,
        "comfy_ram_gb": 24,
    },
]

DISK_HEADROOM_GB = 1.0  # a download that fills the disk to the brim helps no one


# --- Detection (stdlib only — simple domains get simple tools) -----------------

def probe_ollama(timeout: float = 1.5) -> dict:
    """Is Ollama alive, and what does it already know? One GET, short timeout,
    graceful no. Detection over interrogation."""
    try:
        with urllib.request.urlopen(f"{OLLAMA_URL}/api/tags", timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8"))
        models = [
            {"name": m.get("name", ""), "size_gb": round(m.get("size", 0) / 1e9, 1)}
            for m in data.get("models", [])
        ]
        return {"installed": True, "models": models}
    except Exception:
        # Not running or not installed — the wizard can't tell the difference
        # from here, and doesn't need to: either way the person needs the
        # Ollama step, and the poll after their install settles it.
        return {"installed": False, "models": []}


def _vram_gb() -> float | None:
    """Total memory on an NVIDIA graphics card, if one (and its driver) is
    present. Silent None otherwise — most granny machines have no dGPU and
    run brains on the CPU, which is normal, not a warning."""
    try:
        import subprocess

        kwargs = {}
        if os.name == "nt":
            # The frozen app has no console (console=False), so a child
            # process would get its OWN console — a terminal flashing at the
            # person every time Settings opens. This flag runs it windowless.
            kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        out = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.total", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=3, **kwargs,
        )
        if out.returncode == 0 and out.stdout.strip():
            # First GPU is the one Ollama will reach for.
            mib = float(out.stdout.strip().splitlines()[0])
            return round(mib / 1024, 1)
    except Exception:
        pass
    return None


def hardware() -> dict:
    """Total RAM, free disk, and (when present) graphics-card memory — best
    effort, honest about failure. Windows via ctypes (no new dependencies for
    a simple domain); POSIX fallback for dev.

    RAM is reported in the units it's SOLD in (binary GB, rounded to the
    whole number on the box): a "64 GB" machine reads 64, not 68.7 — and a
    real 8 GB machine, which reports ~7.9 after hardware reservations, still
    rounds to the 8 its owner knows it has, so the shelf's verdicts judge
    the machine its owner actually bought."""
    ram_gb = None
    try:
        if os.name == "nt":
            import ctypes

            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
            ram_gb = round(stat.ullTotalPhys / (1024 ** 3))
        else:
            ram_gb = round(
                os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / (1024 ** 3)
            )
    except Exception:
        pass  # ram_gb stays None; the shelf will say so rather than guess

    free_disk_gb = None
    try:
        # Ollama keeps models under the user's home — measure that drive.
        free_disk_gb = round(shutil.disk_usage(Path.home()).free / 1e9, 1)
    except Exception:
        pass

    return {"ram_gb": ram_gb, "free_disk_gb": free_disk_gb, "vram_gb": _vram_gb()}


def shelf(hw: dict | None = None) -> list[dict]:
    """The brain cards, each with an honest three-state fit verdict:
      fits  — comfortable
      tight — runs, but "it's a tight squeeze": slower thinking, and other
              apps may feel it while she thinks
      too_big — doesn't fit; the card stays VISIBLE with the reason, because
              a grayed card teaches what a hidden one can't
    If hardware detection failed, fit is "unknown" and the UI says so —
    never a silent guess."""
    hw = hw or hardware()
    ram = hw.get("ram_gb")
    disk = hw.get("free_disk_gb")

    cards = []
    for brain in BRAINS:
        card = dict(brain)
        if ram is None:
            card["fit"] = "unknown"
        elif ram < brain["min_ram_gb"]:
            card["fit"] = "too_big"
        elif ram < brain["comfy_ram_gb"]:
            card["fit"] = "tight"
        else:
            card["fit"] = "fits"
        card["ram_gb"] = ram
        # The GPU verdict is about SPEED, never about fitting at all: a brain
        # fully inside the graphics card flies; one that spills runs on the
        # main processor, slower. No GPU detected = no verdict — CPU is the
        # normal case, not a warning.
        vram = hw.get("vram_gb")
        if vram is None:
            card["gpu_fit"] = None
        elif vram >= brain["vram_needed_gb"]:
            card["gpu_fit"] = "full"
        else:
            card["gpu_fit"] = "partial"
        card["vram_gb"] = vram
        need = brain["download_gb"] + DISK_HEADROOM_GB
        card["disk_ok"] = None if disk is None else disk >= need
        card["disk_needed_gb"] = round(need, 1)
        card["disk_free_gb"] = disk
        cards.append(card)
    return cards


# --- The pull manager -----------------------------------------------------------
# One download at a time, progress readable by polling. The ollama library is
# already a dependency (chat uses it); its streaming pull does the real work
# in a thread, and the wizard's UI narrates what it reads here.

_pull_lock = threading.Lock()
_pull_cancel = threading.Event()
_pull_thread: threading.Thread | None = None
_pull: dict = {
    "status": "idle",       # idle | pulling | done | error
    "brain": None,
    "completed_gb": 0.0,
    "total_gb": 0.0,
    "detail": "",           # ollama's own status line ("pulling manifest", ...)
    "error": None,
}


# Memory's fingerprint maker (~274MB). Every brain pull brings it along if
# missing — found on the VM (7/11), where a fresh machine had a memory system
# that 404'd on every extraction, because this model had only ever existed on
# the dev box. Invisible dependencies are the ones that ship broken.
EMBED_MODEL = "nomic-embed-text"


_embed_lock = threading.Lock()
_embed_pulling = False


def ensure_embedder() -> None:
    """Memory's filing system, guaranteed from EVERY door — not just the pull
    chain. The VM (7/11, run 3) proved the hole: interrupt after the brain
    lands but before the embedder does, relaunch, and the shelf's installed
    badge skips pulling forever — memory 404s for life. Same story for
    anyone arriving with their own Ollama models. Called at wizard
    completion, at startup on installed machines, and on first embed
    failure. Background thread; waits briefly for Ollama; idempotent."""
    global _embed_pulling

    def _worker():
        global _embed_pulling
        try:
            import time as _t
            for _ in range(20):  # Ollama may still be starting — wait up to ~60s
                probe = probe_ollama()
                if probe.get("installed"):
                    break
                _t.sleep(3)
            else:
                return
            names = {m["name"] for m in (probe.get("models") or [])}
            if any(nm.startswith(EMBED_MODEL) for nm in names):
                return
            print(f"[lumina] fetching her memory's filing system ({EMBED_MODEL}) in the background")
            import ollama
            for _ in ollama.pull(EMBED_MODEL, stream=True):
                pass
            print("[lumina] her memory's filing system has arrived")
        except Exception as e:
            print(f"[lumina] background embedder fetch failed: {e}")
        finally:
            with _embed_lock:
                _embed_pulling = False

    with _embed_lock:
        if _embed_pulling:
            return
        _embed_pulling = True
    threading.Thread(target=_worker, daemon=True).start()


def _run_pull(brain_id: str):
    global _pull
    try:
        import ollama

        def _stream_one(model_id: str) -> bool:
            """Pull one model into ollama; False means cancelled."""
            for chunk in ollama.pull(model_id, stream=True):
                if _pull_cancel.is_set():
                    # Breaking out closes the stream; ollama keeps the partial
                    # layers, so a re-pull later resumes instead of restarting.
                    with _pull_lock:
                        _pull["status"] = "cancelled"
                        _pull["detail"] = "cancelled"
                    return False
                status = chunk.get("status", "") if isinstance(chunk, dict) else getattr(chunk, "status", "")
                total = chunk.get("total") if isinstance(chunk, dict) else getattr(chunk, "total", None)
                completed = chunk.get("completed") if isinstance(chunk, dict) else getattr(chunk, "completed", None)
                with _pull_lock:
                    _pull["detail"] = status or _pull["detail"]
                    if total:
                        _pull["total_gb"] = round(total / 1e9, 2)
                    if completed:
                        _pull["completed_gb"] = round(completed / 1e9, 2)
            return True

        if not _stream_one(brain_id):
            return
        # The brain has landed — now the memory's fingerprint maker, if this
        # machine doesn't have it yet. Cancelling mid-way is safe: the next
        # brain pull (any brain) re-chains it.
        installed = {m["name"] for m in (probe_ollama().get("models") or [])}
        if not any(name.startswith(EMBED_MODEL) for name in installed):
            with _pull_lock:
                _pull["detail"] = "her memory's filing system"
            if not _stream_one(EMBED_MODEL):
                return
        with _pull_lock:
            _pull["status"] = "done"
            _pull["detail"] = "ready"
    except Exception as e:
        with _pull_lock:
            _pull["status"] = "error"
            _pull["error"] = str(e)


def start_pull(brain_id: str) -> dict:
    """Begin downloading a brain. Refuses unknown brains — the shelf is the
    menu. Asking for the brain already in flight just returns the truth
    about it; asking for a DIFFERENT brain winds the old pull down first
    (the back button's honest path — a changed mind must actually change
    the download, never silently keep the old one)."""
    global _pull_thread
    if brain_id not in {b["id"] for b in BRAINS}:
        raise ValueError(f"'{brain_id}' isn't on the shelf.")

    with _pull_lock:
        busy = _pull["status"] == "pulling"
        same = _pull["brain"] == brain_id
    if busy and same:
        return pull_status()  # still arriving; nothing to change
    if busy:
        _pull_cancel.set()
        t = _pull_thread
        if t is not None:
            t.join(timeout=8)
        if pull_status()["status"] == "pulling":
            raise ValueError(
                "The previous download is still winding down — try again in a moment."
            )

    _pull_cancel.clear()
    with _pull_lock:
        _pull.update(
            status="pulling", brain=brain_id, completed_gb=0.0,
            total_gb=0.0, detail="starting", error=None,
        )
    _pull_thread = threading.Thread(target=_run_pull, args=(brain_id,), daemon=True)
    _pull_thread.start()
    return pull_status()


def pull_status() -> dict:
    with _pull_lock:
        return dict(_pull)


# --- The voice-and-ears prefetch ------------------------------------------------
# The wizard's voice chapter downloads EVERYTHING the trust panel's promise
# depends on: Kokoro's model + every voicepack (one snapshot of the repo —
# the packs beyond our six add ~20MB, cheaper than choosing), and hearing's
# faster-whisper model. Once all of it is cached, voice.py's offline latch
# engages and "nothing leaves this machine" is enforced from day one instead
# of true-after-first-use. The whisper repo is DERIVED from hearing's own
# constant, so the future quality dial changes one place and this follows.

KOKORO_REPO = "hexgrad/Kokoro-82M"

_voice_lock = threading.Lock()
_voice_thread: threading.Thread | None = None
_voice_fetch: dict = {
    "status": "idle",   # idle | fetching | done | error
    "phase": "",        # "her voice (~330MB)" | "her ears (~500MB)"
    "error": None,
}


def _whisper_repo() -> str:
    try:
        from tools.hearing import HEARING_MODEL
        size = HEARING_MODEL
    except Exception:
        size = "small"  # hearing's shipped default
    return f"Systran/faster-whisper-{size}"


def _already_voiced() -> bool:
    """True when the latch's own checklist is already satisfied — then the
    fetch is a no-op receipt, not a download."""
    try:
        from tools.voice import _everything_cached
        return _everything_cached()
    except Exception:
        return False


def voice_ready() -> bool:
    """Read-only: is everything voice-and-ears already on disk? The Settings
    voice section asks this BEFORE first playback, so the one-time download
    is always announced and chosen — never silently discovered."""
    return _already_voiced()


def _run_voice_fetch():
    global _voice_fetch
    try:
        from huggingface_hub import snapshot_download

        with _voice_lock:
            _voice_fetch["phase"] = "her voice (~330MB)"
        snapshot_download(KOKORO_REPO)
        with _voice_lock:
            _voice_fetch["phase"] = "her ears (~500MB)"
        snapshot_download(_whisper_repo())
        with _voice_lock:
            _voice_fetch["status"] = "done"
            _voice_fetch["phase"] = "ready"
        # The cache just became complete — latch offline NOW, so even a
        # mic-first next step makes zero requests. (The latch flips the
        # already-imported huggingface_hub too, so mid-process works.)
        try:
            from tools.voice import engage_offline_if_ready
            engage_offline_if_ready()
        except Exception as e:
            # Squeak, don't vanish (the Dead Door rule, 7/13): a silent
            # failure here would quietly skip the offline promise until the
            # next launch's latch door catches it.
            print(f"[lumina] offline latch skipped after voice fetch: {e}")
    except Exception as e:
        # The raw error (an HfHubHTTPError with an AWS trace ID, on the VM
        # 7/11) is developer soup — log it whole, show a human sentence.
        print(f"[lumina] voice fetch failed: {e}")
        with _voice_lock:
            _voice_fetch["status"] = "error"
            _voice_fetch["error"] = ("The internet hiccupped on the way to her "
                                     "voice — it happens. Tap Try again.")


def start_voice_fetch() -> dict:
    """Begin (or report on) the voice-and-ears prefetch. Already cached =
    instantly done; already fetching = the truth about the one in flight."""
    global _voice_thread
    with _voice_lock:
        if _voice_fetch["status"] == "fetching":
            return dict(_voice_fetch)
    if _already_voiced():
        with _voice_lock:
            _voice_fetch.update(status="done", phase="ready", error=None)
            return dict(_voice_fetch)
    with _voice_lock:
        _voice_fetch.update(status="fetching", phase="starting", error=None)
    _voice_thread = threading.Thread(target=_run_voice_fetch, daemon=True)
    _voice_thread.start()
    return voice_fetch_status()


def voice_fetch_status() -> dict:
    with _voice_lock:
        return dict(_voice_fetch)
