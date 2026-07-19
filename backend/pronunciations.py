"""Pronunciations — teach Lumina how to say things.

Lumina's voice (Kokoro) turns text into sounds using misaki's LEXICON: a
large dictionary of English words and the sounds they make. It's a good
dictionary — it knows "schadenfreude" and "sesquipedalian". What it doesn't
know is foreign proper nouns: Trastevere, Siobhan, Ponte Vecchio.

For words it doesn't know, Lumina SAYS NOTHING. She skips them.

That silence is deliberate. The alternative — guessing — means confidently
mispronouncing a name, which is a small lie, and this app doesn't tell those.
(We tested the alternatives. A letter-to-sound model rendered "schadenfreude"
as "SHAY-dn-frord" without hesitation.)

So instead: you teach her. Two places, one format:

  ~/YourAI/pronunciations.json      — YOUR words. Loads last, wins every
                                      conflict: the person outranks any pack.
  ~/YourAI/pronunciations/*.json    — word PACKS. Every .json in the folder
                                      loads, alphabetical order. Installing a
                                      pack IS dropping a file here.

The format is deliberately boring — a plain mapping, nothing else:

    {
      "Trastevere": "tɹɑstˈɛvɛɹɛ",
      "Siobhan": "ʃɪvˈɔn"
    }

Any pack is a valid personal file and vice versa; anyone can open one in
Notepad and understand it in five seconds. One word per entry — she reads
word by word, so "Ponte Vecchio" is taught as "Ponte" and "Vecchio".

Every sound is checked against misaki's alphabet when it loads. A typo is
REJECTED with an explanation naming the file it came from, never silently
accepted. She will not learn to say something wrong — and one broken pack
can never poison the others.

See PRONUNCIATION_GUIDE.md for the alphabet and worked examples.
"""

import json
from pathlib import Path

# Your own words — loads LAST, wins every conflict.
PRONUNCIATIONS_FILE = Path.home() / "YourAI" / "pronunciations.json"
# Word packs — every *.json here loads first, alphabetical order (a
# deterministic rule for the rare cross-pack conflict, not a mystery).
PACKS_DIR = Path.home() / "YourAI" / "pronunciations"


def _read_entries(path: Path) -> tuple[dict, list[str]]:
    """One file in, its raw mapping out — or a problem naming the file."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as e:
        return {}, [f"{path.name} isn't valid JSON (line {e.lineno}): {e.msg}"]
    except OSError as e:
        return {}, [f"Couldn't read {path.name}: {e}"]
    if not isinstance(raw, dict):
        return {}, [f'{path.name} should look like {{"Word": "sounds", ...}}']
    return raw, []


def _validate(raw: dict, vocab, source: str) -> tuple[dict, list[str]]:
    """Check every entry against misaki's alphabet. Problems carry the
    source filename so a bad pack names itself."""
    accepted: dict[str, str] = {}
    problems: list[str] = []

    for word, sounds in raw.items():
        if not isinstance(word, str) or not isinstance(sounds, str):
            problems.append(
                f'{source}: "{word}": both the word and its sounds must be text.'
            )
            continue
        # An innocent stray space at either end shouldn't fail validation —
        # trim first, judge second.
        word, sounds = word.strip(), sounds.strip()
        if not word or not sounds:
            problems.append(f'{source}: "{word}": empty entries are skipped.')
            continue
        if any(c.isspace() for c in word):
            problems.append(
                f'{source}: "{word}": one word per entry — she reads word by '
                'word, so teach "Ponte Vecchio" as "Ponte" and "Vecchio", '
                "two entries."
            )
            continue
        if any(c.isspace() for c in sounds):
            # Without this, the generic message below would print an
            # INVISIBLE character as the offending symbol. Name it instead.
            problems.append(
                f'{source}: "{word}": there\'s a space in the sounds — sounds '
                "must be one unbroken run of symbols."
            )
            continue
        unknown = sorted({c for c in sounds if c not in vocab})
        if unknown:
            problems.append(
                f'{source}: "{word}": these symbols aren\'t in the alphabet: '
                + " ".join(unknown)
                + " (see PRONUNCIATION_GUIDE.md)"
            )
            continue
        accepted[word] = sounds

    return accepted, problems


def load_into(lexicon, british: bool) -> dict:
    """Merge every teaching file into a misaki Lexicon.

    Load order: packs (alphabetical), then YOUR file last. Later loads
    overwrite earlier ones, so on any conflict the person outranks the pack.
    Words land in `golds` — the trusted tier — taking priority over any
    guessed pronunciation.

    Returns a report the caller can log or serve:
      {
        "learned":  <unique words taught, after conflict resolution>,
        "files":    [{"file": name, "learned": n}, ...]  # n = that file's
                                                         # own contribution
        "problems": [str, ...]  # each prefixed with its source filename
      }
    Problems are returned rather than swallowed: if a word didn't take, the
    person should be able to find out why.
    """
    report: dict = {"learned": 0, "files": [], "problems": []}

    sources: list[Path] = []
    if PACKS_DIR.is_dir():
        sources.extend(sorted(PACKS_DIR.glob("*.json"), key=lambda p: p.name.lower()))
    if PRONUNCIATIONS_FILE.exists():
        sources.append(PRONUNCIATIONS_FILE)  # last = wins
    if not sources:
        return report

    try:
        from misaki.en import US_VOCAB, GB_VOCAB, Lexicon
    except ImportError as e:
        report["problems"].append(f"Couldn't reach misaki's alphabet: {e}")
        return report

    vocab = GB_VOCAB if british else US_VOCAB

    merged: dict[str, str] = {}
    for path in sources:
        raw, read_problems = _read_entries(path)
        accepted, entry_problems = _validate(raw, vocab, path.name)
        merged.update(accepted)  # dict order does the precedence work
        report["files"].append({"file": path.name, "learned": len(accepted)})
        report["problems"].extend(read_problems + entry_problems)

    if merged:
        # grow_dictionary gives capitalization variants for free, so teaching
        # "siobhan" also teaches "Siobhan".
        lexicon.golds.update(Lexicon.grow_dictionary(merged))

    # Unique count AFTER conflict resolution — the honest total.
    report["learned"] = len(merged)
    return report
