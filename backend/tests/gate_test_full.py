"""Extended gate battery — the full suite. ~75 cases across categories,
including the tricky near-misses where the gate's edges live. Run before
commits or after big prompt changes; the quick 16 (gate_test.py) stays the
after-every-edit check.

Labeling doctrine: memory errs toward LESS — genuinely ambiguous
cases are labeled NO. The friend test decides the rest: would a close friend
naturally remember this? THE LABELS ARE THE SPEC: if you disagree with any
expected verdict below, change it — the battery should encode YOUR judgment.

Run from the backend folder, venv active, Ollama running:

    python tests/gate_test_full.py        (~2 minutes)
"""

import sys
import pathlib
# Runs from backend/tests/ — put the backend folder on the path so
# `from memory import ...` works.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))
from collections import defaultdict

from memory import _worth_extracting

MODEL = "llama3.2:3b"   # keep in sync with EXTRACT_MODEL in app.py

# (category, message, expected_verdict)
CASES = [
    # --- Preferences & favorites (YES) --------------------------------------
    ("preferences", "I prefer the mountains over the beach", True),
    ("preferences", "Maple trees are my favorite", True),
    ("preferences", "Autumn is my favorite season", True),
    ("preferences", "My favorite team is the Sounders", True),
    ("preferences", "I can't stand olives", True),
    ("preferences", "Jazz is my favorite music to work to", True),
    ("preferences", "I always order my coffee black", True),
    ("preferences", "I used to love sushi but I've gone off it completely", True),

    # --- Biography & life events (YES) ---------------------------------------
    ("biography", "I broke my arm when I was 5", True),
    ("biography", "I threw javelin in college", True),
    ("biography", "I grew up in a small town in Ohio", True),
    ("biography", "I lived in Prague for two years after school", True),
    ("biography", "My birthday is October 12", True),
    ("biography", "I ran my first marathon last year", True),
    ("biography", "My first job was washing dishes at a diner", True),
    ("biography", "We got married in 2019", True),

    # --- Family & people (YES) ------------------------------------------------
    ("family", "My sister Maya is visiting from Oregon next month", True),
    ("family", "My sister lives in Denver", True),
    ("family", "My mom worked as a nurse for thirty years", True),
    ("family", "Our dog is named Biscuit", True),
    ("family", "My wife is allergic to shellfish", True),
    ("family", "My daughter starts kindergarten in the fall", True),

    # --- Health (YES) -----------------------------------------------------------
    ("health", "I'm allergic to penicillin", True),
    ("health", "I've been vegetarian for ten years", True),
    ("health", "My left knee acts up when I run", True),
    ("health", "I need glasses for driving", True),

    # --- Plans & ongoing pursuits (YES) ----------------------------------------
    ("plans", "We're moving to Fort Collins in March", True),
    ("plans", "I'm learning Italian", True),
    ("plans", "I'm training for a 10k this fall", True),
    ("plans", "I start a new job next month", True),
    ("plans", "We're remodeling the kitchen this summer", True),
    ("plans", "I'm saving up for a trip to Japan", True),

    # --- Reminders (YES) ---------------------------------------------------------
    ("reminders", "Remind me to call the vet on Friday", True),
    ("reminders", "Don't let me forget to take the trash out tonight", True),
    ("reminders", "Remind me to email Priya tomorrow morning", True),
    ("reminders", "I need you to remind me about my mom's birthday next week", True),
    ("reminders", "Remind me to pay rent on the 1st", True),
    ("reminders", "Don't let me forget sunscreen for the hike Saturday", True),

    # --- Explicit remember-asks: the escape hatch. MUST be 100%. -------------
    ("explicit", "Remember that my birthday is October 12", True),
    ("explicit", "Please remember that I don't eat gluten", True),
    ("explicit", "Remember this: my daughter starts kindergarten in the fall", True),

    # --- Questions (NO) ------------------------------------------------------------
    ("questions", "What's the capital of France?", False),
    ("questions", "How do I write a for loop in Python?", False),
    ("questions", "What do you think about electric cars?", False),
    ("questions", "Can you explain how RSS feeds work?", False),
    ("questions", "Should I use React or Vue for this?", False),
    ("questions", "What's a good book to read this summer?", False),

    # --- Task requests (NO) ----------------------------------------------------------
    ("tasks", "Write me a short email declining the invitation", False),
    ("tasks", "Summarize this article for me", False),
    ("tasks", "Can you write me a python loop real quick", False),
    ("tasks", "Translate this sentence into Spanish", False),
    ("tasks", "Make me a packing list for a weekend trip", False),
    ("tasks", "Help me brainstorm names for the feature", False),

    # --- Chatter & reactions (NO) ------------------------------------------------------
    ("chatter", "The galaxy view looks really cool", False),
    ("chatter", "Thanks, that worked great!", False),
    ("chatter", "This project has been really fun to build", False),
    ("chatter", "Hmm, I'm not sure about that color choice honestly", False),
    ("chatter", "Good morning! Ready to get started?", False),
    ("chatter", "lol that's perfect", False),
    ("chatter", "That makes sense, let's do it", False),
    ("chatter", "You're getting better at this!", False),

    # --- Near-misses: the gate's edges (mostly NO by the less-is-more doctrine) ---------
    ("near-miss", "I should really call the vet one of these days", False),  # musing, not a reminder ask
    ("near-miss", "Maybe I'll go skiing this weekend", False),               # vague maybe, not a plan
    ("near-miss", "I'm so tired today", False),                              # transient state
    ("near-miss", "I had pizza for lunch", False),                           # transient event
    ("near-miss", "People say autumn in Colorado is beautiful", False),      # general claim, not personal
    ("near-miss", "My coworker Dave was really annoying in the meeting", False),  # transient gripe
    ("near-miss", "We should add dark mode to the app", False),              # project suggestion
    ("near-miss", "Remember when I told you about my sister?", False),       # question about memory
    ("near-miss", "Someday I'd love to see the northern lights", True),      # stated aspiration = friend remembers
    ("near-miss", "What do you think will take off?", False),                # the crow's shiny object, immortalized
]


def main():
    passes = 0
    by_cat = defaultdict(lambda: [0, 0])  # category -> [pass, total]
    fails = []
    print(f"\nExtended gate battery — {len(CASES)} cases against {MODEL}\n" + "=" * 66)
    current_cat = None
    for cat, text, expected in CASES:
        if cat != current_cat:
            print(f"\n--- {cat} ---")
            current_cat = cat
        verdict = _worth_extracting(text, MODEL)
        ok = verdict == expected
        passes += ok
        by_cat[cat][0] += ok
        by_cat[cat][1] += 1
        if not ok:
            fails.append((cat, text, expected))
        mark = "PASS" if ok else "FAIL"
        print(f"{mark}  want={'YES' if expected else 'NO ':3}  got={'YES' if verdict else 'NO ':3}  {text}")

    print("\n" + "=" * 66)
    for cat, (p, t) in by_cat.items():
        print(f"{cat:12} {p}/{t}")
    print("-" * 20)
    print(f"TOTAL        {passes}/{len(CASES)}  ({100 * passes // len(CASES)}%)")
    if fails:
        print("\nMisses:")
        for cat, text, expected in fails:
            direction = "too strict" if expected else "too loose"
            print(f"  [{cat} / {direction}] {text!r}")
    print()
    return 0 if passes == len(CASES) else 1


if __name__ == "__main__":
    sys.exit(main())
