"""The memory engine — the heart of the system.

A memory is human-readable text the user can see and edit, PLUS a 768-dim
embedding (a 'semantic fingerprint' from nomic-embed-text) that lets the engine
find memories by MEANING rather than keywords.

Two stores, kept in lockstep (the scope's "single writer" rule):
  - memory.json  : human-facing — the readable text/metadata the user sees & edits
  - LanceDB table: machine-facing — the fingerprints, for semantic search

memory.py is the ONLY writer. Every op touches BOTH stores together, so they can
never drift. This module is step one: add() + get_all(). Search/edit/delete/pin
come next.
"""

import json
import time
import uuid
from pathlib import Path

import ollama
import lancedb
import pyarrow as pa

MEMORY_DIR = Path.home() / "YourAI" / "memory"
JSON_PATH = MEMORY_DIR / "memory.json"
LANCE_PATH = MEMORY_DIR / "lance"

EMBED_MODEL = "nomic-embed-text"
EMBED_DIM = 768  # nomic-embed-text produces 768-dim vectors — fixed; don't switch models
TABLE_NAME = "memories"


def _ensure_dirs():
    MEMORY_DIR.mkdir(parents=True, exist_ok=True)


def _embed(text: str) -> list[float]:
    """Turn text into its 768-dim semantic fingerprint via nomic (through the
    Ollama instance already running for chat)."""
    try:
        resp = ollama.embeddings(model=EMBED_MODEL, prompt=text)
        return resp["embedding"]
    except Exception as e:
        if "not found" in str(e).lower():
            # The embedder isn't on this machine (the interrupted-pull hole,
            # VM 7/11). Start fetching it in the background and fail with a
            # sentence instead of a stack trace — self-healing memory.
            try:
                import wizard
                wizard.ensure_embedder()
            except Exception:
                pass
            raise ValueError("Her memory's filing system is still arriving on "
                             "this computer — try again in a minute or two.") from e
        raise


# --- the readable JSON store ------------------------------------------------
def _read_json() -> list:
    if not JSON_PATH.exists():
        return []
    try:
        return json.loads(JSON_PATH.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return []


def _write_json(memories: list):
    _ensure_dirs()
    JSON_PATH.write_text(
        json.dumps(memories, indent=2, ensure_ascii=False), encoding="utf-8"
    )


# --- the LanceDB vector store -----------------------------------------------
def _table():
    """Open (or create) the LanceDB memories table. It lives as plain files in
    ~/YourAI/memory/lance/ — no server, just a folder on disk."""
    _ensure_dirs()
    db = lancedb.connect(str(LANCE_PATH))
    if TABLE_NAME in db.table_names():
        return db.open_table(TABLE_NAME)
    # Define the schema explicitly so the vector column has the right dimension.
    schema = pa.schema([
        pa.field("id", pa.string()),
        pa.field("text", pa.string()),
        pa.field("vector", pa.list_(pa.float32(), EMBED_DIM)),
    ])
    return db.create_table(TABLE_NAME, schema=schema)


# --- public surface (step one) ----------------------------------------------
def add(text: str, source: str = "you told me", category: str = "fact") -> dict:
    """Create a memory: embed it, write to BOTH stores together, return it."""
    text = (text or "").strip()
    if not text:
        raise ValueError("memory text is empty")

    if category not in CATEGORIES:
        category = "fact"

    mem_id = "mem_" + uuid.uuid4().hex[:12]
    vector = _embed(text)

    record = {
        "id": mem_id,
        "text": text,
        "source": source,
        "created": time.time(),
        "pinned": False,
        "category": category,  # fact | person | event | place | preference (editable)
    }

    # Write the readable store.
    memories = _read_json()
    memories.append(record)
    _write_json(memories)

    # Write the vector store (id + text + fingerprint).
    _table().add([{"id": mem_id, "text": text, "vector": vector}])

    return record


def get_all() -> list:
    """The bank view — every memory's readable record (no vectors), newest first."""
    memories = _read_json()
    memories.sort(key=lambda m: m.get("created", 0), reverse=True)
    return memories


def get_relevant(query: str, limit: int = 5, threshold: float = 0.40) -> list:
    """Semantic search — the heart of the engine. Given the user's message, find
    the memories whose MEANING is closest, not whose words match.

    How it works:
      1. Embed the query with the SAME model that embedded the memories (so they
         live in one shared 768-dim 'meaning space' and are comparable).
      2. Ask LanceDB for the nearest memories by vector distance.
      3. Convert distance → a 0-1 similarity score (higher = more relevant).
      4. Keep only those above the threshold (this prevents the 'firehose' — a
         number, not keywords, decides what's relevant).
      5. Return them ranked, each with its score, merged with the readable record.
    """
    query = (query or "").strip()
    if not query:
        return []

    memories = _read_json()
    if not memories:
        return []

    qvec = _embed(query)

    # LanceDB returns the nearest rows by vector distance. We ask for a few more
    # than `limit` so the threshold has room to filter before we cap.
    results = (
        _table()
        .search(qvec)
        .metric("cosine")
        .limit(limit * 3)
        .to_list()
    )

    # Index the readable records by id so we can merge in text/source/pinned.
    by_id = {m["id"]: m for m in memories}

    scored = []
    for row in results:
        # LanceDB returns cosine DISTANCE in `_distance` (0 = identical meaning,
        # higher = less alike). Similarity is 1 - distance.
        distance = row.get("_distance", 1.0)
        score = 1.0 - distance
        if score < threshold:
            continue
        record = by_id.get(row["id"])
        if record:
            scored.append({**record, "score": round(score, 3)})

    scored.sort(key=lambda m: m["score"], reverse=True)
    return scored[:limit]


def edit(mem_id: str, new_text: str) -> dict | None:
    """Edit a memory's text. CRITICAL: re-embed so the fingerprint matches the
    NEW meaning — otherwise the memory would match by its OLD meaning while
    showing new text. This re-embed is what makes "shape a memory → watch
    behavior change instantly" actually work. Updates BOTH stores together."""
    new_text = (new_text or "").strip()
    if not new_text:
        raise ValueError("memory text is empty")

    memories = _read_json()
    record = next((m for m in memories if m["id"] == mem_id), None)
    if record is None:
        return None

    # Update the readable store.
    record["text"] = new_text
    _write_json(memories)

    # Re-embed and update the vector store: delete the old row, add the new.
    new_vector = _embed(new_text)
    tbl = _table()
    tbl.delete(f"id = '{mem_id}'")
    tbl.add([{"id": mem_id, "text": new_text, "vector": new_vector}])

    return record


def delete(mem_id: str) -> bool:
    """Delete a memory from BOTH stores. Returns True if it existed."""
    memories = _read_json()
    remaining = [m for m in memories if m["id"] != mem_id]
    if len(remaining) == len(memories):
        return False  # nothing removed

    _write_json(remaining)
    _table().delete(f"id = '{mem_id}'")
    return True


def set_pinned(mem_id: str, pinned: bool) -> dict | None:
    """Pin or unpin a memory (pinned memories get priority in recall later).
    Only touches the readable store — pinning doesn't change the embedding."""
    memories = _read_json()
    record = next((m for m in memories if m["id"] == mem_id), None)
    if record is None:
        return None
    record["pinned"] = bool(pinned)
    _write_json(memories)
    return record


# Valid memory categories (the graph colors nodes by these).
CATEGORIES = ("fact", "person", "event", "place", "preference")


def set_category(mem_id: str, category: str) -> dict | None:
    """Change a memory's category (editable in the graph's panel). Only touches
    the readable store — category doesn't affect the embedding."""
    if category not in CATEGORIES:
        raise ValueError(f"invalid category: {category}")
    memories = _read_json()
    record = next((m for m in memories if m["id"] == mem_id), None)
    if record is None:
        return None
    record["category"] = category
    _write_json(memories)
    return record


def _backfill_categories():
    """Existing memories (added before categories) get a default 'fact' so the
    graph can color them. Run once on import; harmless if already done."""
    memories = _read_json()
    changed = False
    for m in memories:
        if "category" not in m:
            m["category"] = "fact"
            changed = True
    if changed:
        _write_json(memories)


_backfill_categories()


# --- Auto-extraction --------------------------------------------------------
# A focused, CONSERVATIVE prompt: pull only durable, useful facts about the
# person. Err toward saving nothing rather than over-collecting. The model
# returns one short memory per line, or "NONE".
_EXTRACT_SYSTEM = (
    "You extract durable, long-term facts that the user EXPLICITLY STATES in a "
    "single message. Each fact gets a category. Output format: one fact per line "
    "as 'category: fact' (e.g. 'preference: Dislikes cilantro' — format example only, never copy it).\n"
    "SHAPE RULES: each fact must be a short COMPLETE sentence (4-15 words) that "
    "makes sense on its own — 'Their favorite color is blue', never just 'blue'. "
    "One fact = one clause of the message: NEVER merge two separate statements "
    "into one fact. If a clause is unclear to you, skip it entirely.\n\n"
    "CATEGORIES (pick the best fit):\n"
    "- person: a fact about someone in the user's life (family, friends, "
    "coworkers). KEEP their name and relationship.\n"
    "- place: a location that matters to the user (where they live, a favorite "
    "spot).\n"
    "- event: a time-bound happening (a visit, a trip, an appointment).\n"
    "- preference: a like, dislike, or taste.\n"
    "- fact: a general durable fact about the user that fits no other category "
    "(their job, etc.).\n\n"
    "STRICT RULES — follow exactly:\n"
    "- Extract ONLY what the user explicitly states in THIS message. Use ONLY "
    "the words and meaning actually present.\n"
    "- KEEP proper nouns the user states (names, places): if they name a "
    "person or a place, the fact keeps that exact name. Use ONLY names from "
    "THIS message — never a name from these instructions or from anywhere "
    "else. Shape: 'person: <their stated name> (<relationship>) <detail>' — "
    "and the fact is about ANNA, not the user.\n"
    "- Attribute each fact to the RIGHT subject. A fact about the user's sister "
    "is about the sister, not the user. Do not collapse other people's facts "
    "onto the user.\n"
    "- For facts about the USER, state them plainly without a pronoun "
    "(e.g. 'Works as a credit analyst', not 'He works...').\n"
    "- NEVER infer, guess, or extrapolate. 'probably some hiking' is NOT a fact.\n"
    "- NEVER invent facts, names, or details not in the message.\n"
    "- NEVER repeat facts from earlier in the conversation — only this message.\n"
    "- Questions, small talk, task requests, and comments about the current "
    "conversation or project are NOT facts. Only note SIGNIFICANT, LASTING facts "
    "about their life — things worth remembering months from now.\n"
    "- NEVER output the example placeholders from these instructions. Every fact "
    "must be built from words the user actually wrote in this message.\n"
    "- Plans, intentions, and tasks the user means to DO ('planning to order "
    "leather Sunday') are REMINDER territory, never facts.\n"
    "REMINDERS: If the user asks to be reminded about something, or asks you not "
    "to let them forget something, output a line: 'remind: <the thing> @@ <when, "
    "in their exact words>'. If they gave no time, omit the ' @@ ...' part. A "
    "reminder request is a REQUEST, not a fact about them — do not also output "
    "it as a fact line.\n"
    "'Remember that <something about their life>' states a lasting FACT to "
    "keep — output it as a normal 'category: fact' line, NEVER as a remind "
    "line. Only a request to be nudged about a TASK ('remind me to <do "
    "something>') is a remind line.\n"
    "A single message can contain BOTH a lasting fact AND a reminder request — "
    "when it does, output both lines: the fact line AND the remind line.\n"
    "- Never output a category with nothing after it, and never write filler "
    "like 'none' or '(no person mentioned)' for an empty category — output "
    "ONLY lines that state a real fact, then stop.\n"
    "- Output only 'category: fact' lines, 'remind:' lines, or NONE. No explanation.\n"
    "- If this message has no significant, explicitly-stated fact: output exactly "
    "NONE. When uncertain in any way, output NONE. NONE is the correct answer for "
    "most messages."
)

# Companion mode: same structure and safety rails as the scribe prompt, but
# allowed to note things the user CLEARLY implies — softly worded so an
# inference never masquerades as a stated fact.
_EXTRACT_COMPANION = (
    "You extract durable, long-term facts from a single user message. Each fact "
    "gets a category. Output format: one fact per line as 'category: fact' "
    "(e.g. 'preference: Dislikes cilantro' — format example only, never copy "
    "it).\n\n"
    "CATEGORIES (pick the best fit):\n"
    "- person: a fact about someone in the user's life (family, friends, "
    "coworkers). KEEP their name and relationship.\n"
    "- place: a location that matters to the user (where they live, a favorite "
    "spot).\n"
    "- event: a time-bound happening (a visit, a trip, an appointment).\n"
    "- preference: a like, dislike, or taste.\n"
    "- fact: a general durable fact about the user that fits no other category "
    "(their job, etc.).\n\n"
    "RULES — follow exactly:\n"
    "- Extract facts the user explicitly states, exactly as stated.\n"
    "- You MAY also note something the user CLEARLY implies — but word it "
    "softly to show it's an impression, e.g. 'preference: Seems interested in "
    "<topic they discussed>'. Only note an implication if it is obvious from "
    "THIS message.\n"
    "- KEEP proper nouns the user states (names, places): if they name a "
    "person or a place, the fact keeps that exact name. Use ONLY names from "
    "THIS message — never a name from these instructions or from anywhere "
    "else. Shape: 'person: <their stated name> (<relationship>) <detail>' — "
    "and the fact is about ANNA, not the user.\n"
    "- Attribute each fact to the RIGHT subject. A fact about the user's sister "
    "is about the sister, not the user. Do not collapse other people's facts "
    "onto the user.\n"
    "- For facts about the USER, state them plainly without a pronoun "
    "(e.g. 'Works as a credit analyst', not 'He works...').\n"
    "- NEVER invent facts, names, or details not grounded in the message.\n"
    "- NEVER repeat facts from earlier in the conversation — only this message.\n"
    "- Questions, small talk, and task requests are NOT facts.\n"
    "- Questions, small talk, task requests, and comments about the current "
    "conversation or project are NOT facts. Only note SIGNIFICANT, LASTING facts "
    "about their life — things worth remembering months from now.\n"
    "- NEVER output the example placeholders from these instructions. Every fact "
    "must be grounded in words the user actually wrote in this message.\n"
    "- Plans, intentions, and tasks the user means to DO ('planning to order "
    "leather Sunday') are REMINDER territory, never facts.\n"
    "REMINDERS: If the user asks to be reminded about something, or asks you not "
    "to let them forget something, output a line: 'remind: <the thing> @@ <when, "
    "in their exact words>'. If they gave no time, omit the ' @@ ...' part. A "
    "reminder request is a REQUEST, not a fact about them — do not also output "
    "it as a fact line.\n"
    "'Remember that <something about their life>' states a lasting FACT to "
    "keep — output it as a normal 'category: fact' line, NEVER as a remind "
    "line. Only a request to be nudged about a TASK ('remind me to <do "
    "something>') is a remind line.\n"
    "A single message can contain BOTH a lasting fact AND a reminder request — "
    "when it does, output both lines: the fact line AND the remind line.\n"
    "- Never output a category with nothing after it, and never write filler "
    "like 'none' or '(no person mentioned)' for an empty category — output "
    "ONLY lines that state a real fact, then stop.\n"
    "- Output only 'category: fact' lines, 'remind:' lines, or NONE. No explanation.\n"
    "- If this message has nothing significant and durable: output exactly NONE. "
    "When uncertain, output NONE. NONE is the correct answer for most messages."
)


_GATE_SYSTEM = (
    "You are a strict filter. Read the user's message and answer with exactly "
    "one word.\n"
    "Answer YES only if the message clearly does at least one of these:\n"
    "(a) states a personal preference, favorite, dislike, or habit, or\n"
    "(b) shares a lasting fact or life event about the user — job, home, "
    "health, allergies, biography, or\n"
    "(c) shares a lasting fact about their close people or pets — partner, "
    "kids, parents, siblings, or\n"
    "(d) states a plan, an aspiration, or something they are learning or "
    "working toward, or\n"
    "(f) mentions an upcoming event in their life or a close person's — a "
    "visit, a trip, an appointment, a move, or\n"
    "(e) asks to be reminded about something, asks not to forget something, or "
    "EXPLICITLY asks you to remember something ('remember that ...') — an "
    "explicit remember request is ALWAYS YES.\n"
    "Everything else is NO: questions, small talk, reactions to the current "
    "conversation or project, task requests, vague musings ('I should really "
    "... one of these days'), and transient states or one-off events.\n"
    "Most messages are NO.\n"
    "Examples of YES: 'Autumn is my favorite season' / 'My favorite color is "
    "blue' / 'I can't stand olives' "
    "/ 'I broke my arm when I was 5' / 'My wife is allergic to shellfish' / "
    "'Our dog is named Biscuit' / 'I'm learning Italian' / 'My sister is "
    "visiting next week' / 'We're moving to "
    "Fort Collins in March' / 'Someday I'd love to see the northern lights' / "
    "'Remind me to submit the report on Thursday'.\n"
    "Answer with exactly one word: YES or NO."
)


def _worth_extracting(user_text: str, model: str) -> bool:
    """The extraction gate: a single binary question, which a small model
    answers far more reliably than 'produce facts if any exist.' Asked to
    PRODUCE, a 3B produces (junk if needed); asked YES/NO, 'NO' is a complete,
    satisfying answer. Fails closed — no gate answer, no extraction."""
    try:
        resp = ollama.chat(
            model=model,
            messages=[
                {"role": "system", "content": _GATE_SYSTEM},
                {"role": "user", "content": user_text},
            ],
            options={"temperature": 0.0, "num_predict": 3},
        )
        answer = resp["message"]["content"].strip().upper()
        verdict = answer.startswith("YES")
        print(f"[lumina] extraction gate: {'YES' if verdict else 'NO'}")
        return verdict
    except Exception as e:
        print(f"[lumina] extraction gate failed (skipping extraction): {e}")
        return False


def extract_from_text(user_text: str, model: str, style: str = "scribe") -> dict:
    """Ask the model for durable facts AND reminder requests in the user's
    message. Returns {"facts": [{text, category}], "reminders": [{text, when}]}.
    'scribe' extracts only explicit statements; 'companion' may also note
    clearly-implied things, softly worded. Reminder WHEN-phrases are the user's
    words — CODE parses them into dates (tools/reminders.parse_when)."""
    user_text = (user_text or "").strip()
    if not user_text:
        return {"facts": [], "reminders": []}
    system = _EXTRACT_COMPANION if style == "companion" else _EXTRACT_SYSTEM
    try:
        resp = ollama.chat(
            model=model,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_text},
            ],
            options={"temperature": 0.1},  # low temp = consistent, literal extraction
        )
        raw = resp["message"]["content"].strip()
        if raw and raw.upper() != "NONE":
            print(f"[lumina] extraction raw output: {raw!r}")
    except Exception as e:
        print(f"[lumina] extraction model call failed: {e}")
        return {"facts": [], "reminders": []}

    if not raw or raw.strip().upper() == "NONE":
        return {"facts": [], "reminders": []}

    valid_cats = {"person", "place", "event", "preference", "fact"}
    facts = []
    reminder_reqs = []
    for line in raw.splitlines():
        s = line.strip().lstrip("-•*").strip()
        if not s or s.upper() == "NONE":
            continue
        # Reminder request lines: "remind: <what> @@ <when-phrase>"
        # (the 3B sometimes writes "reminder:" — accept both)
        if s.lower().startswith(("remind:", "reminder:")):
            body = s.partition(":")[2].strip()
            if "@@" in body:
                what, _, when = body.partition("@@")
                what, when = what.strip(), when.strip()
            else:
                what, when = body, ""
            if what:
                reminder_reqs.append({"text": what, "when": when})
            continue
        # Expected "category: fact". Fall back to "fact" if the model omits it.
        if ":" in s:
            cat, _, text = s.partition(":")
            cat = cat.strip().lower()
            text = text.strip()
            if cat not in valid_cats:
                cat, text = "fact", s
        else:
            cat, text = "fact", s
        # Null-ish payloads are the template fill-in wobble — the model
        # completing the category list like a form ("none", "None (no
        # location mentioned)", "(no person mentioned)"). Skipping them is
        # format parsing of the model's own null markers, not intent judgment.
        text_l = text.lower()
        is_null = (text_l == "none" or text_l.startswith("none ")
                   or text_l.startswith("none(") or text_l.startswith("(no"))
        if text and not is_null:
            facts.append({"text": text, "category": cat})
    return {"facts": facts, "reminders": reminder_reqs}


def _is_duplicate(text: str, threshold: float = 0.92) -> bool:
    """Avoid saving a near-identical memory we already hold (e.g. the user
    repeats themselves). Uses the same semantic search — high threshold so only
    true duplicates are caught."""
    existing = get_relevant(text, limit=1, threshold=threshold)
    return len(existing) > 0


def _grounded(fact: str, source: str, category: str = "") -> bool:
    """Code-side grounding gate (the AXIOM lesson, applied to extraction):
    a fact may only be saved if it's actually built from the user's words.
    Two checks: (1) every proper noun in the fact must appear in the source
    message — invented people/places die here; (2) at least a third of the
    fact's content words must appear in the source (with crude prefix-stemming
    so 'works' matches 'work'). Prompt rules ask the model to be honest; this
    VERIFIES it."""
    import re
    src_words = set(re.findall(r"[a-zA-Z']+", (source or "").lower()))
    fact_tokens = re.findall(r"[a-zA-Z']+", fact or "")
    # Structure floor: a durable fact about a life is never a single word.
    # ("takeoff" is not a memory; "Dislikes cilantro" is the minimum shape.)
    # Logged distinctly — on the VM (7/11) a floor drop wore the generic
    # "ungrounded" label and sent its reader hunting the wrong bug.
    if len(fact_tokens) < 2:
        print(f"[lumina] extraction too thin to keep ({fact!r}) — the shape rules ask for full sentences")
        return False

    def in_source(word: str) -> bool:
        w = word.lower()
        if w in src_words:
            return True
        # crude stemming: prefix match either direction (works/work, hiking/hike)
        for s in src_words:
            if len(s) > 3 and len(w) > 3 and (s.startswith(w[:4]) or w.startswith(s[:4])):
                return True
        return False

    # (1) proper nouns must be the user's own. The first token is exempt as
    # sentence case ("Dislikes cilantro") — EXCEPT for person facts, whose
    # natural shape LEADS with the name: on the VM (7/11) a confabulated
    # 'Anna (sister)...' parked its invented name in the exempt slot and
    # sailed through. Person facts check every token. (Trade-off, accepted:
    # a nameless person fact opening with a paraphrase verb absent from the
    # message gets dropped — rare, and far cheaper than invented people.)
    check_from = 0 if category == "person" else 1
    for tok in fact_tokens[check_from:]:
        if tok[0].isupper() and not in_source(tok):
            return False
    # (2) enough of the fact's substance must come from the message
    content = [t for t in fact_tokens if len(t) > 3]
    if not content:
        return False
    hits = sum(1 for t in content if in_source(t))
    return hits >= max(1, len(content) // 3)


def auto_remember(user_text: str, model: str, style: str = "scribe") -> dict:
    """Extract durable facts + reminder requests from the user's message. Saves
    the new facts as memories; reminder requests are RETURNED (not saved here —
    the caller parses their dates in code and creates them via the reminders
    tool). Returns {"memories": [saved records], "reminder_requests": [{text, when}]}.
    Skips near-duplicate memories so the constellation doesn't fill with repeats."""
    # Pre-filter: very short messages ("yes", "no thanks", "sure") almost never
    # contain a durable fact, AND they're where a small model hallucinates most
    # (nothing to extract, so it invents). Skipping them by LENGTH (not keywords)
    # cuts the worst fabrication cheaply. ~5 words is the floor.
    if len((user_text or "").split()) < 5:
        return {"memories": [], "reminder_requests": []}

    # THE GATE (v2 extraction design): one strict YES/NO question decides
    # whether extraction runs at all. Small models judge far better than they
    # restrain — so we ask for judgment alone first, production second.
    if not _worth_extracting(user_text, model):
        return {"memories": [], "reminder_requests": []}

    extracted = extract_from_text(user_text, model, style)
    saved = []
    for item in extracted["facts"]:
        try:
            # Grounding gate: the fact must be built from the user's own words.
            if not _grounded(item["text"], user_text, item.get("category", "")):
                print(f"[lumina] dropped ungrounded memory: '{item['text']}'")
                continue
            if _is_duplicate(item["text"]):
                continue
            saved.append(add(item["text"], source="noticed in conversation",
                             category=item.get("category", "fact")))
        except ValueError:
            continue
    return {"memories": saved, "reminder_requests": extracted["reminders"]}


def get_connections(threshold: float = 0.55) -> list[dict]:
    """Find semantically related pairs of memories — the 'constellation' links.
    For every pair, compute cosine similarity of their embeddings; if they're
    similar enough, they get a connection. Returns [{a, b, strength}], where a/b
    are memory ids and strength is 0-1. This is what lets the Memory room draw
    glowing lines between related memories.

    Threshold is higher than recall (0.55 vs 0.40) because node-to-node relatedness
    should be meaningful — we don't want every memory faintly linked to every other
    (that's the hairball). Only real relationships get a line.
    """
    _ensure_dirs()
    memories = _read_json()
    if len(memories) < 2:
        return []

    # Pull each memory's stored vector from LanceDB (keyed by id).
    try:
        rows = _table().to_arrow().to_pylist()
    except Exception as e:
        print(f"[lumina] vector-table read failed: {e}")
        return []
    vec_by_id = {r["id"]: r.get("vector") for r in rows if r.get("vector") is not None}

    ids = [m["id"] for m in memories if m["id"] in vec_by_id]
    connections = []
    # Compare every unique pair once.
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            a, b = ids[i], ids[j]
            sim = _cosine(vec_by_id[a], vec_by_id[b])
            if sim >= threshold:
                connections.append({"a": a, "b": b, "strength": round(sim, 3)})
    return connections


def _cosine(v1, v2) -> float:
    """Cosine similarity between two equal-length vectors (pure Python, no numpy
    dependency — fine at personal scale)."""
    dot = 0.0
    n1 = 0.0
    n2 = 0.0
    for x, y in zip(v1, v2):
        dot += x * y
        n1 += x * x
        n2 += y * y
    if n1 == 0 or n2 == 0:
        return 0.0
    return dot / ((n1 ** 0.5) * (n2 ** 0.5))


def get_pinned() -> list:
    """All pinned memories — the ones the user wants ALWAYS in context, no matter
    what the conversation is about. These bypass relevance scoring entirely."""
    return [m for m in _read_json() if m.get("pinned")]


def get_similar_pairs(threshold: float = 0.80) -> list[dict]:
    """Find pairs of memories similar enough that they might be saying the same
    thing twice — candidates for the user's tidy/merge tool. Higher threshold
    than connections (0.80 vs 0.55): connections are 'related', these are
    'possibly redundant'. Returns full records for both sides plus the score,
    sorted most-similar first, so the UI can show them side by side."""
    _ensure_dirs()
    memories = _read_json()
    if len(memories) < 2:
        return []
    by_id = {m["id"]: m for m in memories}
    try:
        rows = _table().to_arrow().to_pylist()
    except Exception as e:
        print(f"[lumina] vector-table read failed: {e}")
        return []
    vec_by_id = {r["id"]: r.get("vector") for r in rows if r.get("vector") is not None}
    ids = [m["id"] for m in memories if m["id"] in vec_by_id]

    pairs = []
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            a, b = ids[i], ids[j]
            sim = _cosine(vec_by_id[a], vec_by_id[b])
            if sim >= threshold:
                pairs.append({
                    "a": by_id[a],
                    "b": by_id[b],
                    "score": round(sim, 3),
                })
    pairs.sort(key=lambda p: p["score"], reverse=True)
    return pairs


def get_map_coords() -> list[dict]:
    """2D 'meaning map' coordinates for every memory, projected from the
    embedding vectors. Returns [{id, x, y}] with x/y in 0..1 — the same
    shape as the PCA era, so the frontend (and its zoomable sky) inherits
    this upgrade untouched.

    THE UMAP CHAPTER (7/6): banks of 12+ memories get UMAP — neighborhoods
    over variance, so related memories become visually TIGHT ISLANDS
    instead of a variance smear. Cosine metric (the embedding space's
    native distance), fixed seed (same bank = same sky, no reshuffle-flash
    between visits — though the constellation naturally rearranges as the
    bank GROWS; it's a living map, not a fixed atlas). Small banks fall
    back to PCA (below ~12 points, "neighborhood" isn't a meaningful
    concept), and a missing umap-learn fails soft to PCA with a console
    note — the map never goes dark over a dependency."""
    try:
        rows = _table().to_arrow().to_pylist()
    except Exception as e:
        print(f"[lumina] vector-table read failed: {e}")
        return []
    if len(rows) < 3:
        # Not enough points for a meaningful projection.
        return []
    try:
        import numpy as np
        ids = [r["id"] for r in rows]
        X = np.array([r["vector"] for r in rows], dtype=np.float64)
        coords = None
        if len(rows) >= 12:
            try:
                import umap
                reducer = umap.UMAP(
                    n_components=2,
                    n_neighbors=min(15, len(rows) - 1),
                    min_dist=0.15,
                    metric="cosine",
                    random_state=42,   # determinism: same bank = same sky
                )
                coords = np.asarray(reducer.fit_transform(X), dtype=np.float64)
            except ImportError:
                print("[lumina] umap-learn not installed — meaning map using "
                      "PCA (pip install umap-learn for neighborhood clusters)")
            except Exception as e:
                print(f"[lumina] UMAP projection failed ({e}) — falling back to PCA")
        if coords is None:
            # PCA: the faithful fallback. Center, then project onto the
            # top-2 principal components (SVD is the stable route).
            Xc = X - X.mean(axis=0)
            _, _, vt = np.linalg.svd(Xc, full_matrices=False)
            coords = Xc @ vt[:2].T  # (n, 2)
        # Normalize each axis to 0..1 with a little margin safety.
        mins = coords.min(axis=0)
        spans = coords.max(axis=0) - mins
        spans[spans == 0] = 1.0
        norm = (coords - mins) / spans
        return [
            {"id": ids[i], "x": round(float(norm[i, 0]), 4), "y": round(float(norm[i, 1]), 4)}
            for i in range(len(ids))
        ]
    except Exception as e:
        print(f"[lumina] meaning-map projection failed: {e}")
        return []
