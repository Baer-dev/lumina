"""Voice — Lumina speaks. Kokoro-82M (Apache 2.0, fully local: after the
one-time model download, nothing leaves the machine — and that claim is
ENFORCED below, not just stated: once every model is cached, this module
flips HuggingFace into offline mode).

Architecture: WHOLE-CLIP synthesis. The complete WAV is built before a single
sample plays, and playback happens in the BROWSER (<audio> + blob) — so the
streaming-cutoff class (the AXIOM 2/3-message bug: a Python audio stream torn
down while chunks still queue) is structurally impossible here. The trade is
a beat of silence while she synthesizes; sentence-streaming is a parked
browser-side upgrade.

Curated presets: six voices, two accents, both registers — taste over
inventory (the same muscle as the personality presets). Voicepacks are ~0.5MB
each; the model itself is ~330MB, lazy-loaded on first use so startup stays
instant for people who never touch voice.

Unknown words: misaki's lexicon covers nearly all of English but not foreign
proper nouns (Trastevere, Siobhan). Those are SKIPPED, never guessed — a
confident mispronunciation is a small lie. The fix is teaching:
~/YourAI/pronunciations.json maps words to sounds, and word PACKS (the same
format) drop into ~/YourAI/pronunciations/ — all validated on load (see
pronunciations.py and PRONUNCIATION_GUIDE.md). There is NO espeak anywhere
in this app — the GPL fallback was removed after testing showed the lexicon
handles ~95% of real speech, and teaching covers the rest honestly.

Setup (one time, venv active):
    pip install kokoro soundfile

Network truth (what the trust panel promises, kept true here):
- FIRST voice use fetches the ~330MB Kokoro model from HuggingFace, and each
  voice fetches its ~0.5MB voicepack on ITS first use.
- Hearing (faster-whisper) shares the same HuggingFace cache for its model.
- Once the model, all six voicepacks, and hearing's model are cached, this
  module sets HF_HUB_OFFLINE and no request leaves the machine again. Until
  then it stays online so a first-time feature can still fetch what it needs.
"""

import io
import os
import re
from pathlib import Path

# The shelf. Keys are Kokoro voicepack ids; labels are for humans. Kokoro
# lang codes: 'a' = American English, 'b' = British English (derived from
# the pack prefix).
VOICES = {
    "af_heart":   {"label": "Heart",   "blurb": "Warm American — the flagship"},
    "af_sarah":   {"label": "Sarah",   "blurb": "Clear, friendly American"},
    "am_michael": {"label": "Michael", "blurb": "Easygoing American"},
    "am_adam":    {"label": "Adam",    "blurb": "Deeper American"},
    "bf_emma":    {"label": "Emma",    "blurb": "Gentle British"},
    "bm_george":  {"label": "George",  "blurb": "Steady British"},
}
DEFAULT_VOICE = "af_heart"

SAMPLE_TEXT = (
    "Hi there! This is how I sound. I can read your morning brief, "
    "or just chat — whatever the day needs."
)

# Speech shouldn't read markdown aloud ("asterisk asterisk important"), and a
# reply pasted full of code isn't listening material. Strip the marks, keep
# the words. Cap length so a pathological paste can't spin the CPU for a
# minute — the cap is generous enough for the longest brief.
MAX_CHARS = 4000

_pipelines: dict = {}  # lang_code -> KPipeline (lazy, cached)


# --- The offline latch --------------------------------------------------------
# huggingface_hub checks the network for updates even when a model is already
# cached — a harmless etag request, but "harmless request" is not the same as
# "no request", and the trust panel says NO request. So: once everything we
# could ever fetch is verifiably on disk, latch the whole process offline.
# The latch stays OPEN while anything is missing, because a first-time
# feature (a new voice, hearing's first transcription) must still be able to
# download its model. Offline mode reads purely from the cache — no timeout,
# no fallback, no packet.

def _hf_cache_dir() -> Path:
    """Where huggingface_hub keeps its cache, honoring its own env vars."""
    if os.environ.get("HF_HUB_CACHE"):
        return Path(os.environ["HF_HUB_CACHE"])
    if os.environ.get("HF_HOME"):
        return Path(os.environ["HF_HOME"]) / "hub"
    return Path.home() / ".cache" / "huggingface" / "hub"


def _everything_cached() -> bool:
    """True only when NOTHING could ever need the network again:
    the Kokoro model, all six voicepacks on the shelf, and hearing's
    faster-whisper model (it shares this cache — latching offline before its
    first download would break first-time transcription)."""
    hub = _hf_cache_dir()
    snaps = hub / "models--hexgrad--Kokoro-82M" / "snapshots"
    if not snaps.is_dir():
        return False
    names = {p.name for p in snaps.rglob("*")}
    if "config.json" not in names or not any(n.endswith(".pth") for n in names):
        return False  # the model itself
    if not all(f"{vid}.pt" in names for vid in VOICES):
        return False  # every voicepack on the shelf
    if not any(hub.glob("models--*faster-whisper*")):
        return False  # hearing's model
    return True


def _latch_offline():
    """Flip huggingface_hub into offline mode for this process. Respects an
    explicit user setting (setdefault), and also flips the already-imported
    module if hearing got to huggingface_hub first — the env var is only
    read at import time."""
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    if os.environ.get("HF_HUB_OFFLINE") != "1":
        return  # the user explicitly forced online mode; respect it
    try:
        import sys
        hub_module = sys.modules.get("huggingface_hub")
        if hub_module is not None:
            hub_module.constants.HF_HUB_OFFLINE = True
    except Exception:
        pass  # best effort — worst case is a cached etag request, not a failure


# --- The eviction shim --------------------------------------------------------
# Lumina ships with ZERO espeak (GPL eviction — see requirements.txt), but
# kokoro imports misaki.espeak unconditionally (pipeline.py line 5), and
# misaki.espeak imports espeakng_loader + phonemizer at module top. With the
# packages evicted, that chain would kill `from kokoro import KPipeline`
# before kokoro's own EspeakFallback try/except could decline gracefully.
# (Proven the hard way, 7/9: the DLL-rename test survived because the failure
# happened at library-LOAD time, inside the try/except; the uninstall fails
# at IMPORT time, outside it. Different failure classes.)

def _shim_absent_espeak():
    """Register empty stand-ins ONLY when the real packages are absent, so
    misaki.espeak imports cleanly and EspeakFallback construction fails
    INSIDE kokoro's try/except — kokoro then logs "EspeakFallback not
    Enabled: OOD words will be skipped", its officially supported mode and
    exactly Lumina's philosophy (skip, never guess; teach instead).

    The stubs contain nothing: no espeak, no GPL, no behavior. If the real
    packages ARE installed (a fork that accepts the GPL question), this
    function steps aside entirely and espeak works as kokoro intends."""
    import sys
    import types

    def _missing(name):
        try:
            __import__(name)
            return False
        except ImportError:
            return True

    if _missing("espeakng_loader") and "espeakng_loader" not in sys.modules:
        loader = types.ModuleType("espeakng_loader")
        loader.get_library_path = lambda: ""  # nothing to load, nothing tries
        loader.get_data_path = lambda: ""
        sys.modules["espeakng_loader"] = loader

    if _missing("phonemizer") and "phonemizer" not in sys.modules:
        phonemizer = types.ModuleType("phonemizer")
        backend = types.ModuleType("phonemizer.backend")
        espeak_mod = types.ModuleType("phonemizer.backend.espeak")
        wrapper = types.ModuleType("phonemizer.backend.espeak.wrapper")

        class EspeakWrapper:
            @classmethod
            def set_library(cls, path):
                cls.library_path = path

            @classmethod
            def set_data_path(cls, path):
                cls.data_path = path

        wrapper.EspeakWrapper = EspeakWrapper
        espeak_mod.wrapper = wrapper
        backend.espeak = espeak_mod
        phonemizer.backend = backend
        sys.modules["phonemizer"] = phonemizer
        sys.modules["phonemizer.backend"] = backend
        sys.modules["phonemizer.backend.espeak"] = espeak_mod
        sys.modules["phonemizer.backend.espeak.wrapper"] = wrapper


def engage_offline_if_ready() -> bool:
    """The latch's public door. Called from three places so 'fully offline
    forever' is enforced at EVERY path, not just voice's:
      1. backend startup (app.py) — covers a mic-first session, where whisper
         loads through huggingface_hub without voice ever creating a pipeline
      2. prefetch completion (wizard.py) — covers cache finishing mid-session
      3. each pipeline birth (below) — the original belt
    Returns whether the latch is engaged."""
    if _everything_cached():
        _latch_offline()
        return True
    return False


def _prep_text(text: str) -> str:
    t = str(text or "")
    t = re.sub(r"```.*?```", " Code block omitted. ", t, flags=re.S)
    t = re.sub(r"`([^`]*)`", r"\1", t)
    t = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", t)   # [label](url) -> label
    t = re.sub(r"[*_#>|]+", " ", t)
    t = re.sub(r"\s+", " ", t).strip()
    if len(t) > MAX_CHARS:
        t = t[:MAX_CHARS].rsplit(" ", 1)[0] + " … and a little more, in the text."
    return t


def _teach(pipeline, lang: str) -> dict:
    """Run every teaching file (packs, then the user's own words) into one
    pipeline's lexicon. Shared by first load (below) and relearn() so the
    two can never drift apart. Returns pronunciations.load_into's report."""
    import pronunciations
    return pronunciations.load_into(pipeline.g2p.lexicon, british=(lang == "b"))


def _pipeline_for(voice: str):
    lang = "b" if voice.startswith("b") else "a"
    if lang not in _pipelines:
        # Both of these must run BEFORE kokoro's import: the shim so the
        # import chain survives the espeak eviction, the latch because the
        # env var is read at huggingface_hub's import time.
        _shim_absent_espeak()
        engage_offline_if_ready()

        from kokoro import KPipeline  # lazy: the 330MB brain loads on first use
        # repo_id passed explicitly: same default kokoro would choose, minus
        # the WARNING it prints into every session's log when left implicit.
        pipeline = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")

        # Teach her any words the person has taught her. misaki's lexicon
        # knows most of English but not foreign proper nouns; rather than
        # GUESS at those (a confident mispronunciation is a small lie), she
        # stays quiet — and ~/YourAI/pronunciations.json is how you fill the
        # gaps with pronunciations YOU verified.
        try:
            report = _teach(pipeline, lang)
            for f in report["files"]:
                if f["learned"]:
                    print(f"[lumina] learned {f['learned']} pronunciation"
                          f"{'' if f['learned'] == 1 else 's'} from {f['file']}")
            for p in report["problems"]:
                print(f"[lumina] {p}")  # problems name their own file
        except Exception as e:
            # Never let a teaching file break the voice.
            print(f"[lumina] couldn't load pronunciations: {e}")

        _pipelines[lang] = pipeline
    return _pipelines[lang]


def relearn() -> dict:
    """Re-read every teaching file — the user's pronunciations.json AND all
    packs in ~/YourAI/pronunciations/ — into every voice already in memory.
    The no-restart path for BOTH tuning and pack installs: drop a pack in
    the folder, call this, the words are known.

    Two honest limits:
    - ADDS and OVERWRITES only. A word deleted from a file (or a whole pack
      removed) stays known until the next restart — the old entries already
      live inside the pipeline's dictionary and nothing points back at them.
    - The two accents validate against different alphabets, so with both
      loaded a word can take in one and be rejected in the other (ɾ exists
      in American, not British). The report shows each file's best case and
      the union of problems.
    """
    files: dict[str, int] = {}
    problems: list[str] = []
    pipelines = 0
    learned = 0
    for lang, pipeline in _pipelines.items():
        report = _teach(pipeline, lang)
        pipelines += 1
        learned = max(learned, report["learned"])
        for f in report["files"]:
            files[f["file"]] = max(files.get(f["file"], 0), f["learned"])
        for p in report["problems"]:
            if p not in problems:
                problems.append(p)
    return {
        "pipelines": pipelines,
        "learned": learned,
        "files": [{"file": k, "learned": v} for k, v in files.items()],
        "problems": problems,
    }


def synthesize(text: str, voice: str | None = None) -> bytes | None:
    """Text in, complete WAV bytes out (24kHz mono). Returns None on any
    failure — the endpoint turns that into a friendly message, never a
    half-spoken clip."""
    voice = voice if voice in VOICES else DEFAULT_VOICE
    prepped = _prep_text(text)
    if not prepped:
        return None
    try:
        import numpy as np
        import soundfile as sf
    except ImportError as e:
        print(f"[lumina] voice needs its libraries ({e}) — pip install kokoro soundfile")
        return None
    try:
        pipeline = _pipeline_for(voice)
        chunks = []
        for _gs, _ps, audio in pipeline(prepped, voice=voice):
            chunks.append(audio)
        if not chunks:
            return None
        # One complete waveform, then one complete file. No queue, no race,
        # no cutoff — the whole-clip contract.
        full = np.concatenate(chunks)
        buf = io.BytesIO()
        sf.write(buf, full, 24000, format="WAV")
        return buf.getvalue()
    except SystemExit as e:
        # Some dependencies (spacy's CLI) call sys.exit() on failure. That is
        # NOT an Exception subclass, so a bare `except Exception` misses it —
        # and a package exiting inside a web request would kill the whole
        # server. Catch it explicitly and fail like a civilized library.
        print(f"[lumina] voice synthesis aborted (a dependency tried to exit: {e})")
        return None
    except Exception as e:
        print(f"[lumina] voice synthesis failed: {e}")
        return None


def voice_menu() -> list[dict]:
    return [
        {"id": vid, "label": v["label"], "blurb": v["blurb"]}
        for vid, v in VOICES.items()
    ]
