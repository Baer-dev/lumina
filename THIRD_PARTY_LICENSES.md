# THIRD-PARTY LICENSES

Lumina stands on a great deal of freely given work. This file names it.

Everything below is either **bundled** with Lumina (shipped inside the
installer), **fetched at setup** (downloaded to your machine during
installation or first use), or **installed separately** (a prerequisite
Lumina talks to but does not distribute). The distinction matters legally,
so each entry says which it is.

Last updated: July 2026 · Lumina v1.0

---

## ⚠️ A note for anyone forking or shipping this

Two entries below deserve a careful read before you distribute Lumina
yourself:

1. **There is no eSpeak NG in Lumina — none, deliberately.** Earlier plans
   fetched this GPL-3.0 phonemizer fallback at install time; it is now gone
   entirely: not bundled, not fetched, not loaded. The two packages that
   carried it (`espeakng-loader`, `phonemizer-fork`) are evicted from the
   environment and excluded from the frozen build. Words the lexicon doesn't
   know are skipped — never guessed — and taught via pronunciations files
   instead. **If you fork Lumina and reintroduce espeak, the GPL question
   becomes yours; get real legal advice.** The authors of this file are not
   lawyers.

2. **Llama 3.2 has its own community license** (not a standard open-source
   license). It permits broad use but has conditions, including an
   acceptable-use policy and attribution requirements above certain user
   thresholds. Lumina does not bundle the model; Ollama downloads it. Read
   Meta's license if you redistribute.

---

## The voice: speaking and listening

### Kokoro-82M — *bundled*
Text-to-speech model and inference code. Lumina's voice (Emma and her five
siblings) is Kokoro.
**License:** Apache License 2.0
**Copyright:** hexgrad
**Source:** https://github.com/hexgrad/kokoro · https://huggingface.co/hexgrad/Kokoro-82M
*The model weights are downloaded on first use from Hugging Face; the code
ships with Lumina.*

### misaki — *bundled*
Kokoro's grapheme-to-phoneme engine.
**License:** Apache License 2.0
**Copyright:** hexgrad

### eSpeak NG — *not included, deliberately*
An optional phonemizer fallback kokoro can use for unknown words. Lumina
ships without it in any form — not bundled, not fetched at setup, not loaded
at runtime. Unknown words are skipped and taught via pronunciations files.
**License:** GNU General Public License v3.0 or later (which is why)
**Source:** https://github.com/espeak-ng/espeak-ng
*Listed here so its absence is a statement, not an oversight. See the note
at the top of this file.*

### faster-whisper — *bundled*
Speech-to-text. This is what Lumina uses to hear you.
**License:** MIT License
**Copyright:** Guillaume Klein; maintained by SYSTRAN
**Source:** https://github.com/SYSTRAN/faster-whisper

### CTranslate2 — *bundled*
The inference engine faster-whisper runs on.
**License:** MIT License
**Copyright:** OpenNMT
**Source:** https://github.com/OpenNMT/CTranslate2

### Whisper models — *downloaded on first use*
**License:** MIT License
**Copyright:** OpenAI
*Model weights are fetched from Hugging Face when you first use the mic.*

### PyAV — *bundled*
Audio decoding for faster-whisper (wraps FFmpeg libraries).
**License:** BSD 3-Clause
**Source:** https://github.com/PyAV-Org/PyAV

---

## The mind: the model and its memory

### Ollama — *installed separately, NOT bundled*
The local model runtime. Lumina talks to it; she does not ship it.
**License:** MIT License
**Source:** https://github.com/ollama/ollama

### Llama 3.2 (3B) — *downloaded via Ollama, NOT bundled*
The language model itself.
**License:** Llama 3.2 Community License Agreement
**Copyright:** Meta Platforms, Inc.
**Source:** https://huggingface.co/meta-llama/Llama-3.2-3B
*See the note at the top of this file.*

### PyTorch — *bundled*
Numerical foundation for Kokoro.
**License:** BSD 3-Clause
**Copyright:** Meta Platforms, Inc. and the PyTorch contributors
**Source:** https://github.com/pytorch/pytorch

### LanceDB — *bundled*
The vector store holding Lumina's memories.
**License:** Apache License 2.0
**Source:** https://github.com/lancedb/lancedb

### Apache Arrow / PyArrow — *bundled*
Columnar data backend for LanceDB.
**License:** Apache License 2.0
**Copyright:** The Apache Software Foundation

### spaCy — *bundled*
Natural-language tooling required by misaki's English phonemizer, along with
its `en_core_web_sm` model.
**License:** MIT License
**Copyright:** ExplosionAI GmbH
**Source:** https://github.com/explosion/spaCy

### Hugging Face Hub, tokenizers, safetensors — *bundled*
Model downloading and loading.
**License:** Apache License 2.0
**Copyright:** Hugging Face

### NumPy, SciPy — *bundled*
**License:** BSD 3-Clause
**Copyright:** NumPy Developers; SciPy Developers

---

## The body: the app itself

### FastAPI — *bundled*
The backend web framework.
**License:** MIT License
**Copyright:** Sebastián Ramírez

### Uvicorn — *bundled*
The web server.
**License:** BSD 3-Clause
**Copyright:** Encode OSS Ltd.

### Pydantic — *bundled*
**License:** MIT License
**Copyright:** Pydantic Services Inc.

### React & React DOM — *bundled*
The interface.
**License:** MIT License
**Copyright:** Meta Platforms, Inc. and affiliates

### Vite — *build tool*
**License:** MIT License
**Copyright:** Evan You and Vite contributors

### react-markdown — *bundled*
Renders notes and skills.
**License:** MIT License
**Copyright:** Titus Wormer

### d3-force — *bundled*
The memory constellation's layout.
**License:** ISC License
**Copyright:** Mike Bostock

### feedparser — *bundled*
Reads RSS feeds for the news tool.
**License:** BSD 2-Clause
**Copyright:** Kurt McKee, Mark Pilgrim

### PyInstaller — *build tool*
Freezes the backend into an executable.
**License:** GPL-2.0-or-later **with a bootloader exception** that explicitly
permits distributing frozen applications under any license.
**Source:** https://github.com/pyinstaller/pyinstaller

### Inno Setup — *build tool*
Builds the Windows installer.
**License:** Modified BSD (permits use in commercial and closed-source apps)
**Copyright:** Jordan Russell
**Source:** https://jrsoftware.org/isinfo.php
*Lumina's installer is built under a purchased commercial license — freely
given work deserves paying back when you can.*

---

## The look: typography

### DM Sans — *bundled*
Body text throughout Lumina.
**License:** SIL Open Font License 1.1
**Copyright:** Colophon Foundry, Jonny Pinhorn, Indian Type Foundry
**Source:** https://fonts.google.com/specimen/DM+Sans

### Spectral — *bundled*
Serif headings and Lumina's own voice.
**License:** SIL Open Font License 1.1
**Copyright:** Production Type
**Source:** https://fonts.google.com/specimen/Spectral

*Both fonts ship with Lumina rather than loading from Google's servers, so
she looks the same offline and phones no one.*

---

## The weather and the world

### Open-Meteo — *service, used only with consent*
Weather data.
**License:** Data under CC BY 4.0; the API is free for non-commercial use.
**Source:** https://open-meteo.com/
*Called only when you switch weather on, and only ever sends a place name.*

### Wikipedia — *service, used only with consent*
Grounding for factual questions.
**Content license:** CC BY-SA 4.0
**Source:** https://www.wikipedia.org/
*Called only when you switch Wikipedia on, and only ever sends a topic.*

---

## Everything else

Lumina's Python environment includes transitive dependencies not listed
individually above — packaging, typing, HTTP, and compression libraries,
overwhelmingly under MIT, BSD, and Apache 2.0 licenses. A complete machine-
readable inventory can be produced with:

    pip-licenses --from=mixed --format=markdown

...run inside Lumina's virtual environment.

---

## Lumina itself

Lumina is a personal project by Baer-dev. His own source is at
https://github.com/Baer-dev

If you build on this, name the people above. They gave their work away so
that someone like you could make something like this.
