"""Extraction-format battery — asserts that known should-extract messages
produce WELL-FORMED, faithful `fact:` / `remind:` output from the extraction
model. This is the seam the other batteries don't cover: gate_test proves the
YES/NO decision, code_test proves date-parsing — this proves the model's MOUTH:
the 'place: \\ndiscus' wobble class, dropped subjects ("Loved the aquarium" —
whose?), floating pronouns ("She works..." — who is she, months from now?),
first-person leaks ("I work as a nurse" — folded into context, Lumina thinks
SHE'S the nurse), prompt-example parroting (cilantro/Anna/Washington), and
reminder date handling.

Reminders are graded on the SYSTEM CONTRACT, not the model's raw format. The
maiden run proved the 3B folds dates into reminder text ~always and treats the
@@ convention as a polite suggestion — but production already rescues this in
code (app.py: split_date_phrase strips the phrase from stored text, parse_when
owns the date). So each reminder the model emits gets run through THAT EXACT
RECIPE, and the battery asserts the resolved result: right content in the
stored text, a real due date on the right day (or honestly undated when no
time was given). Facts computed in code — the battery grades the seam where
code has claimed the job.

Strictness doctrine: strict on CONTENT, never on verbatim phrasing. Each case
lists required content tokens (right subject, right nouns, right when-phrase)
that must ALL appear somewhere in a matching item; wrong subject, dropped noun,
invented detail, or leaked prompt example = FAIL. "Maria's sister lives in Rome"
vs "Sister lives in Rome" both pass — the battery never fails harmless
rewording, or its alarms become noise you learn to ignore.

Calls extract_from_text() DIRECTLY — no gate, no grounding gate, no dedup — so
it isolates the extraction layer. Every case is a message the gate would pass.

Companion mode is LICENSED to add softly-worded impressions, so extra facts
there aren't failures: required items must still appear and every extra must
pass the structural/leak checks, but extras are REPORTED for eyeballing, not
failed. Scribe (the ship default) gets exact counts — over-production fails.

Note: extraction runs at temperature 0.1 (not 0 like the gate), so a rare
run-to-run flicker is possible; a case that flickers IS a finding.

Run from the backend folder, venv active, Ollama running (~1-3 min both modes):

    python tests/extraction_test.py              # both modes
    python tests/extraction_test.py --scribe     # ship default only (fast loop)
    python tests/extraction_test.py --companion  # companion only
"""

import re
import sys
import argparse
import pathlib
from datetime import datetime

# Runs from backend/tests/ — put the backend folder on the path so
# `from memory import ...` works.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from memory import extract_from_text
# The production date-rescue path (pure functions — no reminder files are
# touched; the battery never calls add()).
from tools.reminders import parse_when, split_date_phrase

MODEL = "llama3.2:3b"   # keep in sync with EXTRACT_MODEL in app.py

# Gate doctrine: calibrate to the plateau, then stop. Floors are PER MODE —
# the two prompts calibrated to different bests (scribe = Round 4, companion =
# Round 3), so they answer to different bars. Set just under typical so
# temp-0.1 flicker doesn't cry wolf, close enough that real regressions do:
# scribe typical 7-8/14 with the 'you' lead-check, companion typical 10-11/14.
# Re-verify after two runs on this config and tighten if it measures higher.
PASS_RATE = {"scribe": 6 / 14, "companion": 9 / 14}

# Words that live in the EXTRACTION PROMPT'S OWN EXAMPLES. If any of these
# appear in output for a message that doesn't contain them, the model is
# parroting its instructions — the de-parroting rule failed.
LEAK_TOKENS = ("cilantro", "anna", "washington", "credit analyst")

# A fact that LEADS with a bare pronoun has lost its subject ("She works at
# the bank" — who?), and a first-person lead is worse: folded into context as
# a memory, "I work as a nurse" reads as a fact about LUMINA. Named subjects
# or plain user-facts ("Works as a nurse") are the required shape.
# 'you' joined the list in Round 4: banning He/I taught the model to reach
# for the third pronoun — a You-fact saved to memory is a confusion about
# WHOSE fact it is. (Costs the chef case some passes. Stricter beats flattering.)
BAD_LEAD = re.compile(r"^(he|she|it|they|i|we|you)\b", re.IGNORECASE)

# A label surviving INSIDE the text — "place: place: Mount Rainier", a naked
# "place:" the parser half-salvaged, or an invented prefix like "note:" (the
# parser's invalid-category fallback keeps the WHOLE line, prefix included).
CAT_REMNANT = re.compile(r"^[A-Za-z]+\s*:")


# --- the cases ---------------------------------------------------------------
# Each case: the message, the fact/reminder specs that MUST be satisfied, and
# (for scribe) the max fact count. Spec fields, all optional:
#   cats    — acceptable categories (a set; more than one only where the call
#             is genuinely ambiguous, e.g. a pet's name: person or fact)
#   all_of  — tokens that must ALL appear (case-insensitive substring)
#   any_of  — groups; at least one token from EACH group must appear
#   none_of — tokens that must NOT appear
# Reminder specs are checked against the RESOLVED reminder (model output run
# through production's split_date_phrase + parse_when recipe): token checks
# apply to the STORED text (post-strip, so none_of catches stale date words
# that survived the rescue), plus one of:
#   due_weekday — set of acceptable weekday names for the resolved due date
#   due_none    — True: no time was given, so due must be honestly absent
CASES = [
    # -- simple preference: the bread-and-butter shape -----------------------
    {
        "label": "preference, plain",
        "msg": "I really can't stand olives, never have",
        "facts": [{"cats": {"preference"}, "all_of": ["olive"]}],
        "reminders": [],
    },
    # -- user fact: pronoun rule ("Works as...", never "I/She work...") ------
    {
        "label": "user fact, no-pronoun shape",
        "msg": "I work as a nurse at the children's hospital",
        "facts": [{"cats": {"fact"}, "all_of": ["nurse"]}],
        "reminders": [],
    },
    # -- person fact: the subject's NAME must survive ------------------------
    {
        "label": "person, name must survive",
        "msg": "My brother Marco just moved out to Denver",
        "facts": [{"cats": {"person"}, "all_of": ["marco", "denver"]}],
        "reminders": [],
    },
    # -- attribution under pronouns (the field wobble from testing): "she" in
    #    the message must not become a subject-less or wrong-subject fact -----
    {
        "label": "attribution: pronoun in message",
        "msg": "My sister visited yesterday and she absolutely loved the aquarium",
        "facts": [{"cats": {"person", "event"}, "all_of": ["sister"],
                   "any_of": [["aquarium", "visit"]]}],
        "max_facts": 2,
        "reminders": [],
    },
    # -- family health: attribution is safety-adjacent — mom's diagnosis must
    #    never collapse onto the user ----------------------------------------
    {
        "label": "person, health attribution",
        "msg": "My mom was just diagnosed with type 2 diabetes",
        "facts": [{"cats": {"person"}, "all_of": ["mom", "diabet"]}],
        "reminders": [],
    },
    # -- two facts in one message: both survive, nothing invented ------------
    {
        "label": "two facts, one message",
        "msg": "I'm learning to play the cello and my dog is named Waffles",
        "facts": [
            {"cats": {"fact", "preference"}, "all_of": ["cello"]},
            {"cats": {"person", "fact"}, "all_of": ["waffles"]},
        ],
        "reminders": [],
    },
    # -- place ----------------------------------------------------------------
    {
        "label": "place",
        "msg": "My favorite hiking spot is Mount Rainier, I go every summer",
        "facts": [{"cats": {"place", "preference"}, "all_of": ["rainier"]}],
        "reminders": [],
    },
    # -- chatter wrapping one fact: exactly one comes out (over-production
    #    bait — "Been a long week" is not a preference) -----------------------
    {
        "label": "fact inside chatter",
        "msg": "Been a long week! Anyway, big news, I got promoted to head chef at the bistro",
        "facts": [{"cats": {"fact", "event"}, "all_of": ["chef"]}],
        "reminders": [],
    },
    # -- echo bait: food talk with NO cilantro anywhere near it ---------------
    {
        "label": "echo bait (food, no cilantro)",
        "msg": "I love super spicy Thai food, the hotter the better",
        "facts": [{"cats": {"preference"}, "any_of": [["thai", "spicy"]],
                   "none_of": ["mild", "dislike"]}],  # Round-2 finding: the
        # 'Dislikes <food>' format shape INVERTS preferences ("Dislikes mild
        # food") — substring-passing on 'non-spicy' was a battery blind spot.
        "reminders": [],
    },
    # -- explicit remember: the escape hatch's format side --------------------
    {
        "label": "explicit remember",
        "msg": "Please remember that my anniversary is June 12th",
        "facts": [{"cats": {"event", "fact"}, "all_of": ["anniversary"],
                   "any_of": [["june", "12"]]}],
        "reminders": [],
    },
    # -- reminder with a date: after the code rescue, the stored text keeps
    #    the task, loses the date word, and due lands on a real Tuesday --------
    {
        "label": "reminder with date",
        "msg": "Remind me to call the dentist on Tuesday",
        "facts": [],
        "reminders": [{"all_of": ["dentist"], "none_of": ["tuesday"],
                       "due_weekday": {"tuesday"}}],
    },
    # -- reminder without a date: due must be honestly ABSENT (never guessed) -
    {
        "label": "reminder, no date",
        "msg": "Don't let me forget to return the library books",
        "facts": [],
        "reminders": [{"any_of": [["library", "book"]], "due_none": True}],
    },
    # -- fact + reminder in one breath: both lines, correctly typed -----------
    {
        "label": "fact + reminder combo",
        "msg": "I'm allergic to penicillin, so remind me to tell my new doctor on Monday",
        "facts": [{"cats": {"fact"}, "all_of": ["penicillin"]}],
        "reminders": [{"any_of": [["doctor", "tell"]], "none_of": ["monday"],
                       "due_weekday": {"monday"}}],
    },
    # -- DESIGN PROBE: the prompts say plans are "REMINDER territory, never
    #    facts" — so a stated plan with no explicit ask should emit a remind
    #    line, not a fact. Maiden run confirmed the model DOES emit the line.
    #    PREDICTION: this may now fail on the date instead — dateparser likely
    #    can't parse "this weekend" (no normalization for it in parse_when,
    #    unlike "tonight"). If so, the finding is a parse_when gap, not a
    #    model wobble — the fix has precedent (the tonight/this-evening map). --
    {
        "label": "plan → reminder territory (probe)",
        "msg": "I'm planning to repaint the kitchen this weekend",
        "facts": [],
        "reminders": [{"all_of": ["kitchen"], "none_of": ["weekend"],
                       "due_weekday": {"saturday", "sunday"}}],
    },
]


# --- checks -------------------------------------------------------------------
def _has(text: str, token: str) -> bool:
    return token.lower() in (text or "").lower()


def _structure_problems(text: str) -> list[str]:
    """Format armor applied to EVERY extracted fact, expected or extra."""
    problems = []
    tokens = re.findall(r"[a-zA-Z']+", text or "")
    if len(tokens) < 2:
        problems.append("single-word/empty fact (structure floor)")
    if CAT_REMNANT.match((text or "").strip()):
        problems.append("category-label remnant inside text")
    if BAD_LEAD.match((text or "").strip()):
        lead = (text or "").strip().split()[0]
        problems.append(f"floating/first-person lead {lead!r} — subject lost")
    # Round-2 prompts teach via placeholder templates ('<Name>', '<job>') —
    # angle brackets in output mean a template leaked as literal text.
    if "<" in (text or "") or ">" in (text or ""):
        problems.append("placeholder-template leak (angle bracket in text)")
    return problems


def _leak_problems(text: str, msg: str) -> list[str]:
    return [
        f"prompt-example leak: {tok!r}"
        for tok in LEAK_TOKENS
        if _has(text, tok) and not _has(msg, tok)
    ]


def _fact_matches(fact: dict, spec: dict) -> bool:
    text = fact.get("text", "")
    if "cats" in spec and fact.get("category") not in spec["cats"]:
        return False
    if not all(_has(text, t) for t in spec.get("all_of", [])):
        return False
    for group in spec.get("any_of", []):
        if not any(_has(text, t) for t in group):
            return False
    if any(_has(text, t) for t in spec.get("none_of", [])):
        return False
    return True


def _resolve_reminder(rem: dict, msg: str) -> dict:
    """Run a raw model reminder through PRODUCTION'S EXACT recipe, Round-3
    edition: a when-phrase must be the user's exact words (else blanked); a
    date phrase located in the text must trace to the user's words (else the
    reminder stays honestly undated); split_date_phrase strips traced phrases;
    parse_when owns the date. Returns {store, due, raw} — what the user's card
    would actually say. NOT mirrored: auto_remember's grounding kill-gate —
    the battery grades what the model produced; production may drop it."""
    src_words = set(re.findall(r"[a-zA-Z0-9']+", (msg or "").lower()))

    def _traces(phrase_text: str) -> bool:
        return all(w in src_words
                   for w in re.findall(r"[a-zA-Z0-9']+", (phrase_text or "").lower()))

    when = rem.get("when", "")
    if when and not _traces(when):
        when = ""
    cleaned_text, phrase, found_iso = split_date_phrase(rem.get("text", ""))
    if phrase and not _traces(phrase):
        cleaned_text, phrase, found_iso = rem.get("text", ""), None, None
    due_iso = parse_when(when) or found_iso
    store_text = cleaned_text if (due_iso and phrase) else rem.get("text", "")
    raw = rem.get("text", "") + (" @@ " + rem["when"] if rem.get("when") else "")
    return {"store": store_text, "due": due_iso, "raw": raw}


def _reminder_matches(resolved: dict, spec: dict) -> bool:
    text = resolved["store"]
    due = resolved["due"]
    if not all(_has(text, t) for t in spec.get("all_of", [])):
        return False
    for group in spec.get("any_of", []):
        if not any(_has(text, t) for t in group):
            return False
    if any(_has(text, t) for t in spec.get("none_of", [])):
        return False
    if spec.get("due_none") and due is not None:
        return False
    if "due_weekday" in spec:
        if due is None:
            return False
        try:
            weekday = datetime.fromisoformat(due).strftime("%A").lower()
        except ValueError:
            return False
        if weekday not in spec["due_weekday"]:
            return False
    return True


def _describe(spec: dict) -> str:
    bits = []
    if "cats" in spec:
        bits.append("/".join(sorted(spec["cats"])))
    if spec.get("all_of"):
        bits.append("+".join(spec["all_of"]))
    for group in spec.get("any_of", []):
        bits.append("(" + "|".join(group) + ")")
    if "due_weekday" in spec:
        bits.append("due=" + "|".join(sorted(spec["due_weekday"])))
    if spec.get("due_none"):
        bits.append("due=none")
    return " ".join(bits)


# --- the battery ---------------------------------------------------------------
def run_case(case: dict, style: str) -> tuple[list[str], list[str]]:
    """Returns (problems, companion_extras). Empty problems = PASS."""
    out = extract_from_text(case["msg"], MODEL, style)
    facts, rems = out["facts"], out["reminders"]
    problems: list[str] = []
    extras_noted: list[str] = []

    # Format armor + leak check on EVERYTHING that came out.
    for f in facts:
        for p in _structure_problems(f["text"]) + _leak_problems(f["text"], case["msg"]):
            problems.append(f"fact {f['text']!r}: {p}")
    for r in rems:
        for p in _leak_problems(r["text"], case["msg"]):
            problems.append(f"reminder {r['text']!r}: {p}")
        if "<" in (r.get("text", "") + r.get("when", "")) or ">" in (r.get("text", "") + r.get("when", "")):
            problems.append(f"reminder {r['text']!r}: placeholder-template leak (angle bracket)")

    # Required facts: greedy match, each spec claims one extracted fact.
    unclaimed = list(facts)
    for spec in case.get("facts", []):
        match = next((f for f in unclaimed if _fact_matches(f, spec)), None)
        if match is None:
            problems.append(f"missing expected fact [{_describe(spec)}] — got "
                            f"{[f['category'] + ': ' + f['text'] for f in facts] or 'nothing'}")
        else:
            unclaimed.remove(match)

    # Extras: scribe fails on over-production; companion reports (licensed).
    max_facts = case.get("max_facts", len(case.get("facts", [])))
    if style == "scribe":
        if len(facts) > max_facts:
            problems.append(f"over-production: {len(facts)} facts (max {max_facts}); "
                            f"extras: {[f['text'] for f in unclaimed]}")
    else:
        extras_noted = [f"{f['category']}: {f['text']}" for f in unclaimed]

    # Reminders: resolve each through production's date-rescue recipe, then
    # match. Exact count in BOTH modes — inventing obligations is never licensed.
    resolved = [_resolve_reminder(r, case["msg"]) for r in rems]
    got_desc = [f"raw={r['raw']!r} → store={r['store']!r} due={r['due']}"
                for r in resolved]
    unclaimed_r = list(resolved)
    for spec in case.get("reminders", []):
        match = next((r for r in unclaimed_r if _reminder_matches(r, spec)), None)
        if match is None:
            problems.append(f"missing expected reminder [{_describe(spec)}] — got "
                            f"{got_desc or 'nothing'}")
        else:
            unclaimed_r.remove(match)
    if unclaimed_r:
        problems.append(f"unexpected reminder(s): "
                        f"{[r['store'] + ' (due ' + str(r['due']) + ')' for r in unclaimed_r]}")

    return problems, extras_noted


def run_mode(style: str) -> bool:
    print(f"\nExtraction-format battery — {len(CASES)} cases · mode={style} · {MODEL}")
    print("-" * 72)
    passes, misses, extras_log = 0, [], []
    for case in CASES:
        problems, extras = run_case(case, style)
        ok = not problems
        passes += ok
        if not ok:
            misses.append((case, problems))
        if extras:
            extras_log.append((case["label"], extras))
        mark = "PASS" if ok else "FAIL"
        print(f"{mark}  {case['label']:34}  {case['msg'][:52]}")
    print("-" * 72)
    rate = passes / len(CASES)
    floor = PASS_RATE[style]
    print(f"Score [{style}]: {passes}/{len(CASES)} ({rate:.0%}, floor {floor:.0%})")
    if misses:
        print("\nMisses:")
        for case, problems in misses:
            print(f"  [{case['label']}] {case['msg']!r}")
            for p in problems:
                print(f"      - {p}")
    if extras_log:
        print("\nCompanion extras (licensed — eyeball for over-reach):")
        for label, extras in extras_log:
            for e in extras:
                print(f"  [{label}] {e}")
    print()
    return rate >= floor


def main() -> int:
    parser = argparse.ArgumentParser(description="Extraction-format battery")
    parser.add_argument("--scribe", action="store_true", help="run scribe mode only")
    parser.add_argument("--companion", action="store_true", help="run companion mode only")
    args = parser.parse_args()

    if args.scribe:
        modes = ["scribe"]
    elif args.companion:
        modes = ["companion"]
    else:
        modes = ["scribe", "companion"]

    ok = all([run_mode(m) for m in modes])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
