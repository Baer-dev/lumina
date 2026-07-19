"""Hearing — Lumina listens. faster-whisper "small" (~500MB, fetched on
first use like Kokoro's model), running on CPU with int8 compute: several
times faster than real time on an ordinary laptop, no GPU anywhere in the
requirements. The AXIOM-era VRAM assumption was a deployment habit, not a
Whisper necessity.

REVIEW-FIRST is the contract (glass-box ears): this module returns TEXT,
and the frontend puts it in the input box for the person to read and fix
BEFORE it becomes a message, a memory, or a reminder. She hears; you
approve. Auto-send is a later, earned setting.

The QUALITY DIAL (Settings: quick/balanced/careful = base/small/medium)
is the designed next step for this module — one constant becomes one
setting when the dial arc lands.

Setup (one time, venv active):
    pip install faster-whisper
"""

import io

# The dial's future home. "small" is the product default: the sweet spot
# for short conversational utterances into a close microphone.
HEARING_MODEL = "small"

MAX_AUDIO_BYTES = 15 * 1024 * 1024  # ~30+ minutes of opus; nobody dictates that

_model = None  # lazy — the 500MB download happens on the first listen


def _get_model():
    global _model
    if _model is None:
        from faster_whisper import WhisperModel
        print(f"[lumina] loading hearing model '{HEARING_MODEL}' "
              "(first time downloads ~500MB — one-time, then instant)")
        _model = WhisperModel(HEARING_MODEL, device="cpu", compute_type="int8")
    return _model


def transcribe(audio_bytes: bytes) -> dict | None:
    """Audio in (any browser-recorded format — webm/opus decodes fine),
    text out. Returns {"text": ...} or None on any failure — the endpoint
    turns None into a friendly message, never a silent shrug."""
    if not audio_bytes or len(audio_bytes) > MAX_AUDIO_BYTES:
        return None
    try:
        model = _get_model()
    except ImportError:
        print("[lumina] hearing needs its library — pip install faster-whisper")
        return None
    except Exception as e:
        print(f"[lumina] hearing model load failed: {e}")
        return None
    try:
        segments, _info = model.transcribe(
            io.BytesIO(audio_bytes),
            beam_size=5,
            vad_filter=True,   # trims leading/trailing silence politely
        )
        text = " ".join(s.text.strip() for s in segments).strip()
        return {"text": text}
    except Exception as e:
        print(f"[lumina] transcription failed: {e}")
        return None
