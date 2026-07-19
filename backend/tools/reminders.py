"""Reminders — the FIRST TOOL. A bounded function set: add, list, complete,
dismiss, delete, and due_today (which the morning brief will call someday).

Storage: ~/YourAI/reminders.json — a plain, readable list. Every reminder:
  {id, text, due, created, done, dismissed}
`due` is a real ISO date/time PARSED AND STORED BY CODE — the model never owns
a timestamp (the AXIOM lesson: facts computed in code, model provides voice).
`due` may be null (a someday-reminder, or a date we couldn't parse — honest
about it rather than guessing).

Completed/dismissed reminders stay in the file (glass-box: your history is
yours); they just stop appearing in active views."""

import json
import uuid
from datetime import datetime, date
from pathlib import Path

REMINDERS_FILE = Path.home() / "YourAI" / "reminders.json"


def _read() -> list:
    """Quarantine, never clobber (twin of memory.py's _read_json — see the
    full story there). An unparseable or non-list reminders.json is renamed
    to reminders.json.broken-<timestamp> and preserved; pretending it was
    empty would let the next add() overwrite everything with one record."""
    if not REMINDERS_FILE.exists():
        return []
    try:
        data = json.loads(REMINDERS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return data
        problem = "parses, but isn't a list"
    except json.JSONDecodeError as e:
        problem = f"won't parse (line {e.lineno}: {e.msg})"
    except OSError as e:
        print(f"[lumina] reminders.json unreadable ({e}) — refusing to guess.")
        raise
    from datetime import datetime as _dt
    stamp = _dt.now().strftime("%Y%m%d-%H%M%S")
    quarantine = REMINDERS_FILE.with_name(REMINDERS_FILE.name + f".broken-{stamp}")
    bump = 1
    while quarantine.exists():  # same-second twin, or Windows rename refusal
        bump += 1
        quarantine = REMINDERS_FILE.with_name(REMINDERS_FILE.name + f".broken-{stamp}-{bump}")
    REMINDERS_FILE.rename(quarantine)
    print(f"[lumina] reminders.json {problem} — your original is preserved "
          f"untouched at {quarantine.name}. Starting a fresh file.")
    return []


def _write(items: list):
    """Atomic write: temp file, then os.replace — a crash mid-write can no
    longer truncate the file."""
    import os
    REMINDERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = REMINDERS_FILE.with_name(REMINDERS_FILE.name + ".tmp")
    tmp.write_text(
        json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    os.replace(tmp, REMINDERS_FILE)


def add(text: str, due_iso: str | None = None) -> dict:
    """Create a reminder. `due_iso` is an ISO date ('2026-07-03') or datetime
    ('2026-07-03T15:00') already parsed by code — or None for no date."""
    text = (text or "").strip()
    if not text:
        raise ValueError("Reminder text is empty")
    record = {
        "id": "rem_" + uuid.uuid4().hex[:10],
        "text": text,
        "due": due_iso,
        "created": datetime.now().isoformat(timespec="seconds"),
        "done": False,
        "dismissed": False,
    }
    items = _read()
    items.append(record)
    _write(items)
    return record


def get_all(include_inactive: bool = False) -> list:
    """All reminders, active-only by default, soonest-due first (undated last)."""
    items = _read()
    if not include_inactive:
        items = [r for r in items if not r.get("done") and not r.get("dismissed")]
    items.sort(key=lambda r: (r.get("due") is None, r.get("due") or ""))
    return items


def _set_flag(rem_id: str, field: str) -> dict | None:
    items = _read()
    for r in items:
        if r["id"] == rem_id:
            r[field] = True
            r[field + "_at"] = datetime.now().isoformat(timespec="seconds")
            _write(items)
            return r
    return None


def complete(rem_id: str) -> dict | None:
    """Mark done — 'I did this.'"""
    return _set_flag(rem_id, "done")


def dismiss(rem_id: str) -> dict | None:
    """Dismiss — 'stop showing me this.' No claim of doneness."""
    return _set_flag(rem_id, "dismissed")


def delete(rem_id: str) -> bool:
    items = _read()
    keep = [r for r in items if r["id"] != rem_id]
    if len(keep) == len(items):
        return False
    _write(keep)
    return True


def edit(rem_id: str, text: str | None = None, due_iso: str | None = "__unchanged__") -> dict | None:
    """Edit text and/or due. Pass due_iso=None explicitly to clear the date."""
    items = _read()
    for r in items:
        if r["id"] == rem_id:
            if text is not None and text.strip():
                r["text"] = text.strip()
            if due_iso != "__unchanged__":
                r["due"] = due_iso
            _write(items)
            return r
    return None


def _due_date(r: dict) -> date | None:
    """The date part of a reminder's due, or None."""
    if not r.get("due"):
        return None
    try:
        return datetime.fromisoformat(r["due"]).date()
    except ValueError:
        return None


def due_today(today: date | None = None) -> dict:
    """The Today room's (and brief's) view: due today / overdue / upcoming /
    undated. Computed in code — ground truth. Overdue is precision-aware: a
    reminder WITH a time goes overdue when that time passes (the user attached
    a time because they meant it); a date-only reminder stays 'today' until the
    day ends (the whole day is what they meant)."""
    now = datetime.now()
    today = today or now.date()
    active = get_all()
    out = {"today": [], "overdue": [], "upcoming": [], "undated": []}
    for r in active:
        d = _due_date(r)
        if d is None:
            out["undated"].append(r)
        elif d < today:
            out["overdue"].append(r)
        elif d == today:
            # Timed and past its time → overdue NOW, not at midnight.
            has_time = "T" in (r.get("due") or "")
            if has_time:
                try:
                    if datetime.fromisoformat(r["due"]) < now:
                        out["overdue"].append(r)
                        continue
                except ValueError:
                    pass
            out["today"].append(r)
        else:
            out["upcoming"].append(r)
    return out


def _clock(dt: datetime) -> str:
    """3:00 PM, cross-platform (no %-I on Windows)."""
    h = (dt.hour - 1) % 12 + 1
    ampm = "AM" if dt.hour < 12 else "PM"
    return f"{h}:{dt.minute:02d} {ampm}"


def relative_label(d: date, today: date) -> str:
    """The honest relative: computed by the calendar, never by a model.
    (The weekday-guard: on the VM, 7/12, the 3B read 'Tue Jul 14' and
    voiced 'tomorrow' on a Sunday. Small brains are poor calendar clerks,
    so the relative arrives pre-computed in the data they read.)"""
    delta = (d - today).days
    if delta == 0:
        return "today"
    if delta == 1:
        return "tomorrow"
    if delta == -1:
        return "yesterday"
    if 1 < delta < 14:
        return f"in {delta} days"
    if -14 < delta < -1:
        return f"{-delta} days ago"
    if delta >= 14:
        return f"in {delta // 7} weeks"
    return f"{(-delta) // 7} weeks ago"


def describe(r: dict, today: date | None = None) -> str:
    """A reminder's due, spoken fully and honestly: absolute date, the
    code-computed relative, and the clock time when one was attached.
    'Tuesday, July 14 (in 2 days) at 3:00 PM'. Empty string when undated
    or unparseable — honesty over guessing."""
    due = r.get("due")
    if not due:
        return ""
    try:
        dt = datetime.fromisoformat(due)
    except ValueError:
        return str(due)  # never hide data; show what's stored
    today = today or datetime.now().date()
    d = dt.date()
    label = f"{d.strftime('%A, %B')} {d.day} ({relative_label(d, today)})"
    if "T" in due:
        label += f" at {_clock(dt)}"
    return label


def parse_when(phrase: str | None) -> str | None:
    """Turn a natural when-phrase ('Friday', 'tomorrow at 3pm') into an ISO
    date/datetime string — IN CODE, anchored to the real clock. Returns None if
    there's no phrase or it can't be confidently parsed (honesty over guessing;
    the reminder is still created, just undated, and the card says so).
    Prefers FUTURE dates ('Friday' = the upcoming one, not last week's)."""
    phrase = (phrase or "").strip()
    if not phrase:
        return None
    # dateparser can't parse "next Tuesday"-style phrases (version gap). With
    # PREFER_DATES_FROM=future, "Tuesday" already means the upcoming one, so
    # normalize the phrase. (The chat card shows the parsed date, so any
    # "week after next?" ambiguity is visible and correctable.)
    lowered = phrase.lower()
    # dateparser can't parse these everyday today-phrases at all — normalize
    # them to today's date (date-only: "tonight" means today, and the
    # precision-aware overdue treats a dateless-time reminder gently).
    if lowered in ("tonight", "this evening", "this afternoon", "this morning", "today"):
        from datetime import date as _date
        return _date.today().isoformat()
    # dateparser can't parse weekend-phrases either (battery finding). Same
    # treatment: normalize in code. "this weekend" = the upcoming Saturday
    # (today, if it already IS the weekend); "next weekend" = a week beyond.
    if lowered.replace("the ", "this ") in ("weekend", "this weekend", "next weekend"):
        from datetime import date as _date, timedelta as _td
        today = _date.today()
        wd = today.weekday()  # Mon=0 .. Sun=6
        to_sat = 0 if wd >= 5 else 5 - wd
        if lowered.startswith("next"):
            to_sat += 7
        return (today + _td(days=to_sat)).isoformat()
    for day in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"):
        if lowered.startswith("next " + day):
            phrase = phrase[5:]
            break
    try:
        import dateparser
    except ImportError:
        print("[lumina] dateparser is not installed in this environment — "
              "reminders will be created undated. (pip install dateparser)")
        return None  # dependency missing — undated rather than broken
    try:
        dt = dateparser.parse(
            phrase,
            settings={
                "PREFER_DATES_FROM": "future",
                "RETURN_AS_TIMEZONE_AWARE": False,
            },
        )
    except Exception:
        return None
    if dt is None:
        return None
    # If the phrase carried no clock time, store just the date (cleaner display).
    if dt.hour == 0 and dt.minute == 0 and not any(
        t in phrase.lower() for t in (":",)
    ):
        return dt.date().isoformat()
    return dt.isoformat(timespec="minutes")


def find_date_in(text: str) -> str | None:
    """Fallback when no separate when-phrase was given: LOCATE a date phrase
    inside the reminder text itself ('call the vet on Friday'), then parse the
    located phrase properly. Still 100% code-owned. None if nothing found."""
    text = (text or "").strip()
    if not text:
        return None
    try:
        from dateparser.search import search_dates
        found = search_dates(text, settings={"PREFER_DATES_FROM": "future"})
    except Exception:
        return None
    if not found:
        return None
    # Re-parse the matched substring with our own settings (search's own
    # datetime handling is unreliable for clock times).
    return parse_when(found[0][0])


def split_date_phrase(text: str) -> tuple[str, str | None, str | None]:
    """Locate a date phrase INSIDE reminder text and separate it out.
    Returns (cleaned_text, matched_phrase, parsed_iso).

    Why: stored text like 'prep the memo tomorrow at 9am' goes stale — a day
    later, 'tomorrow' is a lie the date field doesn't tell. Once code owns the
    date, the phrase can leave the text. Conservative by design: if nothing
    parses, or stripping would gut the text, the original stays untouched."""
    text = (text or "").strip()
    if not text:
        return text, None, None
    # Pre-scan for phrases search_dates can't locate (battery finding:
    # "this weekend" was invisible to it). Locate in code, parse via the
    # same parse_when normalization.
    import re as _re
    m = _re.search(r"\b(?:this|the|next)\s+weekend\b|\bweekend\b", text, _re.IGNORECASE)
    if m:
        phrase = m.group(0)
        iso = parse_when(phrase)
        if iso is not None:
            cleaned = _re.sub(_re.escape(phrase), " ", text, count=1, flags=_re.IGNORECASE)
            cleaned = _re.sub(r"\s+", " ", cleaned).strip()
            cleaned = _re.sub(r"\b(on|at|by|for|until|till|this|next)\s*$", "", cleaned, flags=_re.IGNORECASE).strip()
            cleaned = cleaned.strip(" ,.-—:;")
            if len(cleaned) < 3:
                return text, phrase, iso
            return cleaned, phrase, iso
    try:
        from dateparser.search import search_dates
        found = search_dates(text, settings={"PREFER_DATES_FROM": "future"})
    except Exception:
        return text, None, None
    if not found:
        return text, None, None
    phrase = found[0][0]
    iso = parse_when(phrase)
    if iso is None:
        return text, None, None  # couldn't truly parse it — leave the text alone

    # Remove the phrase (case-insensitive), tidy the wound.
    import re
    cleaned = re.sub(re.escape(phrase), " ", text, count=1, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    # Dangling connectors left at the edges ("call the vet on" / "by ... memo")
    cleaned = re.sub(r"\b(on|at|by|for|until|till|this|next)\s*$", "", cleaned, flags=re.IGNORECASE).strip()
    cleaned = cleaned.strip(" ,.-—:;")
    if len(cleaned) < 3:
        return text, phrase, iso  # stripping would gut it — keep original text
    return cleaned, phrase, iso
