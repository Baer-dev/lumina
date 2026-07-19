# -*- mode: python ; coding: utf-8 -*-
# ============================================================================
#  Lumina backend freeze — Round 1 (one-folder, correctness over size).
#
#  Goal: a Lumina.exe that runs the backend with NO Python installed.
#  Strategy: collect_all() the heavy packages generously so nothing dynamic
#  is missed, prove it RUNS, then shrink in Round 2. Do not hand-optimize
#  size yet — a working-but-big .exe is the win; a small-but-broken one is not.
#
#  Build from D:\lumina\backend with the venv active:
#     pyinstaller lumina.spec --noconfirm
#  Output: backend\dist\Lumina\Lumina.exe  (one-folder: exe + its deps)
# ============================================================================

from PyInstaller.utils.hooks import collect_all, collect_submodules
import os

datas, binaries, hiddenimports = [], [], []
# hf_xet is a COMPILED package hf_hub loads lazily — a bare hiddenimport
# wasn't enough (the Xet warning survived the 7/11 rebuild); collect_all
# brings its binaries too. Receipt after freezing:
#   find dist/Lumina -iname "*hf_xet*"   -> should show the package
try:
    d, b, h = collect_all("hf_xet")
    datas += d; binaries += b; hiddenimports += h
except Exception:
    hiddenimports += ["hf_xet"]

# Bundle the built frontend INTO the package so the .exe is self-contained and
# doesn't depend on the repo's folder layout. app.py looks for "frontend_dist"
# under sys._MEIPASS when frozen. Path is relative to this spec (backend/).
_project_root = os.path.dirname(SPECPATH)              # backend/ -> lumina/
_frontend_dist = os.path.join(_project_root, "frontend", "dist")
if os.path.isdir(_frontend_dist):
    datas.append((_frontend_dist, "frontend_dist"))
    print(f"[spec] bundling frontend from {_frontend_dist}")
else:
    print(f"[spec] WARNING: no frontend build at {_frontend_dist} "
          "(run `npm run build` in frontend/ first)")

# The backend's own runtime data files (read by path, so they must ship
# INSIDE the bundle — otherwise the frozen app can't find them, e.g. the
# feeds.json "No such file" error). These land at the bundle root, which is
# where a sys._MEIPASS-aware resource_path() looks.
for _dataf in ["feeds.json"]:
    # feeds.json sits in backend/ — i.e. NEXT TO this spec (SPECPATH), not up
    # in the project root. (First attempt looked one level too high.)
    _p = os.path.join(SPECPATH, _dataf)
    if os.path.isfile(_p):
        datas.append((_p, "."))
        print(f"[spec] bundling data file: {_dataf}")
    else:
        print(f"[spec] WARNING: {_dataf} not found at {_p}")

# umap-learn was uninstalled (PCA is the shipping default), but PyInstaller's
# bundled contrib hook for umap still fires and calls copy_metadata('umap-learn'),
# which now errors ("No package metadata found"). We don't ship umap, so exclude
# it outright — both as a module and by neutralizing its hook. This is the
# doorstep stumble, not the torch dragon.

# Sweep each heavy package's code + data + compiled libs in one move. These
# are the packages with dynamic imports, C-extensions, or path-loaded data
# that PyInstaller's static analysis misses on its own.
for pkg in [
    "torch",            # the dragon: dynamic imports + native libs
    "kokoro",           # voice model pipeline
    "misaki",           # kokoro's phonemizer — HAS a data/ folder (dictionaries)
    # NOT collected — deliberately absent (7/9): espeakng_loader + phonemizer
    # (pip name: phonemizer-fork). They are kokoro's OPTIONAL espeak fallback,
    # and espeak-ng is GPL-3.0 — shipping that DLL inside the installer is
    # exactly the distribution trigger we avoid. The venv evicts the pair
    # (see requirements.txt); the excludes below make the bundle immune even
    # if a future venv rebuild lets them back in. kokoro shrugs at their
    # absence ("EspeakFallback not Enabled" — the desired state), and unknown
    # words are taught via pronunciations files, never guessed.
    "faster_whisper",   # STT
    "ctranslate2",      # faster-whisper's engine (compiled)
    "av",               # ffmpeg bindings (ships DLLs)
    "lancedb",          # memory vector store
    "pyarrow",          # lancedb's columnar backend (big compiled libs)
    "soundfile",        # libsndfile
    "tokenizers",       # HF tokenizers (compiled)
    "language_tags",    # misaki reads its data/json/index.json at runtime
    "num2words",        # misaki's number speller
]:
    try:
        d, b, h = collect_all(pkg)
        datas += d
        binaries += b
        hiddenimports += h
    except Exception as e:
        print(f"[spec] collect_all({pkg!r}) skipped: {e}")

# spacy comes in via misaki (kokoro's phonemizer), but ONLY the non-English
# phonemizers (ja/zh/ko) use its transformer models. Lumina's six voices are
# all English, so that stack is dead weight — AND it breaks the frozen build:
# curated_transformers uses TorchScript, which compiles by reading .py SOURCE
# files, and a frozen app ships bytecode only ("Can't get source for ...
# PyTorchTransformerOutput"). Excluding it kills the error and shrinks the exe.
#
# If a future build ever needs the spacy path, the blunt alternative is
# noarchive=True in Analysis() below (keeps .py source unpacked so TorchScript
# can read it) — bigger, slower, but functional.
# THE MIDDLE PATH (round 3): misaki imports spacy unconditionally, even for
# English — proven by "No module named 'spacy'" when we cut the whole stack.
# So spacy SHIPS. But only curated_transformers uses TorchScript, which
# compiles by reading .py SOURCE that a frozen app doesn't carry. Ship spacy
# and its core (thinc/blis/etc); exclude ONLY the transformer models.
_SPACY_STACK = [
    "spacy_curated_transformers",
    "curated_transformers",
    "curated_tokenizers",
]

# spacy + its core need their submodules swept (dynamic imports) and their
# data collected, or the frozen import fails at runtime.
#
# en_core_web_sm is CRITICAL and easy to miss: misaki's English phonemizer
# loads that spacy model, and if it's absent, misaki calls
# spacy.cli.download() -> which shells out to PIP -> which a frozen app
# doesn't have -> SystemExit(1) kills the request. Ship the model, and misaki
# finds it and never reaches for pip.
for _pkg in ["spacy", "thinc", "blis", "srsly", "catalogue", "cymem",
             "preshed", "murmurhash", "wasabi", "weasel",
             "spacy_legacy", "spacy_loggers", "en_core_web_sm"]:
    try:
        d, b, h = collect_all(_pkg)
        datas += d; binaries += b; hiddenimports += h
        print(f"[spec] collected: {_pkg}")
    except Exception as e:
        print(f"[spec] collect_all({_pkg!r}) skipped: {e}")

# FastAPI / uvicorn / ollama client — mostly static, but uvicorn loads its
# protocol implementations dynamically, so name them explicitly.
hiddenimports += [
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan.on",
]

# Trim obvious dead weight (not imported anywhere in Lumina). Shrinks the
# build and avoids their own freeze quirks.
excludes = ["matplotlib", "tkinter", "PyQt5", "PySide2", "notebook", "IPython", "pytest",
            "umap", "umap_learn", "pynndescent", "numba", "llvmlite",
            # GPL hygiene: kokoro's optional espeak fallback must never ship,
            # even if the packages sneak back into the venv someday.
            "espeakng_loader", "phonemizer"] + _SPACY_STACK

a = Analysis(
    ["app.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,   # one-FOLDER build (Round 1). --onefile is Round 3.
    name="Lumina",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,               # UPX + torch DLLs = trouble; leave off.
    # WINDOWED: no console box pops up — it launches like a real app. Errors
    # go to ~/YourAI/lumina.log instead (app.py redirects stdout/stderr when
    # frozen), so we're invisible-when-working, diagnosable-when-not.
    # If you ever need to debug a frozen build, flip this back to True.
    console=False,
    icon="../assets/lumina.ico",   # the evergreen orb, embedded in the .exe
    disable_windowed_traceback=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="Lumina",
)
