"""Code battery — the pure-code layers: date parsing (parse_when,
split_date_phrase) and the grounding gate (_grounded). No model calls, so it
runs in milliseconds and is fully deterministic. Run after touching
tools/reminders.py or the grounding logic in memory.py.

Date assertions are PROPERTIES (weekday, future-ness, month/day) rather than
absolute dates, so the battery passes on any day it's run.

    python tests/code_test.py
"""

import sys
import pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from datetime import date, datetime, timedelta

from tools.reminders import parse_when, split_date_phrase

# _grounded lives in memory.py, which imports heavy deps (lancedb) — pull just
# the function out by exec so this battery stays instant and dependency-light.
_mem_src = (pathlib.Path(__file__).resolve().parent.parent / "memory.py").read_text(encoding="utf-8")
_ns = {}
exec(_mem_src[_mem_src.index("def _grounded"):_mem_src.index("def auto_remember")], _ns)
_grounded = _ns["_grounded"]

TODAY = date.today()
results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))


def d(iso):
    """date part of an iso string"""
    return datetime.fromisoformat(iso).date()


# --- parse_when: natural phrases -> real dates -------------------------------
r = parse_when("Friday")
check("parse: Friday -> a future Friday", r and d(r).weekday() == 4 and d(r) >= TODAY, r)

r = parse_when("tomorrow at 3pm")
check("parse: tomorrow 3pm -> tomorrow 15:00",
      r and d(r) == TODAY + timedelta(days=1) and "T15:00" in r, r)

r = parse_when("next Tuesday")
check("parse: next Tuesday -> a future Tuesday", r and d(r).weekday() == 1 and d(r) > TODAY, r)

r = parse_when("July 15")
check("parse: July 15 -> month 7 day 15", r and d(r).month == 7 and d(r).day == 15, r)

r = parse_when("in 2 weeks")
check("parse: in 2 weeks -> ~14 days out",
      r and abs((d(r) - TODAY).days - 14) <= 1, r)

r = parse_when("tonight")
check("parse: tonight -> today", r and d(r) == TODAY, r)

check("parse: gibberish -> None", parse_when("whenever the mood strikes") is None)
check("parse: empty -> None", parse_when("") is None)
check("parse: None -> None", parse_when(None) is None)

# --- split_date_phrase: date leaves the text ---------------------------------
t, p, i = split_date_phrase("call the vet on Friday")
check("split: 'call the vet on Friday' -> clean text", t == "call the vet" and i is not None, (t, i))

t, p, i = split_date_phrase("prep the committee memo tomorrow at 9am")
check("split: memo tomorrow 9am -> clean + timed",
      t == "prep the committee memo" and i and "T09:00" in i, (t, i))

t, p, i = split_date_phrase("pay HOA by July 15")
check("split: 'pay HOA by July 15' -> connector tidied", t == "pay HOA" and i is not None, (t, i))

t, p, i = split_date_phrase("sharpen the skiving knives")
check("split: dateless text untouched", t == "sharpen the skiving knives" and i is None, (t, i))

t, p, i = split_date_phrase("")
check("split: empty stays empty", t == "" and i is None, (t, i))

t, p, i = split_date_phrase("Sunday")
check("split: date-only text never gutted", t == "Sunday", (t, i))

# --- _grounded: the fabrication backstop -------------------------------------
msg_chat = "yeah this project is pretty cool, the galaxy view looks great"
check("ground: invented person REJECTED",
      not _grounded("John (friend) lives in New York, works as an engineer", msg_chat))
check("ground: parroted example REJECTED", not _grounded("Dislikes cilantro", msg_chat))
check("ground: one-word fragment REJECTED",
      not _grounded("takeoff", "What do you think will take off?"))
check("ground: real fact ACCEPTED",
      _grounded("Anna (sister) is visiting from Washington next month",
                "my sister Anna is visiting from Washington next month"))
check("ground: stemming works/work ACCEPTED",
      _grounded("Works as a credit analyst", "I work as a credit analyst at a commercial bank"))
check("ground: real dislike ACCEPTED",
      _grounded("Dislikes cilantro", "I really dislike cilantro so much"))
check("ground: empty fact REJECTED", not _grounded("", "anything at all here"))
check("ground: category-cased first word ok",
      _grounded("Prefers mountains over the beach", "I prefer the mountains over the beach"))

# --- scorecard ----------------------------------------------------------------
passes = sum(1 for _, ok, _ in results if ok)
print(f"\nCode battery — {len(results)} checks\n" + "-" * 64)
for name, ok, detail in results:
    mark = "PASS" if ok else "FAIL"
    extra = f"   ({detail})" if (detail and not ok) else ""
    print(f"{mark}  {name}{extra}")
print("-" * 64)
print(f"Score: {passes}/{len(results)}\n")
sys.exit(0 if passes == len(results) else 1)
