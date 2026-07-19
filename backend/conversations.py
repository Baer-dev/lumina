"""Conversation storage. Each conversation is one JSON file in
~/YourAI/conversations/ — a plain, readable file the user owns. Listing,
loading, saving, and deleting are all just file operations, so 'delete' really
removes the file from disk (no hidden retention). This is the local-first,
glass-box ethos made concrete."""

import json
import time
from pathlib import Path

CONV_DIR = Path.home() / "YourAI" / "conversations"


def _ensure_dir():
    CONV_DIR.mkdir(parents=True, exist_ok=True)


def _conv_path(conv_id: str) -> Path:
    # Guard against anything that isn't a plain id (no path tricks, no slashes).
    safe = "".join(c for c in conv_id if c.isalnum() or c in ("_", "-"))
    return CONV_DIR / f"{safe}.json"


def _title_from_messages(messages: list) -> str:
    """Auto-title from the first user message, trimmed. Falls back politely."""
    for m in messages:
        if m.get("role") == "you" and m.get("content", "").strip():
            text = m["content"].strip().replace("\n", " ")
            return text[:50] + ("…" if len(text) > 50 else "")
    return "New conversation"


def list_conversations() -> list:
    """Return lightweight metadata for every conversation (no message bodies),
    newest first."""
    _ensure_dir()
    out = []
    for path in CONV_DIR.glob("*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            out.append({
                "id": data.get("id", path.stem),
                "title": data.get("title", "Untitled"),
                "updated_at": data.get("updated_at", 0),
                "message_count": len(data.get("messages", [])),
            })
        except (json.JSONDecodeError, OSError):
            continue  # skip an unreadable file rather than crash the whole list
    out.sort(key=lambda c: c["updated_at"], reverse=True)
    return out


def load_conversation(conv_id: str):
    """Return the full conversation, or None if it doesn't exist."""
    path = _conv_path(conv_id)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return None


def save_conversation(conv_id: str, messages: list, title: str | None = None):
    """Create or update a conversation. Auto-titles from the first message
    unless a title is given (or already set). Returns the saved conversation."""
    _ensure_dir()
    existing = load_conversation(conv_id) or {}
    now = time.time()

    final_title = title or existing.get("title") or _title_from_messages(messages)

    conv = {
        "id": conv_id,
        "title": final_title,
        "messages": messages,
        "created_at": existing.get("created_at", now),
        "updated_at": now,
    }
    _conv_path(conv_id).write_text(
        json.dumps(conv, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return conv


def delete_conversation(conv_id: str) -> bool:
    """Really delete the file from disk. Returns True if something was removed."""
    path = _conv_path(conv_id)
    if path.exists():
        path.unlink()
        return True
    return False


def rename_conversation(conv_id: str, title: str):
    """Change just a conversation's title, leaving its messages untouched.
    Returns the updated metadata, or None if it doesn't exist."""
    conv = load_conversation(conv_id)
    if conv is None:
        return None
    conv["title"] = (title or "").strip() or conv.get("title", "Untitled")
    conv["updated_at"] = time.time()
    _conv_path(conv_id).write_text(
        json.dumps(conv, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    return {"id": conv_id, "title": conv["title"], "updated_at": conv["updated_at"]}
