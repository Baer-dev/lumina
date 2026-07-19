"""Notes storage. Each note is a plain Markdown (.md) file — human-readable,
and directly compatible with Obsidian: a vault is just a folder of Markdown,
which is also exactly what Lumina keeps. Same religion, same folder.

VAULT INTEGRATION (7/5): the notes folder is now a SETTING ("notes_dir").
Point it at a folder inside an Obsidian vault (e.g. MyVault/Lumina) and
Lumina's notes become first-class vault citizens — synced, linkable, in the
graph — while Lumina's editor and delete button can only ever touch that one
folder (blast radius by design). Skills always stay in ~/YourAI/skills:
they're product configuration, not knowledge.

IDENTITY IS THE FILENAME (Obsidian's convention). The id of a note IS its
filename stem — spaces and human names welcome. Validation PRESERVES names
and rejects dangerous ones (path traversal, illegal characters) instead of
silently mangling them into files that don't exist (the bug that made
Obsidian-born notes visible but untouchable).

TITLES (the 7/5 pivot): THE FILENAME IS THE ONLY NAME — Obsidian's
convention, adopted completely. The editor shows the filename as a big
inline title; renaming is an explicit user act (rename_note), never an
automatic one. New notes are born "Untitled" (collision-safe) and named
by the person, exactly Obsidian's choreography. Bodies are pure body.

LEGACY HEALING happens once, at LIST time: gibberish-born files
(note_1751…) whose bodies carry an old H1 title get renamed to match it,
collision-safe. Automation never renames human-named files — that's how
[[links]] break; explicit user renames are the user's own business.
"""

import json
import re
import shutil
import tempfile
import os
from pathlib import Path

NOTES_DIR = Path.home() / "YourAI" / "notes"
SKILLS_DIR = Path.home() / "YourAI" / "skills"
SETTINGS_FILE = Path.home() / "YourAI" / "settings.json"

# Windows-illegal filename characters + path separators. We REJECT names
# containing these rather than stripping them — a sanitizer that silently
# rewrites names creates files the listing can see but the loader can't find.
_FORBIDDEN = set('<>:"/\\|?*')

# A Lumina-born gibberish name (healable). Human names never match this.
_GIBBERISH_RE = re.compile(r"^note_\d+.*$")


def _notes_root() -> Path:
    """The notes folder: the user's setting if present, else the default.
    Read fresh each call — settings.json is tiny, and the glass-box promise
    is that editing it takes effect without ceremony."""
    try:
        s = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        nd = (s.get("notes_dir") or "").strip()
        if nd:
            return Path(nd).expanduser()
    except Exception:
        pass
    return NOTES_DIR


def _dir(kind: str = "notes") -> Path:
    return SKILLS_DIR if kind == "skills" else _notes_root()


def _ensure_dir(kind: str = "notes"):
    _dir(kind).mkdir(parents=True, exist_ok=True)


def _safe_stem(note_id: str) -> str | None:
    """Validate a filename stem, PRESERVING it. None = rejected (dangerous),
    never mangled. Spaces, unicode, human names all pass."""
    s = (note_id or "").strip()
    if not s or s.startswith("."):
        return None
    if any(c in _FORBIDDEN for c in s) or any(ord(c) < 32 for c in s):
        return None
    s = s.rstrip(" .")  # Windows dislikes trailing dots/spaces
    if not s or s in (".", ".."):
        return None
    return s


def _note_path(note_id: str, kind: str = "notes") -> Path | None:
    stem = _safe_stem(note_id)
    if stem is None:
        return None
    return _dir(kind) / f"{stem}.md"


def _first_h1(content: str) -> str | None:
    for line in content.splitlines():
        s = line.strip()
        if s.startswith("# "):
            t = s[2:].strip()
            return t or None
        if s:
            return None  # first non-empty line isn't an H1 — no title heading
    return None


def _title_from(content: str, stem: str) -> str:
    """The filename IS the title (the 7/5 pivot). Content plays no part —
    one name per note, shared with Obsidian."""
    return stem


def _collision_free(target: Path) -> Path:
    if not target.exists():
        return target
    for i in range(2, 100):
        cand = target.with_name(f"{target.stem} {i}{target.suffix}")
        if not cand.exists():
            return cand
    return target.with_name(f"{target.stem} {os.urandom(3).hex()}{target.suffix}")


def _atomic_write(path: Path, content: str):
    """Temp + replace — a crash mid-write can't truncate (storage law)."""
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
        os.replace(tmp, str(path))
    except OSError:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def list_notes(kind: str = "notes") -> list:
    """Lightweight metadata for every note, newest-updated first. Ignores
    hidden files and anything that isn't a real .md file — an Obsidian
    vault brings a .obsidian/ config folder as a housewarming gift."""
    _ensure_dir(kind)
    out = []
    for path in _dir(kind).glob("*.md"):
        if not path.is_file() or path.name.startswith("."):
            continue
        try:
            content = path.read_text(encoding="utf-8")
            # One-shot legacy healing: a gibberish-born file whose body still
            # carries an old H1 title graduates to that name right here.
            if kind == "notes" and _GIBBERISH_RE.match(path.stem):
                h1 = _first_h1(content)
                desired = _safe_stem(h1[:80]) if h1 else None
                if desired and desired != path.stem:
                    target = _collision_free(path.with_name(f"{desired}.md"))
                    try:
                        path.replace(target)
                        path = target
                    except OSError as e:
                        print(f"[lumina] legacy note heal skipped ({path.name}): {e}")
            out.append({
                "id": path.stem,
                "title": _title_from(content, path.stem),
                "updated_at": path.stat().st_mtime,
                "preview": _preview(content),
            })
        except OSError:
            continue
    out.sort(key=lambda n: n["updated_at"], reverse=True)
    return out


def _preview(content: str) -> str:
    """A short snippet of the note body, skipping a title heading if present."""
    lines = content.splitlines()
    body = []
    skipped_title = False
    for line in lines:
        s = line.strip()
        if not skipped_title and (s.startswith("# ") or not s):
            if s.startswith("# "):
                skipped_title = True
            continue
        if s:
            body.append(s)
    text = " ".join(body)
    return text[:120] + ("…" if len(text) > 120 else "")


def load_note(note_id: str, kind: str = "notes"):
    path = _note_path(note_id, kind)
    if path is None or not path.exists():
        return None
    try:
        content = path.read_text(encoding="utf-8")
        return {
            "id": path.stem,
            "title": _title_from(content, path.stem),
            "content": content,
            "updated_at": path.stat().st_mtime,
        }
    except OSError:
        return None


def save_note(note_id: str, content: str, kind: str = "notes"):
    """Create or update a note. Returns the saved note — whose id may have
    CHANGED: a gibberish-born note that has grown a real H1 gets its file
    renamed to match (the healing rule). Callers must adopt the returned id."""
    _ensure_dir(kind)
    path = _note_path(note_id, kind)
    if path is None:
        return {"error": "That name can't be used for a file."}
    try:
        _atomic_write(path, content)
    except OSError as e:
        print(f"[lumina] note save failed ({path.name}): {e}")
        return {"error": "Couldn't save the note. Is the notes folder reachable?"}

    return load_note(path.stem, kind)


def create_note(title: str | None = None, kind: str = "notes"):
    """Birth a note the Obsidian way: 'Untitled' (collision-safe: Untitled 2,
    3, …) with an EMPTY body — the person names it in the title field."""
    _ensure_dir(kind)
    base = _safe_stem((title or "").strip() or "Untitled") or "Untitled"
    path = _collision_free(_dir(kind) / f"{base}.md")
    try:
        _atomic_write(path, "")
    except OSError as e:
        print(f"[lumina] note create failed: {e}")
        return {"error": "Couldn't create the note. Is the notes folder reachable?"}
    return load_note(path.stem, kind)


def rename_note(note_id: str, new_title: str, kind: str = "notes"):
    """An EXPLICIT user rename — the title field committing. Duplicate names
    are refused (Obsidian's behavior) rather than silently suffixed: a
    surprise suffix on a deliberate name is a small lie."""
    path = _note_path(note_id, kind)
    if path is None or not path.exists():
        return {"error": "That note doesn't seem to exist anymore."}
    desired = _safe_stem((new_title or "").strip()[:120])
    if desired is None:
        return {"error": "That name can't be used for a file."}
    if desired == path.stem:
        return load_note(path.stem, kind)
    target = path.with_name(f"{desired}.md")
    if target.exists():
        return {"error": f'A note named "{desired}" already exists.'}
    try:
        path.replace(target)
    except OSError as e:
        print(f"[lumina] note rename failed ({path.name}): {e}")
        return {"error": "Couldn't rename the note just now."}
    return load_note(target.stem, kind)


def migrate_notes(from_dir: str, dry_run: bool = False) -> dict:
    """Bring notes along when the notes folder changes. Moves TOP-LEVEL .md
    files from a previous home into the CURRENT notes root, collision-safe.
    Rules: only .md, only top level (an old .obsidian config or subfolders
    stay put), MOVE not copy (one file, one location — the no-second-copy
    principle), and nothing is ever deleted. shutil.move so a C:→D: hop
    works (plain rename fails across drives). Empty from_dir = the default
    folder (the common case: someone graduating from ~/YourAI/notes to a
    vault)."""
    src_dir = Path(from_dir).expanduser() if (from_dir or "").strip() else NOTES_DIR
    dest = _notes_root()
    try:
        if not src_dir.exists() or not src_dir.is_dir():
            return {"count": 0, "moved": 0}
        if src_dir.resolve() == dest.resolve():
            return {"count": 0, "moved": 0}
    except OSError:
        return {"count": 0, "moved": 0}
    files = [p for p in src_dir.glob("*.md") if p.is_file() and not p.name.startswith(".")]
    if dry_run:
        return {"count": len(files), "moved": 0}
    _ensure_dir("notes")
    moved = 0
    for p in files:
        target = _collision_free(dest / p.name)
        try:
            shutil.move(str(p), str(target))
            moved += 1
        except OSError as e:
            print(f"[lumina] note migration skipped ({p.name}): {e}")
    return {"count": len(files), "moved": moved}


def delete_note(note_id: str, kind: str = "notes") -> bool:
    """Really delete the .md file from disk. Only ever inside the notes
    folder — the blast-radius promise."""
    path = _note_path(note_id, kind)
    if path is not None and path.exists():
        path.unlink()
        return True
    return False
