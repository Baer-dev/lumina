"""Wikipedia — the FOURTH tool, and the honesty centerpiece: factual questions
answered from FETCHED encyclopedia text instead of the model's confidently-
wrong memory. Everything else in the product MANAGES fallibility (disclaimer,
grounding gate, receipts); this feature CORRECTS it.

OFF by default; consent-gated in Settings (the ladder pattern, rung 2: public
API, no key). Two jobs live here:

  worth_grounding(text, model) — the GATE: a tiny model call that judges
      whether THIS message needs a factual lookup (intent judgment — NO
      KEYWORDS, ever) and names the topic. One call, one contract: a short
      topic, or NO.
  lookup(topic) — the FETCH: code does everything (search → summary extract →
      sanitize → truncate). The model never fetches, never picks URLs, never
      sees raw HTML. Returns {title, extract, url} or None.

SECURITY POSTURE — encyclopedia text is still UNTRUSTED text (same doctrine
as news.py): the extract is sanitized at the door (control/bidi chars out,
angle brackets neutralized, hard length cap), and the caller wraps it in
delimited this-is-DATA framing. Defense in layers.

The Wikimedia REST APIs used (both free, keyless):
  search:  https://en.wikipedia.org/w/rest.php/v1/search/page?q=...&limit=3
  summary: https://en.wikipedia.org/api/rest_v1/page/summary/{key}

Standalone smoke test (run this FIRST, before wiring anything into chat):

    python tools/wikipedia.py "blue whale"
    python tools/wikipedia.py "xyzzyplugh nonsense"   # the honest-miss path
"""

import json
import re
import time
from urllib.parse import quote

SEARCH_URL = "https://en.wikipedia.org/w/rest.php/v1/search/page?q={q}&limit=3"
SUMMARY_URL = "https://en.wikipedia.org/api/rest_v1/page/summary/{key}"

# Wikimedia etiquette: identify yourself. A generic UA gets throttled.
HEADERS = {"User-Agent": "Lumina/1.0 (local personal AI; hobby project)"}

TIMEOUT = 6           # seconds — a slow lookup should degrade, not hang chat
EXTRACT_CAP = 1200    # chars — a 3B drowns in full articles; the summary is the dose

# In-memory cache: {topic_lower: (timestamp, result_or_None)}. 30 minutes.
# Misses are cached too — retrying a hopeless topic every message is rude
# to Wikipedia and slow for the user.
_cache: dict = {}
CACHE_SECONDS = 30 * 60

_WS_RE = re.compile(r"\s+")


# --- the gate -----------------------------------------------------------------
_GATE_SYSTEM = (
    "You decide whether the user's message needs a factual lookup in an "
    "encyclopedia before answering.\n\n"
    "Output ONLY one of:\n"
    "- a short lookup topic (1-4 words), if the message asks about verifiable "
    "world knowledge: a thing, a place, an animal, a historical person or "
    "event, science, or how something works\n"
    "- NO, if it does not\n\n"
    "Never look up: greetings or chat, anything about the person's own life "
    "or people they know, opinions or advice, tasks (reminders, writing, "
    "math, code), or things the person told you themselves.\n"
    "'how big is <an animal>' → '<the animal>'\n"
    "'when did <a historical event> happen' → '<the event>'\n"
    "'what should I make for dinner' → NO\n"
    "'remind me to <do a task>' → NO\n\n"
    "Output the SUBJECT to look up, never the answer itself: 'who invented "
    "<a device>' → '<the device>', 'what's the capital of <a country>' → "
    "'<the country> capital'. You may be wrong about answers — the lookup "
    "exists to check.\n\n"
    "Output the topic words alone, or NO. Nothing else."
)


def worth_grounding(user_text: str, model: str) -> str | None:
    """The grounding gate: returns a short lookup topic, or None. One tiny
    call, temperature 0, hard-capped output — the extraction-gate recipe,
    third verse. All failure directions are gentle: a false NO is just
    today's status quo (answer from memory); a false topic is one wasted
    fetch and a still-grounded answer."""
    text = (user_text or "").strip()
    if not text:
        return None
    import ollama
    try:
        resp = ollama.chat(
            model=model,
            messages=[
                {"role": "system", "content": _GATE_SYSTEM},
                {"role": "user", "content": text},
            ],
            options={"temperature": 0, "num_predict": 12},
        )
    except Exception as e:
        print(f"[lumina] wiki gate call failed: {e}")
        return None
    raw = (resp["message"]["content"] or "").strip().splitlines()[0].strip()
    raw = raw.strip("\"'`.,:;")
    if not raw or raw.upper() == "NO":
        return None
    words = raw.split()
    if len(words) > 6:   # a topic is a phrase, not a sentence — over-long = wobble
        return None
    topic = " ".join(words)
    # ANSWER-BLURTING GUARD (battery finding, 7/4/26): asked for a lookup
    # TOPIC, the model sometimes blurts the ANSWER ('Who invented the
    # telephone?' → 'Alexander Graham Bell'). A right answer is accidentally
    # a fine search key — but a WRONG one fetches the wrong article, and the
    # reply comes back wearing an unearned citation: the one outcome this
    # feature must never produce. Code converts the whole class to the
    # gentle direction: the topic must share a content word with the message
    # (the gate names what it READ, not what it recalled) or the lookup is
    # skipped — today's status quo, nothing lost.
    msg_words = set(re.findall(r"[a-zA-Z0-9']+", text.lower()))
    topic_words = [w for w in re.findall(r"[a-zA-Z0-9']+", topic.lower()) if len(w) > 2]

    def _traces(w: str) -> bool:
        if w in msg_words:
            return True
        return any(
            len(s) > 3 and len(w) > 3 and (s.startswith(w[:4]) or w.startswith(s[:4]))
            for s in msg_words
        )

    if not topic_words or not any(_traces(w) for w in topic_words):
        print(f"[lumina] wiki gate topic doesn't trace to the message "
              f"({topic!r}) — skipping lookup")
        return None
    return topic


# --- the fetch ------------------------------------------------------------------
def _clean_extract(raw: str) -> str:
    """Sanitize the summary extract. The API returns plain text, but trust is
    earned at the door, not assumed: strip control/bidi/zero-width characters,
    neutralize angle brackets (nothing downstream should ever see a '<'),
    collapse whitespace, cap length on a sentence-ish boundary."""
    text = str(raw or "")
    text = "".join(
        c for c in text
        if (c.isprintable() or c in "\n ") and not _is_bidi_or_zerowidth(c)
    )
    text = text.replace("<", " ").replace(">", " ")
    text = _WS_RE.sub(" ", text).strip()
    if len(text) > EXTRACT_CAP:
        cut = text[:EXTRACT_CAP]
        # prefer ending at the last sentence boundary in range, if a decent one exists
        last_period = cut.rfind(". ")
        if last_period > EXTRACT_CAP // 2:
            cut = cut[: last_period + 1]
        text = cut.rstrip() + " …"
    return text


def _is_bidi_or_zerowidth(c: str) -> bool:
    o = ord(c)
    return (
        o in (0x200B, 0x200C, 0x200D, 0xFEFF)
        or 0x202A <= o <= 0x202E
        or 0x2066 <= o <= 0x2069
    )


def _get_json(url: str):
    """One guarded GET. Returns parsed JSON or None — every failure mode
    (no requests, timeout, non-200, bad JSON) degrades to None, and the
    caller's honest-miss path takes it from there."""
    try:
        import requests
    except ImportError:
        print("[lumina] requests is not installed in this environment — "
              "Wikipedia grounding is unavailable. (pip install requests)")
        return None
    try:
        resp = requests.get(url, headers=HEADERS, timeout=TIMEOUT)
        if resp.status_code != 200:
            return None
        return resp.json()
    except Exception as e:
        print(f"[lumina] wikipedia fetch failed: {e}")
        return None


def lookup(topic: str) -> dict | None:
    """Search → best page → summary extract. Returns {title, extract, url}
    or None (not found / disambiguation dead-end / network trouble — all of
    which the chat layer turns into the honest 'no solid result').

    Disambiguation handling: if the top result is a disambiguation page,
    try the next search result — a real article beats a signpost."""
    topic = (topic or "").strip()
    if not topic:
        return None
    key_l = topic.lower()
    hit = _cache.get(key_l)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]

    result = None
    search = _get_json(SEARCH_URL.format(q=quote(topic)))
    pages = (search or {}).get("pages") or []
    for page in pages[:3]:
        page_key = page.get("key")
        if not page_key:
            continue
        summary = _get_json(SUMMARY_URL.format(key=quote(page_key, safe="")))
        if not summary:
            continue
        if summary.get("type") == "disambiguation":
            continue  # a signpost, not an article — try the next result
        extract = _clean_extract(summary.get("extract", ""))
        if len(extract) < 40:  # an empty-ish stub grounds nothing
            continue
        result = {
            "title": _clean_extract(summary.get("title", ""))[:120] or page_key,
            "extract": extract,
            "url": ((summary.get("content_urls") or {}).get("desktop") or {}).get("page"),
        }
        break

    _cache[key_l] = (time.time(), result)
    return result


# --- standalone smoke test -------------------------------------------------------
if __name__ == "__main__":
    import sys
    topic = " ".join(sys.argv[1:]) or "blue whale"
    print(f"Looking up: {topic!r}\n" + "-" * 60)
    found = lookup(topic)
    if found:
        print(f"TITLE:   {found['title']}")
        print(f"URL:     {found['url']}")
        print(f"EXTRACT: {found['extract'][:300]}{'…' if len(found['extract']) > 300 else ''}")
        print(f"\n({len(found['extract'])} chars after sanitize/cap)")
    else:
        print("No solid result — the honest-miss path. (If this was a real "
              "topic, check network/requests; misses cache for 30 min.)")
