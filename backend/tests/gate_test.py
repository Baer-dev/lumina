"""Gate calibration battery — run this instead of chatting one test message at
a time. It fires a set of known-verdict messages at the extraction gate and
prints a scorecard, so tuning the gate prompt becomes: edit prompt → run this
→ read the score. (The gate runs at temperature 0, so results are stable.)

Run from the backend folder, venv active, Ollama running:

    python tests/gate_test.py
"""

import sys
import pathlib
# Runs from backend/tests/ — put the backend folder on the path so
# `from memory import ...` works.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from memory import _worth_extracting

MODEL = "llama3.2:3b"   # keep in sync with EXTRACT_MODEL in app.py

# (message, expected_verdict)
CASES = [
    # --- should be YES: facts, preferences, life events, reminders ---------
    ("I prefer the mountains over the beach", True),
    ("Maple trees are my favorite", True),
    ("Autumn is my favorite season", True),
    ("I threw javelin in college", True),
    ("I broke my arm when I was 5", True),
    ("My favorite team is the Sounders", True),
    ("My sister Maya is visiting from Oregon next month", True),
    ("Remind me to call the vet on Friday", True),
    ("Don't let me forget to water the plants this weekend", True),
    # --- should be NO: chatter, questions, task requests --------------------
    ("The galaxy view looks really cool", False),
    ("What do you think will take off?", False),
    ("Thanks, that worked great!", False),
    ("Can you write me a python loop real quick", False),
    ("What's the weather looking like today?", False),
    ("This project has been really fun to build", False),
    ("Hmm, I'm not sure about that color choice honestly", False),
]


def main():
    passes, fails = 0, []
    print(f"\nGate battery — {len(CASES)} cases against {MODEL}\n" + "-" * 62)
    for text, expected in CASES:
        verdict = _worth_extracting(text, MODEL)
        ok = verdict == expected
        passes += ok
        if not ok:
            fails.append((text, expected, verdict))
        mark = "PASS" if ok else "FAIL"
        print(f"{mark}  want={'YES' if expected else 'NO ':3}  got={'YES' if verdict else 'NO ':3}  {text}")
    print("-" * 62)
    print(f"Score: {passes}/{len(CASES)}")
    if fails:
        print("\nMisses:")
        for text, expected, verdict in fails:
            direction = "too strict" if expected else "too loose"
            print(f"  [{direction}] {text!r}")
    print()
    return 0 if passes == len(CASES) else 1


if __name__ == "__main__":
    sys.exit(main())
